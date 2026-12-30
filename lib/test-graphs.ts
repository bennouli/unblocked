// Goals for the tests of what walks through one. Not part of the app.
import * as fc from "fast-check"

import { goalProblem } from "@/shared/goal"
import { MAX_LINKS, MAX_STEPS } from "@/shared/limits"

import type { Goal } from "./graph"

/** A goal of these links, where step `i` may only link to later ones. */
function goalOf(links: number[][]): Goal {
  const name = (i: number) => (i ? i.toString(36) : "goal")
  return {
    root: "goal",
    nodes: Object.fromEntries(
      links.map((n, i) => [
        name(i),
        { t: "", n: n.map(name), a: true, d: false },
      ])
    ),
    doing: null,
    stuck: { blocker: 0, start: 0 },
    at: 0,
  }
}

const largest = (linksOf: (i: number) => number[]) => {
  const goal = goalOf(
    Array.from({ length: MAX_STEPS }, (_, i) =>
      linksOf(i).filter((x) => x < MAX_STEPS)
    )
  )
  // Only what the server takes can get into the app.
  const problem = goalProblem(goal)
  if (problem) throw new Error(problem)
  return goal
}

/** Every step has one step in its way. */
export const chain = () => largest((i) => [i + 1])

/** Two steps in a layer, both blocked by both of the next. */
export const layers = () =>
  largest((i) => {
    const next = i + 1 + (i % 2)
    return i ? [next, next + 1] : [1, 2]
  })

/** The steps after each one are in its way, farthest first, for as many as the size of a goal allows. */
export const dense = () =>
  largest((i) =>
    Array.from({ length: i < 100 ? MAX_LINKS : 25 }, (_, k) => i + 1 + k)
      .filter((x) => x < MAX_STEPS)
      .reverse()
  )

/** Up to 9 steps with any links between them that make no loop, all connected to the goal, some done. */
export const anyGraph: fc.Arbitrary<Goal> = fc
  .array(
    fc.record({
      above: fc.nat(),
      more: fc.array(fc.nat(8), { maxLength: 4 }),
      done: fc.nat(4),
    }),
    { maxLength: 8 }
  )
  .map((steps) => {
    const links: number[][] = [[], ...steps.map(() => [])]
    steps.forEach(({ above, more }, i) => {
      for (const x of [above % (i + 1), ...more])
        if (x <= i && !links[x].includes(i + 1)) links[x].unshift(i + 1)
    })
    const goal = goalOf(links)
    const [, ...below] = Object.values(goal.nodes)
    below.forEach((step, i) => (step.d = steps[i].done === 0))
    return goal
  })
