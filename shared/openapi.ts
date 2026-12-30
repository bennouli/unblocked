// Writes docs/openapi.json, the description of the API that a client can be generated from. `pnpm openapi` saves it, and
// openapi.test.ts fails when the file says something else than this. What goes over the wire is in protocol.ts; which
// answers a route can give is here, and the server tests check every answer of the Worker against it
// (worker/test/contract.ts). Not part of the app or the Worker.

import { z } from "zod"

import {
  appleSignInSchema,
  appleStartedSchema,
  appleStartSchema,
  authErrorSchema,
  configSchema,
  enterCodeSchema,
  ERROR_STATUS,
  errorSchema,
  goalsPageSchema,
  goalsQuerySchema,
  sendCodeSchema,
  sessionSchema,
  signedInSchema,
  successSchema,
  syncRequestSchema,
  syncResponseSchema,
} from "./protocol"

type Json = Record<string, unknown>

const ref = (kind: string, name: string) => ({
  $ref: `#/components/${kind}/${name}`,
})
const json = (schema: unknown) => ({ "application/json": { schema } })

/** The schema by its name. Every one that is used below has one, so that a generated type has a name, too. */
const named = (schema: z.ZodType) =>
  ref("schemas", z.globalRegistry.get(schema)!.id!)

/** What each status means. Under /api/auth some also come in the words of Better Auth. */
const STATUSES: Record<number, string> = {
  400: "The request isn't as described here, or `code` says what is wrong with it. Don't repeat it.",
  401: "Nobody is signed in, or somebody else than `x-account` names. Signing in: Apple's token or code is no good.",
  403: "Not from the app's own origin (browsers only), or `code` says why not.",
  404: "The server doesn't have this way to sign in.",
  410: "The cursor is too old. Read everything again, without one, and keep the unsent changes.",
  413: "The body is too large.",
  429: "Too many requests. Try again later.",
  500: "Something is wrong with the server. Try again later.",
  503: "This server has no accounts, or not under this address.",
}

type Operation = {
  id: string
  summary: string
  description?: string
  /** "needed": a request without a session is refused. "possible": it is answered, but differently. */
  session?: "needed" | "possible"
  /** Starts a session: the token comes with the answer. */
  signsIn?: true
  query?: z.ZodObject
  body?: z.ZodType
  /** For a body with nothing in it. */
  emptyBody?: true
  answer: z.ZodType
  errors: number[]
}

const OPERATIONS: Record<string, Operation> = {
  "GET /api/v1/config": {
    id: "getConfig",
    summary: "The ways to sign in",
    answer: configSchema,
    errors: [],
  },
  "POST /api/auth/email-otp/send-verification-otp": {
    id: "sendCode",
    summary: "Send a sign-in code by mail",
    description:
      "The answer is the same whether or not the address has an account. A code is valid for 5 minutes, and void after 3 wrong guesses or when another one is sent.",
    body: sendCodeSchema,
    answer: successSchema,
    errors: [400, 403, 413, 429, 500, 503],
  },
  "POST /api/auth/sign-in/email-otp": {
    id: "signInWithCode",
    summary: "Sign in with the code",
    description:
      "Makes an account if the address has none. `code` can be `INVALID_OTP`, `OTP_EXPIRED` or, with status 403, `TOO_MANY_ATTEMPTS`.",
    signsIn: true,
    body: enterCodeSchema,
    answer: signedInSchema,
    errors: [400, 403, 413, 429, 500, 503],
  },
  "POST /api/auth/sign-in/apple": {
    id: "signInWithApple",
    summary: "Sign in with Apple, for an app",
    description:
      "Joins the account with the address that Apple has verified, or makes one. `code` can be `INVALID_TOKEN` (401: start again at Apple) or `EMAIL_NOT_VERIFIED` (403). The authorization code works once: after no answer, too, start again at Apple. Only with `x-session: token`; a browser gets `bad-request`.",
    signsIn: true,
    body: appleSignInSchema,
    answer: signedInSchema,
    errors: [400, 401, 403, 404, 413, 429, 500, 503],
  },
  "POST /api/auth/sign-in/social": {
    id: "startAppleInBrowser",
    summary: "Start signing in with Apple, for a browser",
    description:
      "Only for the web app: an app gets `bad-request`. The browser goes to `url` and comes back to `callbackURL`, with `error` in the query if it didn't work.",
    body: appleStartSchema,
    answer: appleStartedSchema,
    errors: [400, 403, 404, 413, 429, 500, 503],
  },
  "GET /api/auth/get-session": {
    id: "getSession",
    summary: "Who is signed in",
    description: "`null` if nobody is.",
    session: "possible",
    answer: sessionSchema,
    errors: [429, 500, 503],
  },
  "POST /api/auth/sign-out": {
    id: "signOut",
    summary: "End the session",
    session: "possible",
    emptyBody: true,
    answer: successSchema,
    errors: [400, 403, 413, 429, 500, 503],
  },
  "POST /api/auth/delete-user": {
    id: "deleteAccount",
    summary: "Delete the account and everything in it",
    description:
      "Needs a sign-in from the last 24 hours. Otherwise `code` is `SESSION_EXPIRED` (400): sign in again first.",
    session: "needed",
    emptyBody: true,
    answer: successSchema,
    errors: [400, 401, 403, 413, 429, 500, 503],
  },
  "GET /api/v1/goals": {
    id: "getGoals",
    summary: "What changed since the cursor",
    session: "needed",
    query: goalsQuerySchema,
    answer: goalsPageSchema,
    errors: [400, 401, 410, 429, 500, 503],
  },
  "POST /api/v1/goals/sync": {
    id: "syncGoals",
    summary: "Send changes",
    description: "Each change is answered on its own.",
    session: "needed",
    body: syncRequestSchema,
    answer: syncResponseSchema,
    errors: [400, 401, 403, 413, 429, 500, 503],
  },
}

