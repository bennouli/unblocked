import * as fc from "fast-check"
import { beforeEach, describe, expect, test, vi } from "vitest"

import { loadEntries, saveEntry } from "../lib/goal-storage"
import * as store from "../lib/goal-store"
import {
  linkableSteps,
  liveSteps,
  newId,
  openBlockers,
  readySteps,
  stepState,
  waitingSteps,
  type Goal,
  type Step,
} from "../lib/graph"
import {
  goalBytes,
  goalProblem,
  ID_PATTERN,
  isWellFormed,
  sameGoal,
  tidyGoal,
} from "./goal"
import {
  MAX_GOAL_BYTES,
  MAX_ID_LENGTH,
  MAX_LINKS,
  MAX_PROJECT_NAME_LENGTH,
  MAX_STEPS,
  MAX_TEXT_LENGTH,
  MAX_TIME,
} from "./limits"
import { readGoal } from "./protocol"

const step = (n: string[] = [], rest: Partial<Step> = {}): Step => ({
  t: "",
  n,
  a: true,
  d: false,
  ...rest,
})

const goal = (nodes: Goal["nodes"], rest: Partial<Goal> = {}): Goal => ({
  root: "goal",
  nodes,
  doing: null,
  stuck: { blocker: 0, start: 0 },
  at: 0,
  ...rest,
})

/** `count` steps, each in the way of the one before. */
const chain = (count: number, last: string[] = []) => {
  const ids = ["goal", ...Array.from({ length: count - 1 }, (_, i) => `s${i}`)]
  return goal(
    Object.fromEntries(
      ids.map((id, i) => [id, step(i < count - 1 ? [ids[i + 1]] : last)])
    )
  )
}

describe("ID_PATTERN", () => {
  test("accepts every id the app makes, and UUIDs", () => {
    for (let i = 0; i < 1000; i++) expect(newId()).toMatch(ID_PATTERN)
    for (const id of ["i", "3f2504e0-4f89-41d3-9a0c-0305e82c3301"])
      expect(id).toMatch(ID_PATTERN)
    expect("x".repeat(MAX_ID_LENGTH)).toMatch(ID_PATTERN)
    // Starts and ends like a name that is refused.
    expect("constructor2").toMatch(ID_PATTERN)
  })

  test.each(["", "A", "a b", "a_b", "é", "a\n", "x".repeat(MAX_ID_LENGTH + 1)])(
    "refuses %j",
    (id) => expect(id).not.toMatch(ID_PATTERN)
  )

  test("refuses every name that all objects have", () => {
    for (const name of Object.getOwnPropertyNames(Object.prototype))
      expect(name).not.toMatch(ID_PATTERN)
  })
})

test("isWellFormed finds half characters", () => {
  expect(isWellFormed("ok 👍")).toBe(true)
  expect(isWellFormed("\ud83d")).toBe(false)
  expect(isWellFormed("a\udc4d b")).toBe(false)
})

test("goalBytes counts the bytes of the JSON in UTF-8", () => {
  for (const t of [
    "plain",
    "\u007f\u0080",
    "\u07ff\u0800",
    "\uffff\u{10000}",
    '"\n',
  ])
    expect(goalBytes(goal({ goal: step([], { t }) }))).toBe(
      new TextEncoder().encode(JSON.stringify(goal({ goal: step([], { t }) })))
        .length
    )
})

