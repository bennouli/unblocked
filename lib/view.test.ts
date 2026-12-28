import { describe, expect, test } from "vitest"

import type { Goal, Step } from "./graph"
import { askedStep, HOME, onlyStep, stayInPlace, type View } from "./view"

const NOW = 1000

/** The goal, in whose way are "a" and "b". The rest says what is different. */
const goal = (
  steps: Record<string, Partial<Step> | null> = {},
  doing: string | null = null
): Goal => {
  const nodes: Goal["nodes"] = {}
  for (const id of ["goal", "a", "b", "c"]) {
    const step = steps[id]
    if (step === null || (id === "c" && !step)) continue
    nodes[id] = { t: id, n: [], a: true, d: false, ...step }
  }
  nodes.goal.n = Object.keys(nodes).filter((id) => id !== "goal")
  return { root: "goal", nodes, doing, stuck: { blocker: 0, start: 0 }, at: 0 }
}

const asking = { a: false }
const view = (rest: Partial<View>): View => ({
  ...HOME,
  cur: "g",
  draft: "half a thou",
  ...rest,
})

/** What the user has on screen. */
const onScreen = (goal: Goal, view: View) => ({
  only: onlyStep(goal, view),
  asked: askedStep(goal, view.focus, NOW),
  rename: view.rename,
  later: view.later,
  shrink: view.shrink,
  draft: view.draft,
})

/** Changes the goal under the user, and expects them to see the same as before. */
function expectNoMove(before: Goal, after: Goal, at: View) {
  const next = stayInPlace(at, before, after, NOW)
  expect(onScreen(after, next)).toEqual(onScreen(before, at))
  return next
}

describe("a step that is asked about", () => {
  test("stays when another question comes before it", () => {
    const before = goal({ b: asking })
    expect(askedStep(before, null, NOW)).toBe("b")
    expectNoMove(before, goal({ a: asking, b: asking }), view({}))
  })

  test("stays when it was answered elsewhere, or was chosen", () => {
    expectNoMove(goal({ b: asking }), goal(), view({}))
    expectNoMove(goal(), goal({ b: asking }), view({ focus: "a" }))
  })

  test("stays when another step was started elsewhere, also through the edits that follow", () => {
    const after = goal({ b: asking }, "a")
    const next = expectNoMove(goal({ b: asking }), after, view({}))
    const later = goal({ b: asking, c: asking }, "a")
    expectNoMove(after, later, { ...next, draft: "" })
  })

  test("stays while its text is being changed", () => {
    const at = view({ focus: "a", rename: "a" })
    expectNoMove(goal(), goal({ a: { t: "New" } }), at)
  })

  test("is left with everything typed about it when it is gone", () => {
    const at = view({ focus: "a", rename: "a" })
    const after = goal({ a: null, b: asking })
    const next = stayInPlace(at, goal(), after, NOW)
    expect(onScreen(after, next)).toMatchObject({
      asked: "b",
      rename: null,
      draft: "",
    })
  })
})

describe("the only step on screen", () => {
  test("stays when another one was started elsewhere, or it was put back", () => {
    for (const elsewhere of ["b", null])
      expectNoMove(goal({}, "a"), goal({}, elsewhere), view({ shrink: true }))
  })

  test.each<[string, Partial<Step> | null]>([
    ["done", { d: true }],
    ["gone", null],
  ])("is left when it is %s", (_, a) => {
    const after = goal({ a }, "b")
    const next = stayInPlace(view({ shrink: true }), goal({}, "a"), after, NOW)
    expect(onScreen(after, next)).toMatchObject({
      only: "b",
      shrink: false,
      draft: "",
    })
  })
})

describe("a step that is given a time", () => {
  test("stays, and so does what is behind it", () => {
    const at = view({ later: "a", focus: "a" })
    expectNoMove(goal(), goal({ b: asking }, "b"), at)
    const next = expectNoMove(goal({}, "a"), goal(), view({ later: "a" }))
    expect(onlyStep(goal(), next)).toBe("a")
  })

  test.each<[string, Partial<Step> | null]>([
    ["done", { d: true }],
    ["gone", null],
  ])("is left when it is %s", (_, a) => {
    const after = goal({ a })
    const next = stayInPlace(view({ later: "a" }), goal({}, "a"), after, NOW)
    expect(next).toMatchObject({ later: null, draft: "" })
    expect(onlyStep(after, next)).toBeNull()
  })
})

test("a chosen step that is gone is not asked about", () => {
  expect(askedStep(goal({ a: null, b: asking }), "a", NOW)).toBe("b")
})

test("without a question, a goal can get one", () => {
  const after = goal({ a: asking })
  const next = stayInPlace(view({}), goal(), after, NOW)
  expect(onScreen(after, next)).toMatchObject({
    only: null,
    asked: "a",
    draft: "half a thou",
  })
})

test("a started step only counts as long as it matters", () => {
  expect(onlyStep(goal({}, "a"), HOME)).toBe("a")
  expect(onlyStep(goal({ a: { d: true } }, "a"), HOME)).toBeNull()
  expect(onlyStep(goal(), HOME)).toBeNull()
})
