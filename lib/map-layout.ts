import { connectedSteps, type Graph } from "@/lib/graph"

export const NODE_WIDTH = 168
export const NODE_HEIGHT = 86
const GAP_X = 22
const GAP_Y = 54
const PAD = 8

/** How far each step is below the goal, by the longest way. Settles a step only after everything it blocks. */
function rankSteps(g: Graph, ids: string[]) {
  const rank: Record<string, number> = {}
  const unsettled: Record<string, number> = {}
  for (const id of ids) {
    rank[id] = 0
    unsettled[id] ??= 0
    for (const c of g.nodes[id].n) unsettled[c] = (unsettled[c] ?? 0) + 1
  }
  const settled = [g.root]
  for (const id of settled)
    for (const c of g.nodes[id].n) {
      rank[c] = Math.max(rank[c], rank[id] + 1)
      if (!--unsettled[c]) settled.push(c)
    }
  return rank
}

/** Places every step below everything it blocks, with parents centred over their blockers. */
export function layoutMap(g: Graph) {
  const ids = connectedSteps(g)
  const rank = rankSteps(g, ids)
  const children: Record<string, string[]> = {}
  const column: Record<string, number> = {}
  let columns = 0

  // A shared blocker is placed under one parent only.
  const placed = new Set([g.root])
  for (const p of [...ids].sort((a, b) => rank[a] - rank[b])) {
    children[p] = g.nodes[p].n.filter((c) => {
      if (rank[c] !== rank[p] + 1 || placed.has(c)) return false
      placed.add(c)
      return true
    })
  }

  // Calls itself once for every level, which is at most MAX_STEPS.
  const setColumn = (id: string) => {
    const kids = children[id]
    kids.forEach(setColumn)
    column[id] = kids.length
      ? (column[kids[0]] + column[kids[kids.length - 1]]) / 2
      : columns++
  }
  setColumn(g.root)

  const left = (id: string) => column[id] * (NODE_WIDTH + GAP_X) + PAD
  const top = (id: string) => rank[id] * (NODE_HEIGHT + GAP_Y) + PAD

  return {
    width: columns * (NODE_WIDTH + GAP_X) - GAP_X + PAD * 2,
    height:
      (Math.max(...Object.values(rank)) + 1) * (NODE_HEIGHT + GAP_Y) -
      GAP_Y +
      PAD * 2,
    nodes: ids.map((id) => ({ id, left: left(id), top: top(id) })),
    edges: ids.flatMap((p) =>
      g.nodes[p].n.map((c) => {
        const x1 = left(p) + NODE_WIDTH / 2
        const y1 = top(p) + NODE_HEIGHT
        const x2 = left(c) + NODE_WIDTH / 2
        const y2 = top(c) - 5
        return {
          id: `${p}-${c}`,
          d: `M${x1} ${y1}C${x1} ${y1 + GAP_Y / 2} ${x2} ${y2 - GAP_Y / 2} ${x2} ${y2}`,
        }
      })
    ),
  }
}
