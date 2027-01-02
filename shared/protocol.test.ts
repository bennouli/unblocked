import { describe, expect, test } from "vitest"
import { z } from "zod"

import type { Goal } from "../lib/graph"
import {
  MAX_CHANGES,
  MAX_DESCRIPTION_LENGTH,
  MAX_PROJECT_NAME_LENGTH,
  MAX_STEPS,
  MAX_STUCK,
  MAX_TASKS,
  MAX_TEXT_LENGTH,
  MAX_TIME,
  MAX_VERSION,
  PAGE_GOALS,
} from "./limits"
import {
  ERROR_STATUS,
  errorSchema,
  goalSchema,
  goalsPageSchema,
  goalsQuerySchema,
  isTemporary,
  configSchema,
  cursorText,
  readCursor,
  readGoal,
  readSyncRequest,
  refusal,
  REFUSALS,
  syncAnswerSchema,
  syncRequestSchema,
  syncResponseSchema,
  type RefusalReason,
} from "./protocol"

const goal = (): Goal => ({
  root: "goal",
  nodes: {
    goal: { t: "Goal", n: ["a"], a: true, d: false },
    a: {
      t: "Step",
      n: [],
      a: false,
      d: false,
      w: 5,
      u: true,
      x: "What it means",
      k: [
        { i: "t1", t: "One", d: true },
        { i: "t2", t: "", d: false },
      ],
    },
  },
  doing: "a",
  stuck: { blocker: 1, start: 0 },
  at: 7,
  project: { name: "Home", icon: "home" },
})

/** The goal with one value replaced. */
function goalWith(path: string, value: unknown) {
  const changed = goal()
  const keys = path.split(".")
  const last = keys.pop()!
  let at = changed as unknown as Record<string, unknown>
  for (const key of keys) at = at[key] as Record<string, unknown>
  if (value === undefined) delete at[last]
  else at[last] = value
  return changed
}

