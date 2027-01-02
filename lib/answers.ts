import type { Config, GoalsPage, SyncAnswer } from "@/shared/protocol"

import type { Goal } from "./graph"

// Checks what comes from outside the page's own code: answers over the network and values in storage. Only the types come
// from shared/protocol.ts, because its schemas would bring zod into the page. The server has checked every goal in full;
// this makes sure that something else, such as the login page of a network, isn't taken for an answer.

type Fields = Record<string, unknown>

const isObject = (value: unknown): value is Fields =>
  typeof value === "object" && value !== null && !Array.isArray(value)

const isText = (value: unknown) => typeof value === "string"
const isNumber = (value: unknown) => typeof value === "number"
const isFlag = (value: unknown) => typeof value === "boolean"

const isTask = (value: unknown) =>
  isObject(value) && isText(value.i) && isText(value.t) && isFlag(value.d)

const isStep = (value: unknown) =>
  isObject(value) &&
  isText(value.t) &&
  Array.isArray(value.n) &&
  value.n.every(isText) &&
  isFlag(value.a) &&
  isFlag(value.d) &&
  (value.w === undefined || isNumber(value.w)) &&
  (value.u === undefined || value.u === true) &&
  (value.x === undefined || isText(value.x)) &&
  (value.k === undefined || (Array.isArray(value.k) && value.k.every(isTask)))

/** Whether the app can show this as a goal. */
export const isGoal = (value: unknown): value is Goal =>
  isObject(value) &&
  isObject(value.nodes) &&
  Object.values(value.nodes).every(isStep) &&
  isText(value.root) &&
  Object.hasOwn(value.nodes, value.root as string) &&
  (value.doing === null || isText(value.doing)) &&
  isObject(value.stuck) &&
  isNumber(value.stuck.blocker) &&
  isNumber(value.stuck.start) &&
  isNumber(value.at) &&
  (value.project === undefined ||
    (isObject(value.project) &&
      isText(value.project.name) &&
      isText(value.project.icon)))

export const isGoalOrNone = (value: unknown): value is Goal | null =>
  value === null || isGoal(value)

const isAnswer = (value: unknown) =>
  isObject(value) &&
  isText(value.id) &&
  (value.status === "ok"
    ? isGoalOrNone(value.goal)
    : value.status === "refused" && isText(value.reason) && isFlag(value.retry))

/** The answers to `POST /api/v1/goals/sync`, or null if this is something else. */
export const readAnswers = (body: unknown): SyncAnswer[] | null =>
  isObject(body) && Array.isArray(body.answers) && body.answers.every(isAnswer)
    ? body.answers
    : null

/** A page of `GET /api/v1/goals`, or null if this is something else. */
export const readPage = (body: unknown): GoalsPage | null =>
  isObject(body) &&
  Array.isArray(body.goals) &&
  body.goals.every(
    (x) => isObject(x) && isText(x.id) && isGoalOrNone(x.goal)
  ) &&
  isText(body.cursor) &&
  isFlag(body.more)
    ? (body as GoalsPage)
    : null

/** Who has just signed in, or null if this is something else. */
export function readUser(body: unknown): { id: string; email: string } | null {
  const user = isObject(body) ? body.user : null
  return isObject(user) && isText(user.id) && isText(user.email)
    ? { id: user.id as string, email: user.email as string }
    : null
}

/** How one can sign in, or null if this is something else. */
export const readConfig = (body: unknown): Config | null =>
  isObject(body) && isObject(body.signIn) && isFlag(body.signIn.email)
    ? (body as Config)
    : null

/** The code of an error: the Worker's own in `error`, Better Auth's in `code`. */
export function readErrorCode(body: unknown): string | null {
  if (!isObject(body)) return null
  const code = body.error ?? body.code
  return isText(code) ? (code as string) : null
}
