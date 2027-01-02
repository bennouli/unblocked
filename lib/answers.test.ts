import { describe, expect, test } from "vitest"

import { refusal } from "@/shared/protocol"

import {
  isGoal,
  readAnswers,
  readConfig,
  readErrorCode,
  readPage,
  readUser,
} from "./answers"
import type { Goal } from "./graph"

const step = { t: "Hi", n: ["s"], a: true, d: false }
const goal: Goal = {
  root: "g",
  nodes: {
    g: step,
    s: {
      ...step,
      n: [],
      w: 5,
      u: true,
      x: "More",
      // Two, so that a broken one comes after one that is fine.
      k: [
        { i: "t1", t: "Task", d: true },
        { i: "t2", t: "Task", d: false },
      ],
    },
  },
  doing: "s",
  stuck: { blocker: 0, start: 1 },
  at: 7,
  project: { name: "Home", icon: "home" },
}

/** Everything that JSON can hold in place of what is right. */
const OTHERS = [undefined, null, true, 1, "x", [], [1], {}, { x: 1 }]
const kind = (value: unknown) =>
  value === null ? "null" : Array.isArray(value) ? "list" : typeof value

/** Copies of a value, each with one field at any depth that is missing or of another kind. `free` fields may be anything. */
function* broken(value: unknown, free: string[] = []): Generator<unknown> {
  for (const other of OTHERS) if (kind(other) !== kind(value)) yield other
  if (typeof value !== "object" || value === null) return
  for (const [key, inner] of Object.entries(value)) {
    if (free.includes(key)) continue
    for (const other of broken(inner, free))
      yield Array.isArray(value)
        ? value.map((x, i) => (`${i}` === key ? other : x))
        : { ...value, [key]: other }
  }
}

describe("a goal", () => {
  test("is one with all its fields, also with some that were added later", () => {
    expect(isGoal(goal)).toBe(true)
    expect(isGoal({ ...goal, doing: null, more: 1 })).toBe(true)
  })

  test("isn't one with a field that is missing or of another kind", () => {
    let count = 0
    for (const other of broken(goal)) {
      const { doing, nodes, project } = (other ?? {}) as Goal
      // These may be missing.
      if (doing === null || (nodes?.s && nodes.s.w === undefined)) continue
      if (nodes?.s && nodes.s.u === undefined) continue
      if (nodes?.s && (nodes.s.x === undefined || nodes.s.k === undefined))
        continue
      if (Object.hasOwn(Object(other), "project") && project === undefined)
        continue
      count++
      expect(isGoal(other), JSON.stringify(other)).toBe(false)
    }
    expect(count).toBeGreaterThan(100)
  })

  test("has the step that is the goal itself", () => {
    expect(isGoal({ ...goal, root: "x" })).toBe(false)
    expect(isGoal({ ...goal, root: "toString" })).toBe(false)
  })
})

const page = {
  goals: [
    { id: "a", version: 1, goal },
    { id: "b", version: 2, goal: null },
  ],
  cursor: "2",
  more: false,
}
const answers = {
  answers: [
    { id: "a", status: "ok", version: 1, goal },
    { id: "b", status: "ok", version: 2, goal: null },
    refusal("c", "busy"),
    { id: "d", status: "refused", reason: "a new one", retry: false },
  ],
}

test("answers of the server are read, whatever it adds to them", () => {
  expect(readPage({ ...page, more: true, x: 1 })).toMatchObject({ more: true })
  expect(readAnswers({ ...answers, x: 1 })).toEqual(answers.answers)
  const user = { id: "u", email: "a@mail.example" }
  expect(readUser({ token: "t", user: { ...user, name: "" } })).toEqual(user)
  const config = { signIn: { email: false, apple: true } }
  expect(readConfig(config)).toEqual(config)
})

test("anything else is not taken for an answer", () => {
  // `version` isn't used. A goal may be null, and has a test of its own.
  const free = ["version", "goal"]
  for (const other of broken(page, free)) expect(readPage(other)).toBeNull()
  for (const other of broken(answers, free))
    expect(readAnswers(other)).toBeNull()
  expect(readPage({ ...page, goals: [{ id: "a", goal: {} }] })).toBeNull()
  const wrong = { id: "a", status: "ok", goal: {} }
  expect(readAnswers({ answers: [wrong] })).toBeNull()
  for (const other of broken({ user: { id: "u", email: "e" } }))
    expect(readUser(other)).toBeNull()
  for (const other of broken({ signIn: { email: true } }))
    expect(readConfig(other)).toBeNull()
})

test("an error's code is the Worker's or Better Auth's", () => {
  expect(readErrorCode({ error: "busy" })).toBe("busy")
  expect(readErrorCode({ code: "INVALID_OTP", message: "…" })).toBe(
    "INVALID_OTP"
  )
  for (const other of [null, "x", [], {}, { error: 5 }])
    expect(readErrorCode(other)).toBeNull()
})