describe("readGoal", () => {
  test("reads a goal as it is", () => {
    expect(readGoal(goal())).toEqual({ ok: true, goal: goal() })
  })

  test.each([
    ["at", MAX_TIME],
    ["at", 0],
    ["nodes.a.w", MAX_TIME],
    ["nodes.a.w", 0],
    ["nodes.a.w", undefined],
    ["nodes.a.u", undefined],
    ["nodes.a.x", undefined],
    ["nodes.a.x", " "],
    ["nodes.a.x", "👍".repeat(MAX_DESCRIPTION_LENGTH)],
    ["nodes.a.k", undefined],
    ["nodes.a.k.0.t", "👍".repeat(MAX_TEXT_LENGTH)],
    [
      "nodes.a.k",
      Array.from({ length: MAX_TASKS }, (_, i) => ({
        i: `${i}`,
        t: "",
        d: false,
      })),
    ],
    ["stuck.start", MAX_STUCK],
    ["stuck.blocker", 0],
    ["doing", null],
    ["project", undefined],
    ["project.name", " x "],
    ["project.name", "👍".repeat(MAX_PROJECT_NAME_LENGTH)],
    ["project.icon", "an-icon-from-later"],
  ])("accepts %s: %j", (path, value) => {
    expect(readGoal(goalWith(path, value)).ok).toBe(true)
  })

  test.each([
    ["root", undefined],
    ["root", "gone"],
    ["nodes", []],
    ["nodes.A", { t: "", n: [], a: true, d: false }],
    ["nodes.a", null],
    ["nodes.a.t", 1],
    ["nodes.a.t", "\ud83d"],
    ["nodes.a.n", "goal"],
    ["nodes.a.n", ["goal"]],
    ["nodes.a.a", undefined],
    ["nodes.a.d", 0],
    ["nodes.a.w", null],
    ["nodes.a.u", false],
    ["nodes.a.u", null],
    ["nodes.a.w", -1],
    ["nodes.a.w", 1.5],
    ["nodes.a.w", MAX_TIME + 1],
    ["nodes.a.w", Infinity],
    ["nodes.a.x", ""],
    ["nodes.a.x", null],
    ["nodes.a.x", 1],
    ["nodes.a.x", "\ud83d"],
    ["nodes.a.k", []],
    ["nodes.a.k", null],
    ["nodes.a.k", { i: "t1", t: "", d: false }],
    ["nodes.a.k.0", null],
    ["nodes.a.k.0.i", undefined],
    ["nodes.a.k.0.i", ""],
    ["nodes.a.k.0.i", "T1"],
    ["nodes.a.k.0.i", "constructor"],
    ["nodes.a.k.0.i", "t2"],
    ["nodes.a.k.0.t", undefined],
    ["nodes.a.k.0.t", 1],
    ["nodes.a.k.0.t", "\ud83d"],
    ["nodes.a.k.0.d", undefined],
    ["nodes.a.k.0.d", 0],
    ["doing", undefined],
    ["doing", "gone"],
    ["stuck.start", -1],
    ["stuck.start", 0.5],
    ["stuck.blocker", MAX_STUCK + 1],
    ["at", NaN],
    ["at", -1],
    ["at", MAX_TIME + 1],
    ["project", null],
    ["project", "Home"],
    ["project.name", undefined],
    ["project.name", 1],
    ["project.name", ""],
    ["project.name", " \n\u00a0"],
    ["project.name", "\ud83d"],
    ["project.icon", undefined],
    ["project.icon", ""],
    ["project.icon", "Home"],
  ])("refuses %s: %j", (path, value) => {
    expect(readGoal(goalWith(path, value))).toEqual({
      ok: false,
      reason: "invalid",
    })
  })

  test.each([undefined, null, 1, "x", []])("refuses %j", (value) => {
    expect(readGoal(value)).toEqual({ ok: false, reason: "invalid" })
  })

  test.each(["x", "nodes.a.y", "nodes.a.k.0.x", "stuck.x", "project.x"])(
    "ignores a field it doesn't know, %s, and leaves it out",
    (path) => {
      expect(readGoal(goalWith(path, 1))).toEqual({ ok: true, goal: goal() })
    }
  )

  test("refuses the id __proto__ wherever it is", () => {
    const json = JSON.stringify(goal())
    const step = '{"t":"","n":[],"a":true,"d":false}'
    for (const text of [
      json.replace('"nodes":{', `"nodes":{"__proto__":${step},`),
      json.replace('["a"]', '["a","__proto__"]'),
      json.replace('"doing":"a"', '"doing":"__proto__"'),
    ]) {
      expect(text).not.toBe(json)
      expect(readGoal(JSON.parse(text)).ok).toBe(false)
    }
  })

  test("leaves out a field named __proto__, like any it doesn't know", () => {
    const json = JSON.stringify(goal())
    for (const text of [
      json.replace('"a":{', '"a":{"__proto__":1,'),
      json.replace('"stuck":{', '"stuck":{"__proto__":1,'),
      json.replace('"project":{', '"project":{"__proto__":1,'),
      json.replace('{"i":', '{"__proto__":1,"i":'),
      json.replace("{", '{"__proto__":1,'),
    ]) {
      expect(text).not.toBe(json)
      const read = readGoal(JSON.parse(text))
      expect(read).toEqual({ ok: true, goal: goal() })
      expect(JSON.stringify(read.ok && read.goal)).toBe(json)
    }
  })

  test("has another reason for a goal over a limit", () => {
    const long = goalWith("nodes.a.t", "x".repeat(MAX_TEXT_LENGTH + 1))
    expect(readGoal(long)).toEqual({ ok: false, reason: "too-large" })
    for (const [path, value] of [
      ["nodes.a.x", "x".repeat(MAX_DESCRIPTION_LENGTH + 1)],
      ["nodes.a.k.0.t", "x".repeat(MAX_TEXT_LENGTH + 1)],
      [
        "nodes.a.k",
        Array.from({ length: MAX_TASKS + 1 }, (_, i) => ({
          i: `${i}`,
          t: "",
          d: false,
        })),
      ],
    ] as const)
      expect(readGoal(goalWith(path, value))).toEqual({
        ok: false,
        reason: "too-large",
      })
    const name = "x".repeat(MAX_PROJECT_NAME_LENGTH + 1)
    expect(readGoal(goalWith("project.name", name))).toEqual({
      ok: false,
      reason: "too-large",
    })
  })
})