const isAuth = (path: string) => path.startsWith("/api/auth/")
const responseName = (isBetterAuth: boolean, status: number) =>
  `${isBetterAuth ? "Auth" : "Api"}${status}`

function operation(path: string, of: Operation) {
  const query = z.toJSONSchema(of.query ?? z.object(), { io: "input" })
  const parameters = [
    ref("parameters", "Session"),
    ...(of.session === "needed" ? [ref("parameters", "Account")] : []),
    ...Object.entries(query.properties ?? {}).map(([name, schema]) => ({
      name,
      in: "query",
      required: query.required?.includes(name) ?? false,
      schema,
    })),
  ]
  const body = of.emptyBody
    ? { type: "object", additionalProperties: false }
    : of.body && named(of.body)
  return {
    operationId: of.id,
    summary: of.summary,
    ...(of.description && { description: of.description }),
    security: {
      needed: [{ token: [] }],
      possible: [{ token: [] }, {}],
      none: [],
    }[of.session ?? "none"],
    parameters,
    ...(body && { requestBody: { required: true, content: json(body) } }),
    responses: {
      200: {
        description: "Done",
        ...((of.signsIn || of.session) && {
          headers: {
            "set-auth-token": ref(
              "headers",
              of.signsIn ? "NewToken" : "ExtendedToken"
            ),
          },
        }),
        content: json(named(of.answer)),
      },
      ...Object.fromEntries(
        of.errors.map((status) => [
          status,
          ref("responses", responseName(isAuth(path), status)),
        ])
      ),
    },
  }
}

/** Those that the routes name. There are two sets, because the routes of Better Auth have errors of their own kind. */
function errorResponses() {
  const responses: Record<string, Json> = {}
  for (const [route, { errors }] of Object.entries(OPERATIONS))
    for (const status of errors) {
      const code = Object.entries(ERROR_STATUS).find(([, of]) => of === status)
      const description = `${STATUSES[status]} \`error\`: \`${code![0]}\`.`
      const isBetterAuth = isAuth(route.split(" ")[1])
      responses[responseName(isBetterAuth, status)] = {
        description,
        ...(isBetterAuth &&
          status === 429 && {
            headers: { "x-retry-after": ref("headers", "RetryAfter") },
          }),
        content: json(
          isBetterAuth
            ? { anyOf: [named(errorSchema), named(authErrorSchema)] }
            : named(errorSchema)
        ),
      }
    }
  return responses
}

export function openapi() {
  const { schemas } = z.toJSONSchema(z.globalRegistry, {
    io: "input",
    uri: (id) => `#/components/schemas/${id}`,
  })
  const paths: Record<string, Json> = {}
  for (const [route, of] of Object.entries(OPERATIONS)) {
    const [method, path] = route.split(" ")
    paths[path] = { [method.toLowerCase()]: operation(path, of) }
  }
  return {
    openapi: "3.1.1",
    info: {
      title: "Unblocked",
      version: "1",
      description:
        "Generated by `pnpm openapi` from shared/. Don't edit it. docs/backend.md says how the parts work together. Answers may get more fields, and more codes and reasons: ignore those you don't know.",
    },
    servers: [
      {
        url: "https://{domain}",
        variables: { domain: { default: "app.example" } },
      },
    ],
    paths,
    components: {
      securitySchemes: {
        token: {
          type: "http",
          scheme: "bearer",
          description:
            "The token from the header `set-auth-token`. A browser has a cookie instead.",
        },
      },
      parameters: {
        Session: {
          name: "x-session",
          in: "header",
          required: false,
          description:
            "An app sends `token` with every request, so that it gets its session as a token and never as a cookie. A browser leaves it out.",
          schema: { type: "string", enum: ["token"] },
        },
        Account: {
          name: "x-account",
          in: "header",
          required: false,
          description:
            "The id of the user that is meant. If the session is somebody else's, the answer is 401 and nothing happens.",
          schema: { type: "string" },
        },
      },
      headers: {
        NewToken: {
          description:
            "The token to keep and to send. Always there for a request with `x-session: token` and without `Origin`, and for no other.",
          schema: { type: "string" },
        },
        ExtendedToken: {
          description:
            "The same token again, when this use has extended the session: 90 days from now.",
          schema: { type: "string" },
        },
        RetryAfter: {
          description: "In how many seconds to try again, if that is known",
          schema: { type: "string", pattern: "^[0-9]+$" },
        },
      },
      responses: errorResponses(),
      schemas: Object.fromEntries(
        // Without `$schema` and `$id`: the document has the one, the name is the other.
        Object.entries(schemas).map(([name, schema]) => [
          name,
          Object.fromEntries(
            Object.entries(schema).filter(([key]) => !key.startsWith("$"))
          ),
        ])
      ),
    },
  }
}
