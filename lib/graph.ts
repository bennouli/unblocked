// A goal is a graph of steps. Each step lists the steps that block it.
export type Step = {
  /** text */
  t: string
  /** ids of the steps in its way */
  n: string[]
  /** has "What's stopping you?" been answered */
  a: boolean
  /** done */
  d: boolean
  /** not before (ms) */
  w?: number
}

export type Graph = { root: string; nodes: Record<string, Step> }

export type Goal = Graph & {
  doing: string | null
  /** how often a started step got stuck, by reason */
  stuck: { blocker: number; start: number }
  /** last changed (ms) */
  at: number
}

export type StepState = "done" | "ask" | "blocked" | "later" | "ready"

export const newId = () => Math.random().toString(36).slice(2, 10)

export const openBlockers = (g: Graph, id: string) =>
  g.nodes[id].n.filter((x) => g.nodes[x] && !g.nodes[x].d)

export function stepState(g: Graph, id: string, now: number): StepState {
  const n = g.nodes[id]
  if (n.d) return "done"
  if (!n.a) return "ask"
  if (openBlockers(g, id).length) return "blocked"
  return n.w && n.w > now ? "later" : "ready"
}

/** Steps that still matter: reachable from the goal without passing a done step. */
export function liveSteps(g: Graph) {
  const seen = new Set<string>()
  const visit = (id: string) => {
    if (seen.has(id) || !g.nodes[id] || g.nodes[id].d) return
    seen.add(id)
    g.nodes[id].n.forEach(visit)
  }
  visit(g.root)
  return [...seen]
}

export const readySteps = (g: Graph, now: number) =>
  liveSteps(g).filter((x) => stepState(g, x, now) === "ready")

export const waitingSteps = (g: Graph, now: number) =>
  liveSteps(g)
    .filter((x) => stepState(g, x, now) === "later")
    .sort((a, b) => g.nodes[a].w! - g.nodes[b].w!)

const reaches = (g: Graph, from: string, to: string): boolean =>
  from === to || g.nodes[from].n.some((x) => g.nodes[x] && reaches(g, x, to))

/** Steps that can be added as a blocker of `id` without making a loop. */
export const linkableSteps = (g: Graph, id: string) =>
  Object.keys(g.nodes).filter(
    (x) => !g.nodes[x].d && !g.nodes[id].n.includes(x) && !reaches(g, x, id)
  )

/** Drops steps that are no longer connected to the goal. Mutates `g`. */
export function prune(g: Graph) {
  const seen = new Set<string>()
  const visit = (id: string) => {
    if (seen.has(id) || !g.nodes[id]) return
    seen.add(id)
    g.nodes[id].n = g.nodes[id].n.filter((x) => g.nodes[x])
    g.nodes[id].n.forEach(visit)
  }
  visit(g.root)
  for (const id in g.nodes) if (!seen.has(id)) delete g.nodes[id]
}

export const formatWhen = (ms: number) =>
  new Date(ms).toLocaleString(undefined, {
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  })
