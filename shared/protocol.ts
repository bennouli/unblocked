// What travels between the clients and the server: docs/backend.md. The server checks requests with these schemas and
// docs/openapi.json is generated from them (openapi.ts), so they stay expressible as JSON Schema. The rules for goals that
// aren't are in goal.ts; readGoal and readSyncRequest check both, so read what comes from outside with those.
//
// Neither requests nor answers are strict. The server ignores a field it doesn't know, so that an app that is newer or
// older than the server goes on syncing; such a field isn't stored. Clients ignore fields they don't know in answers,
// because the API may add to them. The one exception is the start of signing in with Apple in a browser
// (appleStartSchema), where Better Auth would act on fields that the server doesn't check.

import { z } from "zod"

import type { Goal } from "../lib/graph"
import { APPLE_RETURNS } from "./apple"
import { goalProblem, ID_PATTERN, isWellFormed, NOT_BLANK } from "./goal"
import {
  MAX_CHANGES,
  MAX_DESCRIPTION_LENGTH,
  MAX_LINKS,
  MAX_PROJECT_NAME_LENGTH,
  MAX_STEPS,
  MAX_STUCK,
  MAX_TASKS,
  MAX_TEXT_LENGTH,
  MAX_TIME,
  MAX_VERSION,
  PAGE_GOALS,
} from "./limits"

// ---- goals

const id = z.string().regex(ID_PATTERN)
const time = z.int().min(0).max(MAX_TIME)
const stuck = z.int().min(0).max(MAX_STUCK)

// The limits on size in `meta` are only for the JSON Schema. goalProblem enforces them, so that a goal that is too large
// gets another code than one that is broken.
const text = z
  .string()
  .refine(isWellFormed)
  .meta({ description: "Text", maxLength: MAX_TEXT_LENGTH })

const taskSchema = z
  .object({
    i: id.meta({ description: "Id, unique within the step" }),
    t: text,
    d: z.boolean().meta({ description: "Done" }),
  })
  .meta({ id: "Task" })

const stepSchema = z
  .object({
    t: text,
    n: z.array(id).meta({
      description: "Ids of the steps in its way. No loops.",
      maxItems: MAX_LINKS,
      uniqueItems: true,
    }),
    a: z.boolean().meta({
      description: 'Has "What\'s stopping you?" been answered',
    }),
    d: z.boolean().meta({ description: "Done" }),
    w: time.optional().meta({ description: "Not before (ms)" }),
    // Only one way to say no, so that two goals with the same content are the same JSON.
    u: z.literal(true).optional().meta({
      description:
        "Unattainable: nothing one can simply do, such as a fear. Left out when it isn't, never false.",
    }),
    // Left out rather than empty, like `u`.
    x: z.string().min(1).refine(isWellFormed).optional().meta({
      description:
        'Description: what the step means, in more words. Left out when there is none, never "".',
      maxLength: MAX_DESCRIPTION_LENGTH,
    }),
    k: z.array(taskSchema).min(1).optional().meta({
      description:
        "Tasks: a checklist inside the step, in order. They never block anything and never change the step's state. Left out when there are none, never []. Their ids are unique within the step.",
      maxItems: MAX_TASKS,
    }),
  })
  .meta({ id: "Step" })

const projectSchema = z
  .object({
    name: z.string().regex(NOT_BLANK).refine(isWellFormed).meta({
      description:
        "What the project is called, and what it is known by: goals with the same name belong to the same project. Not blank; clients trim it.",
      maxLength: MAX_PROJECT_NAME_LENGTH,
    }),
    icon: id.meta({
      description:
        "The name of its symbol (docs/backend.md). Show the default one, folder, for a name you don't know.",
    }),
  })
  .meta({ id: "Project" })

export const goalSchema = z
  .object({
    root: id.meta({ description: "The step that is the goal itself" }),
    nodes: z.record(id, stepSchema).meta({
      description: "The steps by id",
      maxProperties: MAX_STEPS,
    }),
    doing: id.nullable().meta({ description: "The step being done now" }),
    stuck: z
      .object({ blocker: stuck, start: stuck })
      .meta({ description: "How often a started step got stuck, by reason" }),
    at: time.meta({ description: "Last changed (ms)" }),
    project: projectSchema.optional().meta({
      description:
        "What the goal belongs to. Left out when it belongs to no project, never null.",
    }),
  })
  .meta({ id: "Goal" })

