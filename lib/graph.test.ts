import * as fc from "fast-check"
import { describe, expect, test } from "vitest"

import { MAX_STEPS } from "@/shared/limits"

import { anyGraph, chain, dense, layers } from "./test-graphs"
import {
  goalsInOrder,
  lastTimeCome,
  linkableSteps,
  liveSteps,
  openBlockers,
  readyInAll,
  readySteps,
  stepState,
  waitingSteps,
  type Goal,
  type Graph,
  type Step,
} from "./graph"

const NOW = 1_000

const step = (n: string[] = [], rest: Partial<Step> = {}): Step => ({
  t: "",
  n,
  a: true,
  d: false,
  ...rest,
})

const graph = (nodes: Record<string, Step>): Graph => ({ root: "goal", nodes })

describe("stepState", () => {
  test.each<[string, Step, string]>([
    [
      "done wins over everything",
      step(["open"], { d: true, a: false }),
      "done",
    ],
    ["no answer yet", step(["open"], { a: false }), "ask"],
    ["an open blocker", step(["done", "open"]), "blocked"],
    ["a blocker wins over a time", step(["open"], { w: NOW + 1 }), "blocked"],
    ["only done blockers", step(["done"]), "ready"],
    ["a time in the future", step([], { w: NOW + 1 }), "later"],
    ["a time that has come", step([], { w: NOW }), "ready"],
  ])("%s", (_, goal, state) => {
    const g = graph({ goal, done: step([], { d: true }), open: step() })
    expect(stepState(g, "goal", NOW)).toBe(state)
  })
})

test("openBlockers leaves out done and missing steps", () => {
  const g = graph({
    goal: step(["done", "open", "gone"]),
    done: step([], { d: true }),
    open: step(),
  })
  expect(openBlockers(g, "goal")).toEqual(["open"])
})

describe("liveSteps", () => {
  test("lists a shared blocker once", () => {
    const g = graph({
      goal: step(["a", "b"]),
      a: step(["shared"]),
      b: step(["shared"]),
      shared: step(),
    })
    expect(liveSteps(g)).toEqual(["goal", "a", "shared", "b"])
  })

  test("skips steps that only matter to a done step", () => {
    const g = graph({
      goal: step(["done"]),
      done: step(["behind"], { d: true }),
      behind: step(),
    })
    expect(liveSteps(g)).toEqual(["goal"])
  })

  test("leaves out links to missing steps", () => {
    expect(liveSteps(graph({ goal: step(["gone"]) }))).toEqual(["goal"])
  })

  test("is empty for a done goal", () => {
    const g = graph({ goal: step(["a"], { d: true }), a: step() })
    expect(liveSteps(g)).toEqual([])
  })
})

test("readySteps and waitingSteps split the steps without blockers, the next to come back first", () => {
  const g = graph({
    goal: step(["late", "ready", "soon"]),
    late: step([], { w: NOW + 20 }),
    ready: step(),
    soon: step([], { w: NOW + 10 }),
  })
  expect(readySteps(g, NOW)).toEqual(["ready"])
  expect(waitingSteps(g, NOW)).toEqual(["soon", "late"])
})

describe("all goals together", () => {
  const goal = (
    at: number,
    nodes: Record<string, Step>,
    doing: string | null = null
  ): Goal => ({
    ...graph(nodes),
    at,
    doing,
    stuck: { blocker: 0, start: 0 },
  })

  test("goalsInOrder has the last changed goal first", () => {
    const goals = { b: goal(2, {}), c: goal(3, {}), a: goal(1, {}) }
    expect(goalsInOrder(goals)).toEqual(["c", "b", "a"])
  })

  test("readyInAll has the started steps first, then the others, by goal and in the order of the goal", () => {
    const goals = {
      old: goal(1, { goal: step(["a", "b"]), a: step(), b: step() }, "b"),
      single: goal(2, { goal: step() }),
      new: goal(3, { goal: step(["z", "y"]), y: step(), z: step() }, "y"),
    }
    expect(readyInAll(goals, NOW)).toEqual([
      { goal: "new", step: "y", isStarted: true },
      { goal: "old", step: "b", isStarted: true },
      { goal: "new", step: "z", isStarted: false },
      { goal: "single", step: "goal", isStarted: false },
      { goal: "old", step: "a", isStarted: false },
    ])
  })

  test("readyInAll leaves out what can't be done now, also if it was started", () => {
    const goals = {
      asked: goal(1, { goal: step([], { a: false }) }, "goal"),
      waiting: goal(2, { goal: step([], { w: NOW + 1 }) }),
      done: goal(3, { goal: step([], { d: true }) }),
    }
    expect(readyInAll(goals, NOW)).toEqual([])
  })

  test("lastTimeCome is the last time that isn't in the future, in any goal", () => {
    const goals = {
      a: goal(1, {
        goal: step(["x", "y"]),
        x: step([], { w: NOW }),
        y: step([], { w: NOW - 2 }),
      }),
      b: goal(2, {
        goal: step(["x"], { w: NOW - 1 }),
        x: step([], { w: NOW + 1 }),
      }),
    }
    expect(lastTimeCome(goals, NOW)).toBe(NOW)
    expect(lastTimeCome(goals, NOW - 1)).toBe(NOW - 1)
    expect(lastTimeCome(goals, NOW + 5)).toBe(NOW + 1)
    expect(lastTimeCome({ c: goal(1, { goal: step() }) }, NOW)).toBe(0)
  })
})

test("linkableSteps offers no step that would make a loop, is linked already or is done", () => {
  const g = graph({
    goal: step(["parent", "other", "done"]),
    parent: step(["it"]),
    it: step(["linked"]),
    linked: step(["below"]),
    below: step(),
    other: step(["leaf", "gone"]),
    leaf: step(),
    done: step([], { d: true }),
  })
  expect(linkableSteps(g, "it")).toEqual(["below", "other", "leaf"])
})

/** The rules as they read, without a thought for how long they take. */
const plainly = {
  live(g: Graph) {
    const seen: string[] = []
    const visit = (id: string) => {
      if (seen.includes(id) || g.nodes[id].d) return
      seen.push(id)
      g.nodes[id].n.forEach(visit)
    }
    visit(g.root)
    return seen
  },
  linkable(g: Graph, id: string) {
    const reaches = (from: string): boolean =>
      from === id || g.nodes[from].n.some(reaches)
    return Object.keys(g.nodes).filter(
      (x) => !g.nodes[x].d && !g.nodes[id].n.includes(x) && !reaches(x)
    )
  },
}

test("any goal gets the same steps in the same order as by the plain rules", () =>
  fc.assert(
    fc.property(anyGraph, (g) => {
      expect(liveSteps(g)).toEqual(plainly.live(g))
      for (const id in g.nodes)
        expect(linkableSteps(g, id)).toEqual(plainly.linkable(g, id))
    }),
    { seed: 1, numRuns: 300 }
  ))

// A walk that visits a step once for every way to it would never end with the second and third.
test.each([
  ["a chain", chain()],
  ["layers that share their blockers", layers()],
  ["as many links as fit", dense()],
])("the largest goals take no time: %s", { timeout: 1000 }, (_, g) => {
  expect(liveSteps(g)).toHaveLength(MAX_STEPS)
  // Everything is below this step or beside it, except the goal.
  const { n } = g.nodes["1"]
  expect(linkableSteps(g, "1")).toHaveLength(MAX_STEPS - 2 - n.length)
})