describe("readSyncRequest", () => {
  const change = (n: number, rest: object = {}) => ({
    id: `change-${n}`,
    goalId: `goal-${n}`,
    base: null,
    goal: goal(),
    ...rest,
  })
  const read = (...changes: unknown[]) => readSyncRequest({ changes })

  test("reads new, changed and deleted goals", () => {
    const changes = [
      change(1),
      change(2, { base: goal() }),
      change(3, { base: goal(), goal: null }),
    ]
    expect(read(...changes)).toEqual(
      changes.map((x) => ({ ok: true, change: x }))
    )
    expect(read()).toEqual([])
  })

  test("refuses a broken change without holding up the others", () => {
    const long = goalWith("nodes.a.t", "x".repeat(MAX_TEXT_LENGTH + 1))
    expect(
      read(
        change(1, { goal: goalWith("root", "gone") }),
        change(2, { base: goalWith("root", "gone") }),
        change(3, { goal: long }),
        change(4, { goalId: "__proto__" }),
        change(5, { goal: goalWith("project.icon", "A") }),
        change(6, { goal: undefined }),
        change(7, { base: undefined }),
        change(8)
      )
    ).toEqual([
      { ok: false, id: "change-1", reason: "invalid" },
      { ok: false, id: "change-2", reason: "invalid" },
      { ok: false, id: "change-3", reason: "too-large" },
      { ok: false, id: "change-4", reason: "invalid" },
      { ok: false, id: "change-5", reason: "invalid" },
      { ok: false, id: "change-6", reason: "invalid" },
      { ok: false, id: "change-7", reason: "invalid" },
      { ok: true, change: change(8) },
    ])
  })

  test("ignores fields it doesn't know, and leaves them out", () => {
    expect(readSyncRequest({ changes: [change(1, { x: 1 })], x: 1 })).toEqual([
      { ok: true, change: change(1) },
    ])
  })

  test.each<[string, unknown]>([
    ["no body", undefined],
    ["no list", {}],
    ["a change without an id", { changes: [change(1, { id: undefined })] }],
    ["a change with a bad id", { changes: [change(1, { id: "A" })] }],
    [
      "two changes with one id",
      { changes: [change(1), change(2, { id: "change-1" })] },
    ],
    [
      "two changes of one goal",
      { changes: [change(1), change(2, { goalId: "goal-1" })] },
    ],
    [
      "too many changes",
      { changes: Array.from({ length: MAX_CHANGES + 1 }, (_, i) => change(i)) },
    ],
  ])("refuses the whole request for %s", (_, body) => {
    expect(readSyncRequest(body)).toBeNull()
  })

  test("takes as many changes as the limit says", () => {
    const changes = Array.from({ length: MAX_CHANGES }, (_, i) => change(i))
    expect(read(...changes)).toHaveLength(MAX_CHANGES)
  })

  test("the published schema asks for the same", () => {
    const passes = (body: unknown) => syncRequestSchema.safeParse(body).success
    const changes = Array.from({ length: MAX_CHANGES }, (_, i) => change(i))
    expect(passes({ changes })).toBe(true)
    expect(passes({ changes: [] })).toBe(true)
    expect(passes({ changes: [...changes, change(MAX_CHANGES)] })).toBe(false)
    expect(passes({})).toBe(false)
  })
})

describe("readCursor", () => {
  test("reads the cursor, or starts at 0", () => {
    expect(readCursor({})).toEqual({ version: 0, purged: 0 })
    expect(readCursor({ since: "0" })).toEqual({ version: 0, purged: 0 })
    expect(readCursor({ since: "42" })).toEqual({ version: 42, purged: 42 })
  })

  test.each([
    { version: 42, purged: 57 },
    { version: MAX_VERSION - 1, purged: MAX_VERSION },
    { version: MAX_VERSION, purged: MAX_VERSION },
  ])("reads what cursorText wrote: %j", (cursor) =>
    expect(readCursor({ since: cursorText(cursor) })).toEqual(cursor)
  )

  test("a cursor is a plain number once it is past every purged version", () => {
    expect(cursorText({ version: 42, purged: 42 })).toBe("42")
    expect(cursorText({ version: 42, purged: 7 })).toBe("42")
  })

  test.each([
    "",
    "-1",
    "1.5",
    "1e3",
    " 1",
    "1 ",
    "x",
    "1-",
    "1-2-3",
    `${MAX_VERSION}0`,
    `1-${MAX_VERSION}0`,
  ])("refuses %j", (since) => expect(readCursor({ since })).toBeNull())

  test("ignores a query it doesn't know", () => {
    expect(readCursor({ sinse: "1" })).toEqual({ version: 0, purged: 0 })
    expect(readCursor({ since: "1", x: "2" })).toEqual({
      version: 1,
      purged: 1,
    })
  })
})

