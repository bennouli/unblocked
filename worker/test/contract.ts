import { Validator, type Schema } from "@cfworker/json-schema"

import document from "../../docs/openapi.json"
import type { SyncAnswer } from "../../shared/protocol"

// Holds the Worker to docs/openapi.json. Every answer that a client of the server tests gets goes through here.

type Media = { content?: { "application/json": { schema: Schema } } }
type Answer = Media & { headers?: Record<string, { $ref: string }> }
type Operation = {
  requestBody?: Media
  responses: Record<string, Answer & { $ref?: string }>
}

const paths = document.paths as unknown as Record<
  string,
  Record<string, Operation>
>
// The library has its own idea of an email address, stricter than the pattern beside it, which is the server's.
const components = JSON.parse(
  JSON.stringify(document.components).replaceAll('"format":"email",', "")
) as typeof document.components
const responses = components.responses as unknown as Record<string, Answer>

/** undefined, which no schema here allows, for what isn't JSON. */
function read(body: string): unknown {
  try {
    return JSON.parse(body)
  } catch {
    return undefined
  }
}

/** What is wrong with the value, or null. */
function problemWith(value: unknown, media: Media) {
  if (value === undefined) return "No JSON"
  const { schema } = media.content!["application/json"]
  const { valid, errors } = new Validator(
    { ...schema, components } as Schema,
    "2020-12"
  ).validate(value)
  return valid ? null : errors.map(({ error }) => error).join(" ")
}

export const operations = Object.entries(paths).flatMap(([path, methods]) =>
  Object.keys(methods).map((method) => `${method.toUpperCase()} ${path}`)
)

/** Throws if the document doesn't allow this answer, or not to this request. For a route that isn't in it, never. */
export async function checkAnswer(
  request: { method: string; path: string; headers: Headers; body: unknown },
  answer: Response
) {
  const { method, path, headers, body } = request
  const operation = paths[path.split("?")[0]]?.[method.toLowerCase()]
  if (!operation) return
  const wrong = (what: string) =>
    new Error(`${method} ${path} isn't as in docs/openapi.json: ${what}`)

  const wrongRequest =
    operation.requestBody && typeof body === "string"
      ? problemWith(read(body), operation.requestBody)
      : null

  const listed = operation.responses[answer.status]
  if (!listed) {
    // What a request gets that the document doesn't have is nobody's business.
    if (wrongRequest) return
    throw wrong(`status ${answer.status}`)
  }
  const allowed = listed.$ref
    ? responses[listed.$ref.split("/").at(-1)!]
    : listed
  const said = await answer.clone().json<{ answers?: SyncAnswer[] } | null>()
  const problem = problemWith(said, allowed)
  if (problem) throw wrong(problem)
  if (answer.status !== 200) return

  // A list of changes is accepted even if some of them are refused, each with its own answer.
  const isRefused = said?.answers?.some(({ status }) => status === "refused")
  if (wrongRequest && !isRefused)
    throw wrong(`the request was accepted. ${wrongRequest}`)
  const token = answer.headers.has("set-auth-token")
  const header = allowed.headers?.["set-auth-token"]
  if (token && !header) throw wrong("a token")
  if (
    header?.$ref.endsWith("/NewToken") &&
    token !== (headers.get("x-session") === "token" && !headers.has("origin"))
  )
    throw wrong(token ? "a token" : "no token")
}
