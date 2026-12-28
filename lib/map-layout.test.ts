import * as fc from "fast-check"
import { expect, test } from "vitest"

import { liveSteps, type Graph } from "./graph"
import { layoutMap, NODE_HEIGHT, NODE_WIDTH } from "./map-layout"
import { anyGraph, chain, dense, layers } from "./test-graphs"

const graph = (links: Record<string, string[]>): Graph => ({
  root: "goal",
  nodes: Object.fromEntries(
    Object.entries(links).map(([id, n]) => [
      id,
      { t: id, n, a: true, d: false },
    ])
  ),
})

const place = (links: Record<string, string[]>) => {
  const layout = layoutMap(graph(links))
  const at = Object.fromEntries(layout.nodes.map((node) => [node.id, node]))
  return { ...layout, at }
}

// "shared" blocks a step beside it and one a level higher.
const SHARED = {
  goal: ["a", "b", "shared"],
  a: ["c", "d"],
  b: ["shared"],
  c: [],
  d: ["shared"],
  shared: [],
}

test("a step is below everything it blocks", () => {
  const { at } = place(SHARED)
  for (const [id, blockers] of Object.entries(SHARED))
    for (const blocker of blockers)
      expect(at[blocker].top).toBeGreaterThanOrEqual(at[id].top + NODE_HEIGHT)
})

test("a step is centred over its blockers", () => {
  const { at } = place({ goal: ["a", "b", "c"], a: [], b: [], c: [] })
  expect(at.goal.left).toBe(at.b.left)
  expect(at.b.left - at.a.left).toBe(at.c.left - at.b.left)
})

test("steps do not overlap and fit in the map", () => {
  const { nodes, width, height } = place(SHARED)
  for (const a of nodes) {
    expect(a.left).toBeGreaterThanOrEqual(0)
    expect(a.left + NODE_WIDTH).toBeLessThanOrEqual(width)
    expect(a.top + NODE_HEIGHT).toBeLessThanOrEqual(height)
    for (const b of nodes)
      if (a.id < b.id)
        expect(
          Math.abs(a.left - b.left) >= NODE_WIDTH ||
            Math.abs(a.top - b.top) >= NODE_HEIGHT,
          `${a.id} and ${b.id}`
        ).toBe(true)
  }
})

test.each<[string, Record<string, string[]>]>([
  ["one step", { goal: [] }],
  ["shared steps", SHARED],
  // Each would leave an empty column if the shared step were placed twice, or under the goal.
  [
    "a step shared by neighbours",
    { goal: ["a", "b"], a: ["s", "x"], b: ["s"], s: [], x: [] },
  ],
  [
    "a step that also blocks the goal itself",
    { goal: ["s", "a"], a: ["s"], s: [] },
  ],
])("the map has the same margin on every side: %s", (_, links) => {
  const { nodes, width, height } = place(links)
  const lefts = nodes.map((node) => node.left)
  const tops = nodes.map((node) => node.top)
  const margin = Math.min(...lefts)
  expect(Math.min(...tops)).toBe(margin)
  expect(width - Math.max(...lefts) - NODE_WIDTH).toBe(margin)
  expect(height - Math.max(...tops) - NODE_HEIGHT).toBe(margin)
})

test("a step that also blocks the goal itself stays in line with the step between them", () => {
  const { at } = place({ goal: ["s", "a"], a: ["s"], s: [] })
  expect(at.s.left).toBe(at.a.left)
})

test("an arrow runs from the middle of a step to just above the middle of its blocker", () => {
  const { at, edges } = place(SHARED)
  for (const { id, d } of edges) {
    const [from, to] = id.split("-").map((step) => at[step])
    const points = d.match(/[\d.]+/g)!.map(Number)
    expect(points.slice(0, 2)).toEqual([
      from.left + NODE_WIDTH / 2,
      from.top + NODE_HEIGHT,
    ])
    const [x, y] = points.slice(-2)
    expect(x).toBe(to.left + NODE_WIDTH / 2)
    expect(y).toBeLessThan(to.top)
    expect(y).toBeGreaterThan(to.top - 10)
  }
})

test("every link has an arrow, also a second one to a shared step", () => {
  const { edges } = place(SHARED)
  expect(edges.map((edge) => edge.id).sort()).toEqual([
    "a-c",
    "a-d",
    "b-shared",
    "d-shared",
    "goal-a",
    "goal-b",
    "goal-shared",
  ])
})

test("a step is one level below the lowest step it blocks, and steps are listed from the goal down", () =>
  fc.assert(
    fc.property(anyGraph, (g) => {
      const open = structuredClone(g)
      for (const id in open.nodes) open.nodes[id].d = false
      const { nodes } = layoutMap(open)
      const top = new Map(nodes.map((node) => [node.id, node.top]))
      expect(nodes.map(({ id }) => id)).toEqual(liveSteps(open))
      const level = NODE_HEIGHT + 54
      for (const { id } of nodes) {
        const above = nodes.filter((x) => open.nodes[x.id].n.includes(id))
        const lowest = Math.max(
          ...above.map((x) => x.top),
          top.get("goal")! - level
        )
        expect(top.get(id)).toBe(lowest + level)
      }
    }),
    { seed: 1, numRuns: 300 }
  ))

test.each([
  ["a chain", chain()],
  ["layers that share their blockers", layers()],
  ["as many links as fit", dense()],
])("the largest goals are quickly laid out: %s", (_, g) => {
  // It runs for every letter that is typed. This counts the work, because a clock depends on the computer.
  let reads = 0
  for (const step of Object.values(g.nodes)) {
    const { n } = step
    Object.defineProperty(step, "n", { get: () => (reads++, n) })
  }
  const steps = Object.keys(g.nodes).length
  expect(layoutMap(g).nodes).toHaveLength(steps)
  expect(reads).toBeLessThan(100 * steps)
})