// lib/graph.ts defines the types. This line is a type error as soon as the schema says something else, optional fields
// included.
type Flat<T> = T extends object ? { [K in keyof T]: Flat<T[K]> } : T
type Same<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false
true satisfies Same<Flat<Goal>, Flat<z.infer<typeof goalSchema>>>

export type ReadGoal =
  { ok: true; goal: Goal } | { ok: false; reason: "invalid" | "too-large" }

/** Reads a goal from outside, with every check there is. */
export function readGoal(value: unknown): ReadGoal {
  const read = goalSchema.safeParse(value)
  // zod drops a step with the name `__proto__` and says nothing.
  if (!read.success || Object.hasOwn((value as Goal).nodes, "__proto__"))
    return { ok: false, reason: "invalid" }
  const reason = goalProblem(read.data)
  return reason ? { ok: false, reason } : { ok: true, goal: read.data }
}

// ---- POST /api/v1/goals/sync

export const changeSchema = z
  .object({
    id: id.meta({
      description:
        "Made by the client. Sending a change again with the same id has the effect of once.",
    }),
    goalId: id,
    base: goalSchema.nullable().meta({
      description:
        "The goal as the client had it before this change; null for a new goal",
    }),
    goal: goalSchema.nullable().meta({ description: "null deletes it" }),
  })
  .meta({ id: "Change" })
export type Change = z.infer<typeof changeSchema>

export const syncRequestSchema = z
  .object({
    changes: z.array(changeSchema).max(MAX_CHANGES).meta({
      description: "At most one per goal",
    }),
  })
  .meta({ id: "SyncRequest" })
export type SyncRequest = z.infer<typeof syncRequestSchema>

/**
 * Why one change was refused, and whether to send it again. A change that was refused has no effect, and the server
 * doesn't remember it.
 */
export const REFUSALS = {
  /** The change or a goal in it breaks a rule, or its id was used for another change. A mistake in the client. */
  invalid: { retry: false },
  /** The goal is over a limit: MAX_STEPS, MAX_LINKS, MAX_TEXT_LENGTH or MAX_GOAL_BYTES. */
  "too-large": { retry: false },
  /** The account has another goal under this id. The client can send its own as a new goal, with a new id. */
  "other-root": { retry: false },
  /** Together with what another device changed, the goal is over a limit. Fits once either side deletes steps. */
  "merge-too-large": { retry: true },
  /** Over MAX_GOALS or MAX_ACCOUNT_BYTES. Fits once goals are deleted. */
  "account-full": { retry: true },
  /** Other requests kept changing the goal. */
  busy: { retry: true },
} as const
export type RefusalReason = keyof typeof REFUSALS

type ReadChange =
  | { ok: true; change: Change }
  | { ok: false; id: string; reason: "invalid" | "too-large" }

const hasOneTwice = (names: string[]) => new Set(names).size < names.length

const envelopeSchema = z.object({
  changes: z.array(z.looseObject({ id })).max(MAX_CHANGES),
})

function readChange(value: { id: string }): ReadChange {
  // Without the goals first: their own reader knows why it refuses one.
  const read = changeSchema
    .extend({ base: z.unknown(), goal: z.unknown() })
    .safeParse(value)
  const refuse = (reason: "invalid" | "too-large") =>
    ({ ok: false, id: value.id, reason }) as const
  if (!read.success) return refuse("invalid")
  const { base, goal, ...rest } = read.data
  const goals: (Goal | null)[] = []
  for (const x of [base, goal]) {
    const one = x === null ? { ok: true as const, goal: x } : readGoal(x)
    if (!one.ok) return refuse(one.reason)
    goals.push(one.goal)
  }
  return { ok: true, change: { ...rest, base: goals[0], goal: goals[1] } }
}