describe("goalProblem", () => {
  test.each<[string, Goal]>([
    ["a single step", goal({ goal: step() })],
    [
      "a step in the way of two others",
      goal({ goal: step(["a", "b"]), a: step(["b"]), b: step() }),
    ],
    ["a started step", goal({ goal: step() }, { doing: "goal" })],
    ["a step that nothing links to", goal({ goal: step(), loose: step() })],
  ])("finds nothing wrong with %s", (_, g) => {
    expect(goalProblem(g)).toBeNull()
  })

  test.each<[string, Goal]>([
    ["no root", goal({ a: step() })],
    ["a root that only every object has", goal({}, { root: "constructor" })],
    ["a started step that is gone", goal({ goal: step() }, { doing: "gone" })],
    ["a link to a missing step", goal({ goal: step(["gone"]) })],
    ["a link to what every object has", goal({ goal: step(["constructor"]) })],
    ["a repeated link", goal({ goal: step(["a", "a"]), a: step() })],
    ["a step in its own way", goal({ goal: step(["goal"]) })],
    [
      "a loop below the goal",
      goal({ goal: step(["a"]), a: step(["b"]), b: step(["a"]) }),
    ],
    [
      "a loop that nothing links to",
      goal({ goal: step(), a: step(["b"]), b: step(["a"]) }),
    ],
  ])("calls %s invalid", (_, g) => {
    expect(goalProblem(g)).toBe("invalid")
  })

  test("allows as much as the limits say, and no more", () => {
    const text = (t: string) => goal({ goal: step([], { t }) })
    expect(goalProblem(text("👍".repeat(MAX_TEXT_LENGTH)))).toBeNull()
    expect(goalProblem(text("x".repeat(MAX_TEXT_LENGTH + 1)))).toBe("too-large")

    const named = (name: string) =>
      goal({ goal: step() }, { project: { name, icon: "home" } })
    expect(goalProblem(named("👍".repeat(MAX_PROJECT_NAME_LENGTH)))).toBeNull()
    expect(goalProblem(named("x".repeat(MAX_PROJECT_NAME_LENGTH + 1)))).toBe(
      "too-large"
    )

    expect(goalProblem(chain(MAX_STEPS))).toBeNull()
    expect(goalProblem(chain(MAX_STEPS + 1))).toBe("too-large")

    const wide = (links: number) => {
      const ids = Array.from({ length: links }, (_, i) => `s${i}`)
      return goal({
        goal: step(ids),
        ...Object.fromEntries(ids.map((id) => [id, step()])),
      })
    }
    expect(goalProblem(wide(MAX_LINKS))).toBeNull()
    expect(goalProblem(wide(MAX_LINKS + 1))).toBe("too-large")

    const heavy = chain(MAX_STEPS)
    let left = MAX_GOAL_BYTES - goalBytes(heavy)
    for (const x of Object.values(heavy.nodes)) {
      x.t = "x".repeat(Math.min(left, MAX_TEXT_LENGTH))
      left -= x.t.length
    }
    expect(goalBytes(heavy)).toBe(MAX_GOAL_BYTES)
    expect(goalProblem(heavy)).toBeNull()
    heavy.at = 10
    expect(goalProblem(heavy)).toBe("too-large")
  })

  test("copes with goals made to break it", () => {
    // A recursive walk would overflow, one that takes every way would never end.
    expect(goalProblem(chain(100_000))).toBe("too-large")
    expect(goalProblem(chain(100_000, ["goal"]))).toBe("invalid")
    const nodes: Goal["nodes"] = { goal: step(["a0", "b0"]) }
    for (let i = 0; i < 400; i++)
      for (const x of ["a", "b"])
        nodes[x + i] = step(i < 399 ? [`a${i + 1}`, `b${i + 1}`] : [])
    expect(goalProblem(goal(nodes))).toBeNull()
    expect(tidyGoal(goal(nodes))).toEqual(goal(nodes))
  })
})

describe("sameGoal", () => {
  const one = goal(
    { goal: step(["a", "b"]), a: step([], { w: 1 }), b: step() },
    { doing: "a", project: { name: "Home", icon: "home" } }
  )

  test("goes by content, not by the order of the steps", () => {
    const { goal: root, a, b } = structuredClone(one.nodes)
    expect(sameGoal(one, { ...one, nodes: { b, a, goal: root } })).toBe(true)
    expect(sameGoal(null, null)).toBe(true)
  })

  test.each<[string, Goal | null]>([
    ["no goal", null],
    ["another root", { ...one, root: "a" }],
    ["another started step", { ...one, doing: null }],
    ["another time of change", { ...one, at: 1 }],
    ["another counter", { ...one, stuck: { blocker: 1, start: 0 } }],
    ["the other counter", { ...one, stuck: { blocker: 0, start: 1 } }],
    ["no project", { ...one, project: undefined }],
    ["another project", { ...one, project: { name: "Work", icon: "home" } }],
    ["another icon", { ...one, project: { name: "Home", icon: "work" } }],
    ["one step more", { ...one, nodes: { ...one.nodes, c: step() } }],
    [
      "another step",
      goal(
        { goal: step(["a", "b"]), a: step([], { w: 1 }), c: step() },
        { doing: "a", project: one.project }
      ),
    ],
    ...(
      [
        ["text", step(["a", "b"], { t: "x" })],
        ["answer", step(["a", "b"], { a: false })],
        ["done", step(["a", "b"], { d: true })],
        ["time", step(["a", "b"], { w: 1 })],
        ["unattainable", step(["a", "b"], { u: true })],
        ["links", step(["a"])],
        ["order of links", step(["b", "a"])],
      ] as const
    ).map(([what, root]): [string, Goal] => [
      `another ${what}`,
      { ...one, nodes: { ...one.nodes, goal: root } },
    ]),
  ])("tells %s apart", (_, other) => {
    expect(sameGoal(one, other)).toBe(false)
    expect(sameGoal(other, one)).toBe(false)
  })
})

