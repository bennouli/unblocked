// What travels between the clients and the server for goals: docs/backend.md, "Goals". The server checks requests with
// these schemas and docs/openapi.json will be generated from them, so they stay expressible as JSON Schema. The rules
// that aren't are in goal.ts; readGoal and readSyncRequest check both, so read what comes from outside with those.
//
// Requests are strict: a field the server doesn't know would be lost without a word. Answers are not, because the API
// may add to them, and old apps have to go on reading them.

import { z } from "zod"

import type { Goal } from "../lib/graph"
import { goalProblem, ID_PATTERN, isWellFormed } from "./goal"
import {
  MAX_CHANGES,
  MAX_LINKS,
  MAX_STEPS,
  MAX_STUCK,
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
const stepSchema = z
  .strictObject({
    t: z
      .string()
      .refine(isWellFormed)
      .meta({ description: "Text", maxLength: MAX_TEXT_LENGTH }),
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
  })
  .meta({ id: "Step" })

export const goalSchema = z
  .strictObject({
    root: id.meta({ description: "The step that is the goal itself" }),
    nodes: z.record(id, stepSchema).meta({
      description: "The steps by id",
      maxProperties: MAX_STEPS,
    }),
    doing: id.nullable().meta({ description: "The step being done now" }),
    stuck: z
      .strictObject({ blocker: stuck, start: stuck })
      .meta({ description: "How often a started step got stuck, by reason" }),
    at: time.meta({ description: "Last changed (ms)" }),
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
  .strictObject({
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
  .strictObject({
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

const envelopeSchema = z.strictObject({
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

export const goalsQuerySchema = z.strictObject({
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