/**
 * Reads the body of a sync request, each change on its own, so that a broken one doesn't hold up the others. null, to be
 * answered with `bad-request`: no list of changes, too many, one without a usable id, or two with the same id or for the
 * same goal.
 */
export function readSyncRequest(body: unknown): ReadChange[] | null {
  const read = envelopeSchema.safeParse(body)
  if (!read.success) return null
  const changes = read.data.changes.map(readChange)
  return hasOneTwice(read.data.changes.map((x) => x.id)) ||
    hasOneTwice(changes.flatMap((x) => (x.ok ? [x.change.goalId] : [])))
    ? null
    : changes
}

// ---- answers

const version = z.int().min(1).max(MAX_VERSION)
const goalNow = goalSchema
  .nullable()
  .meta({ description: "The goal as it is now; null when it is deleted" })

/** The answer to one change. */
export const syncAnswerSchema = z
  .discriminatedUnion("status", [
    z.looseObject({
      id: id.meta({ description: "Of the change" }),
      status: z.literal("ok"),
      version,
      goal: goalNow,
    }),
    z.looseObject({
      id: id.meta({ description: "Of the change" }),
      status: z.literal("refused"),
      // Open, because later versions may add reasons. That is also why `retry` is in the answer.
      reason: z.union([
        z.enum(Object.keys(REFUSALS) as RefusalReason[]),
        z.string(),
      ]),
      retry: z.boolean().meta({
        description:
          "true: the same change may be accepted later. false: it never will be.",
      }),
    }),
  ])
  .meta({ id: "SyncAnswer" })
export type SyncAnswer = z.infer<typeof syncAnswerSchema>

export const refusal = (id: string, reason: RefusalReason): SyncAnswer => ({
  id,
  status: "refused",
  reason,
  retry: REFUSALS[reason].retry,
})

export const syncResponseSchema = z
  .looseObject({
    answers: z.array(syncAnswerSchema).meta({
      description: "One for each change, in the order sent",
    }),
  })
  .meta({ id: "SyncResponse" })
export type SyncResponse = z.infer<typeof syncResponseSchema>

// ---- GET /api/v1/goals

/** What a cursor says. Only the server looks into one; to a client it is a text to send back. */
export interface Cursor {
  /** Everything up to this version has been read. */
  version: number
  /** The highest version of a deletion mark that was already purged when reading began. */
  purged: number
}

const cursor = z.string().regex(/^[0-9]{1,15}(-[0-9]{1,15})?$/)

/** The cursor as text. `purged` is only in it while it says something: between the first pages of a long account. */
export const cursorText = ({ version, purged }: Cursor) =>
  purged > version ? `${version}-${purged}` : `${version}`

export const goalsQuerySchema = z.object({
  since: cursor
    .optional()
    .meta({ description: "The cursor of the last answer" }),
})

/** Reads the query of `GET /api/v1/goals`: the cursor to go on from, version 0 for everything. null: `bad-request`. */
export function readCursor(query: unknown): Cursor | null {
  const read = goalsQuerySchema.safeParse(query)
  if (!read.success) return null
  const [version, purged = version] = (read.data.since ?? "0")
    .split("-")
    .map(Number)
  return { version, purged }
}

export const goalsPageSchema = z
  .looseObject({
    goals: z
      .array(z.looseObject({ id, version, goal: goalNow }))
      .max(PAGE_GOALS)
      .meta({
        description: "What changed since the cursor, lowest version first",
      }),
    cursor: cursor.meta({
      description:
        "Where the next request goes on. Keep it as it is: its format may change.",
    }),
    more: z.boolean().meta({ description: "Ask again right away" }),
  })
  .meta({ id: "GoalsPage" })
export type GoalsPage = z.infer<typeof goalsPageSchema>

// ---- GET /api/v1/config

/** What this server offers. Anyone may ask. */
export const configSchema = z
  .looseObject({
    signIn: z
      .looseObject({ email: z.boolean(), apple: z.boolean() })
      .meta({ description: "The ways to sign in. Hide the others." }),
  })
  .meta({ id: "Config" })
export type Config = z.infer<typeof configSchema>

// ---- signing in, under /api/auth. Better Auth answers these; the schemas say what a client may count on.