describe("tidyGoal", () => {
  test("changes nothing about a goal that is fine", () => {
    const fine = goal(
      {
        goal: step(["a", "b"], { t: "👍" }),
        a: step(["b"], { a: false, w: MAX_TIME, u: true }),
        b: step([], { d: true, w: 0 }),
      },
      {
        doing: "a",
        stuck: { blocker: 1, start: 2 },
        at: MAX_TIME,
        project: { name: " 👍 ", icon: "x".repeat(MAX_ID_LENGTH) },
      }
    )
    const before = structuredClone(fine)
    expect(tidyGoal(fine)).toEqual(before)
    expect(fine).toEqual(before)
    expect(Object.keys(tidyGoal(fine).nodes)).toEqual(["goal", "a", "b"])
  })

  test("drops what points to nothing, and what nothing points to", () => {
    const broken = goal(
      {
        goal: step(["gone", "a", "a", "constructor"]),
        a: step(),
        loose: step(["looser"]),
        looser: step(),
      },
      { doing: "loose" }
    )
    expect(tidyGoal(broken)).toEqual(goal({ goal: step(["a"]), a: step() }))
  })

  test("drops the link that closes a loop, and keeps the steps", () => {
    const broken = goal({
      goal: step(["a", "c"]),
      a: step(["a", "b"]),
      b: step(["goal", "a", "c"]),
      c: step(),
    })
    expect(tidyGoal(broken)).toEqual(
      goal({
        goal: step(["a", "c"]),
        a: step(["b"]),
        b: step(["c"]),
        c: step(),
      })
    )
  })

  test("repairs texts and times, and leaves out unknown fields", () => {
    const text = (t: string) =>
      tidyGoal(goal({ goal: step([], { t }) })).nodes.goal.t
    expect(text("a\ud83d b\udc4d")).toBe("a\ufffd b\ufffd")
    expect(text("👍".repeat(MAX_TEXT_LENGTH + 1))).toBe(
      "👍".repeat(MAX_TEXT_LENGTH)
    )
    for (const w of [-1, 1.5, MAX_TIME + 1, NaN, null as unknown as number])
      expect(tidyGoal(goal({ goal: step([], { w }) }, { at: w }))).toEqual(
        goal({ goal: step() })
      )
    const extra = {
      ...goal({ goal: { ...step(), x: 1 } as Step }),
      stuck: { blocker: 0, start: 0, x: 1 },
      x: 1,
    }
    expect(tidyGoal(extra)).toStrictEqual(goal({ goal: step() }))
  })

  test("repairs the name of a project, and drops a project it can't repair", () => {
    const tidy = (project: object) =>
      tidyGoal(goal({ goal: step() }, { project } as Partial<Goal>)).project
    expect(tidy({ name: "a\ud83d", icon: "home", x: 1 })).toStrictEqual({
      name: "a\ufffd",
      icon: "home",
    })
    expect(
      tidy({ name: "👍".repeat(MAX_PROJECT_NAME_LENGTH + 1), icon: "home" })
    ).toEqual({ name: "👍".repeat(MAX_PROJECT_NAME_LENGTH), icon: "home" })
    for (const project of [
      { name: "", icon: "home" },
      { name: " \n\u00a0", icon: "home" },
      { name: "Home", icon: "" },
      { name: "Home", icon: "Home" },
      { name: "Home", icon: "x".repeat(MAX_ID_LENGTH + 1) },
    ])
      expect(tidyGoal(goal({ goal: step() }, { project }))).toStrictEqual(
        goal({ goal: step() })
      )
  })
})

