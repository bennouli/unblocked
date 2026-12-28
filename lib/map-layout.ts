import type { Graph } from "@/lib/graph"

export const NODE_WIDTH = 168
export const NODE_HEIGHT = 86
const GAP_X = 22
const GAP_Y = 54
const PAD = 8

/** Places every step below everything it blocks, with parents centred over their blockers. */
export function layoutMap(g: Graph) {
  const rank: Record<string, number> = {}
  const children: Record<string, string[]> = {}
  const column: Record<string, number> = {}
  let columns = 0

  const setRank = (id: string, r: number) => {
    if (rank[id] >= r) return
    rank[id] = r
    g.nodes[id].n.forEach((c) => setRank(c, r + 1))
  }
  setRank(g.root, 0)
  const ids = Object.keys(rank)

  // A shared blocker is placed under one parent only.
  const placed = new Set([g.root])
  for (const p of [...ids].sort((a, b) => rank[a] - rank[b])) {
    children[p] = g.nodes[p].n.filter((c) => {
      if (rank[c] !== rank[p] + 1 || placed.has(c)) return false
      placed.add(c)
      return true
    })
  }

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