/** `POST /api/auth/email-otp/send-verification-otp` */
export const sendCodeSchema = z
  .object({ email: z.email().max(254), type: z.literal("sign-in") })
  .meta({ id: "SendCode" })

/** `POST /api/auth/sign-in/email-otp` */
export const enterCodeSchema = z
  .object({
    email: z.email().max(254),
    otp: z.string().meta({
      description: "The six digits from the mail",
      examples: ["123456"],
    }),
  })
  .meta({ id: "EnterCode" })

/** `POST /api/auth/sign-in/apple`: what the iOS app got from Apple. */
export const appleSignInSchema = z
  .object({
    identityToken: z.string().min(1).meta({
      description: "`ASAuthorizationAppleIDCredential.identityToken`, as text",
    }),
    authorizationCode: z.string().min(1).max(1024).meta({
      description:
        "`ASAuthorizationAppleIDCredential.authorizationCode`, as text. Works once, for 5 minutes.",
    }),
    nonce: z.string().min(16).max(256).meta({
      description:
        "The random text that the app made for this sign-in. Apple was given its SHA-256 in lower-case hex, not the text.",
    }),
  })
  .meta({ id: "AppleSignIn" })

/**
 * `POST /api/auth/sign-in/social`: a browser is about to go to Apple. Strict, unlike every other request: Better Auth
 * takes much more here, such as other places to go back to, and only the web app, which comes with the server, sends it.
 */
export const appleStartSchema = z
  .strictObject({
    provider: z.literal("apple"),
    callbackURL: z.enum(APPLE_RETURNS),
  })
  .meta({ id: "AppleStart" })

/** Its answer. */
export const appleStartedSchema = z
  .looseObject({
    url: z.url().meta({ description: "Apple's page, where to go now" }),
  })
  .meta({ id: "AppleStarted" })

const userSchema = z
  .looseObject({
    id: z.string().meta({ description: "What `x-account` names" }),
    email: z.string(),
  })
  .meta({ id: "User" })

/** The answer to signing in. */
export const signedInSchema = z
  .looseObject({
    user: userSchema,
    token: z.string().meta({
      description:
        "Not the one to send: that is in the header `set-auth-token`.",
    }),
  })
  .meta({ id: "SignedIn" })

/** `GET /api/auth/get-session` */
export const sessionSchema = z
  .looseObject({
    user: userSchema,
    session: z.looseObject({
      createdAt: z.string().meta({
        description:
          "When they signed in (ISO 8601). Deleting the account is possible for 24 hours from then.",
      }),
      expiresAt: z.string(),
    }),
  })
  .nullable()
  .meta({ id: "Session" })

/** Better Auth's word for done. */
export const successSchema = z
  .looseObject({ success: z.literal(true) })
  .meta({ id: "Success" })

/** Errors in Better Auth's words. `code` is missing with status 429. */
export const authErrorSchema = z
  .looseObject({
    code: z.string().optional(),
    message: z.string().optional(),
  })
  .meta({ id: "AuthError" })

// ---- errors

/** The codes for a request that failed as a whole, as `{ "error": "<code>" }`, each with its HTTP status. */
export const ERROR_STATUS = {
  "bad-request": 400,
  "not-signed-in": 401,
  "bad-origin": 403,
  "not-found": 404,
  /** Start over without a cursor, and keep the unsent changes. */
  "cursor-expired": 410,
  /** Over MAX_REQUEST_BYTES. Send fewer changes at a time. */
  "request-too-large": 413,
  "too-many-requests": 429,
  "server-error": 500,
  unavailable: 503,
} as const
export type ErrorCode = keyof typeof ERROR_STATUS

export const errorSchema = z
  .looseObject({
    error: z.union([
      z.enum(Object.keys(ERROR_STATUS) as ErrorCode[]),
      z.string(),
    ]),
  })
  .meta({ id: "Error" })

/**
 * Whether the same request may succeed later. Goes by the status alone, because an answer from something in between, or
 * from a later version of the server, may have no code that the client knows.
 */
export const isTemporary = (status: number) => status === 429 || status >= 500