// The real store, so that this test notices when the app starts to save something else.
vi.mock("../lib/goal-storage", () => ({
  loadAccounts: () => ({
    current: { id: "ann", email: "", key: "" },
    parked: [],
  }),
  loadEntries: vi.fn(() => ({})),
  // The store goes by what it has itself when this is blocked.
  loadEntry: () => {
    throw new Error("SecurityError")
  },
  loadCursor: () => undefined,
  saveEntry: vi.fn(),
  onChangedElsewhere: () => () => {},
}))

describe("what the app saves", () => {
  let leave = () => {}
  beforeEach(() => {
    vi.stubGlobal("window", { scrollTo: () => {}, addEventListener() {} })
    vi.stubGlobal("document", { addEventListener() {} })
    vi.stubGlobal("location", { search: "" })
    vi.stubGlobal("fetch", () => Promise.reject(new Error("offline")))
    leave = store.subscribe(() => {})
    return () => {
      leave()
      vi.unstubAllGlobals()
    }
  })

  type Click = { what: number; x: number; y: number }

  /** Does one of the things that the screen offers for this goal, as components/blocker-map does. */
  function click(goal: Goal, { what, x, y }: Click) {
    const now = Date.now()
    const live = liveSteps(goal)
    const pick = (ids: string[], i: number) => ids[i % ids.length]
    if (goal.doing && live.includes(goal.doing)) {
      const id = goal.doing
      return [
        () => store.finish(id),
        () => store.hitBlocker(id),
        () => store.startSmaller(id, `smaller ${y}`),
        () => store.setTime(id, now + 1e6),
        () => store.putBack(),
        () => store.undo(),
      ][what % 6]()
    }
    const id = pick(Object.keys(goal.nodes), x)
    const ready = [...readySteps(goal, now), ...waitingSteps(goal, now)]
    if (what % 4 === 0 && ready.length) return store.start(pick(ready, x))
    if (stepState(goal, id, now) === "done") return store.reopen(id)
    const linkable = linkableSteps(goal, id)
    const blockers = openBlockers(goal, id)
    return [
      () => store.addBlocker(id, `step ${y}`),
      () => store.addBlocker(id, `step ${y + 1}`),
      () => linkable.length && store.linkBlocker(id, pick(linkable, y)),
      () => blockers.length && store.removeBlocker(id, pick(blockers, y)),
      () => store.answer(id),
      () => store.rename(id, `name ${y}`),
      () => store.finish(id),
      () => id !== goal.root && store.deleteStep(id),
      () => store.setTime(id, now + 1e6),
      () => store.clearTime(id),
      () => store.undo(),
    ][what % 11]()
  }

  test("keeps the project of a goal that is edited", () => {
    const saved = vi.mocked(saveEntry)
    const project = { name: "Home", icon: "an-icon-from-later" }
    vi.mocked(loadEntries).mockReturnValueOnce({
      g: { goal: goal({ goal: step() }, { project }) },
    })
    // Opens the store again, to read the entries.
    leave()
    leave = store.subscribe(() => {})
    store.openGoal("g")
    store.rename("goal", "Renamed")
    expect(saved.mock.lastCall![2]!.goal).toMatchObject({
      nodes: { goal: { t: "Renamed" } },
      project,
    })
    saved.mockClear()
  })

  test("is accepted as it is", () => {
    const saved = vi.mocked(saveEntry)
    const nat = fc.nat(1000)
    const clicks = fc.array(fc.record({ what: nat, x: nat, y: fc.nat(5) }), {
      maxLength: 30,
    })
    return fc.assert(
      fc.property(clicks, (list) => {
        store.addGoal("Goal")
        const id = saved.mock.lastCall![1]
        for (const one of list) {
          const goal = saved.mock.lastCall![2]?.goal
          if (!goal) break // undone
          click(goal, one)
        }
        for (const [, x, entry] of saved.mock.calls) {
          expect(x).toMatch(ID_PATTERN)
          const goal = entry?.goal
          if (!goal) continue
          const json = JSON.parse(JSON.stringify(goal))
          expect(readGoal(json)).toEqual({ ok: true, goal: json })
          expect(tidyGoal(goal)).toEqual(goal)
        }
        expect(saved.mock.calls.every(([, x]) => x === id)).toBe(true)
        saved.mockClear()
      }),
      { seed: 1, numRuns: 100 }
    )
  })
})
