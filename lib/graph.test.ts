import { describe, expect, test } from "vitest"

import {
  linkableSteps,
  liveSteps,
  openBlockers,
  prune,
  readySteps,
  stepState,
  waitingSteps,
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

test("prune drops unconnected steps and links to missing ones", () => {
  const g = graph({
    goal: step(["a", "gone"]),
    a: step([], { d: true }),
    loose: step(["looser"]),
    looser: step(),
  })
  prune(g)
  expect(g.nodes).toEqual({ goal: step(["a"]), a: step([], { d: true }) })
})