describe("answers", () => {
  const ok = { id: "c", status: "ok", version: 1, goal: goal() }

  test("a refusal says whether to send the change again", () => {
    const retry = Object.keys(REFUSALS).filter((reason) => {
      const answer = refusal("c", reason as RefusalReason)
      expect(syncAnswerSchema.parse(answer)).toEqual(answer)
      expect(answer).toMatchObject({ id: "c", status: "refused", reason })
      return answer.status === "refused" && answer.retry
    })
    expect(retry).toEqual(["merge-too-large", "account-full", "busy"])
  })

  test("clients can read what a later version of the server adds", () => {
    const answers = [
      { ...ok, more: 1 },
      { ...ok, goal: null },
      { id: "c", status: "refused", reason: "new", retry: true, more: 1 },
    ]
    expect(syncResponseSchema.parse({ answers, more: 1 })).toEqual({
      answers,
      more: 1,
    })
    const { id, version, goal } = ok
    const page = {
      goals: [{ id, version, goal, more: 1 }],
      cursor: "1",
      more: false,
      extra: 1,
    }
    expect(goalsPageSchema.parse(page)).toEqual(page)
    const config = { signIn: { email: true, apple: false, other: true }, x: 1 }
    expect(configSchema.parse(config)).toEqual(config)
    expect(errorSchema.parse({ error: "new", more: 1 })).toEqual({
      error: "new",
      more: 1,
    })
  })

  test.each<[string, z.ZodType, unknown]>([
    ["no goal", syncAnswerSchema, { ...ok, goal: undefined }],
    ["version 0", syncAnswerSchema, { ...ok, version: 0 }],
    [
      "a version that is too high",
      syncAnswerSchema,
      { ...ok, version: MAX_VERSION + 1 },
    ],
    [
      "a refusal that doesn't say what to do",
      syncAnswerSchema,
      { id: "c", status: "refused", reason: "busy" },
    ],
    ["an empty body", syncResponseSchema, {}],
    ["a body without a code", errorSchema, {}],
    [
      "a page with a goal without version",
      goalsPageSchema,
      { goals: [{ id: "g", goal: null }], more: false, cursor: "1" },
    ],
    ["a page without cursor", goalsPageSchema, { goals: [], more: false }],
    [
      "a cursor that can't be sent back",
      goalsPageSchema,
      { goals: [], more: false, cursor: "-1" },
    ],
    [
      "ways to sign in without one for email",
      configSchema,
      { signIn: { apple: true } },
    ],
    [
      "ways to sign in without one for Apple",
      configSchema,
      { signIn: { email: true } },
    ],
    [
      "a page with too many goals",
      goalsPageSchema,
      { goals: Array(PAGE_GOALS + 1).fill(ok), cursor: "1", more: true },
    ],
  ])("%s is no answer", (_, schema, value) => {
    expect(schema.safeParse(value).success).toBe(false)
  })
})

test("only a request that failed for now is worth repeating", () => {
  const codes = Object.entries(ERROR_STATUS)
  expect(
    codes.filter(([, status]) => isTemporary(status)).map(([code]) => code)
  ).toEqual(["too-many-requests", "server-error", "unavailable"])
})

describe("JSON Schema", () => {
  // Clients generated from them take over the names.
  test("every shape can be written as one, under its own name", () => {
    const names = [
      syncRequestSchema,
      syncResponseSchema,
      goalsPageSchema,
      errorSchema,
    ].map((schema) => {
      const { $ref, $defs } = z.toJSONSchema(schema)
      return [$ref, ...Object.keys($defs!).sort()]
    })
    expect(names).toEqual([
      [
        "#/$defs/SyncRequest",
        "Change",
        "Goal",
        "Project",
        "Step",
        "SyncRequest",
        "Task",
      ],
      [
        "#/$defs/SyncResponse",
        "Goal",
        "Project",
        "Step",
        "SyncAnswer",
        "SyncResponse",
        "Task",
      ],
      ["#/$defs/GoalsPage", "Goal", "GoalsPage", "Project", "Step", "Task"],
      ["#/$defs/Error", "Error"],
    ])
    expect(() => z.toJSONSchema(goalsQuerySchema)).not.toThrow()
  })

  test("has the limits that goalProblem checks", () => {
    const { Goal, Step } = z.toJSONSchema(goalSchema).$defs!
    expect(Goal.properties!.nodes).toMatchObject({ maxProperties: MAX_STEPS })
    expect(Step.properties!.t).toMatchObject({
      maxLength: MAX_TEXT_LENGTH,
    })
    expect(Step.properties!.n).toMatchObject({ uniqueItems: true })
    expect(Step.properties!.x).toMatchObject({
      minLength: 1,
      maxLength: MAX_DESCRIPTION_LENGTH,
    })
    expect(Step.properties!.k).toMatchObject({
      minItems: 1,
      maxItems: MAX_TASKS,
    })
    const { Project, Task } = z.toJSONSchema(goalSchema).$defs!
    expect(Task.properties!.t).toMatchObject({ maxLength: MAX_TEXT_LENGTH })
    expect(Project.properties!.name).toMatchObject({
      maxLength: MAX_PROJECT_NAME_LENGTH,
    })
  })
})
