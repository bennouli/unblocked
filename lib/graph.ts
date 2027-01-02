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
  /**
   * unattainable: nothing one can simply do, such as a fear. Set by the iOS app, where such a step never blocks the one
   * above it; here it is still a step like any other. Never `false`: without it, the step has no `u`.
   */
  u?: true
  /**
   * description: what the step means, in more words than its text. Left out when there is none, never "". Set by the
   * iOS app; the web app keeps it but doesn't show it yet.
   */
  x?: string
  /**
   * tasks: a checklist inside the step, in order. They never block anything and never change the step's state. Left
   * out when there are none, never []. Set by the iOS app; the web app keeps them but doesn't show them yet.
   */
  k?: Task[]
}

/** One item of a step's checklist. */
export type Task = {
  /** id, unique within the step */
  i: string
  /** text */
  t: string
  /** done */
  d: boolean
}

export type Graph = { root: string; nodes: Record<string, Step> }

/**
 * What a goal belongs to. A project is known by its name alone, and there is one while a goal names it. `icon` names
 * a symbol; a client shows its default one, `folder`, for a name it doesn't know.
 */
export type Project = { name: string; icon: string }

export type Goal = Graph & {
  doing: string | null
  /** how often a started step got stuck, by reason */
  stuck: { blocker: number; start: number }
  /** last changed (ms) */
  at: number
  /** Left out when the goal belongs to no project, never null. The web app keeps it but doesn't show it yet. */
  project?: Project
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

/**
 * The steps connected to the goal, each before what is in its way. Doesn't pass one that isn't `wanted`. This and the
 * other walks visit a step once, however many ways lead to it: steps that share blockers can have more ways than
 * anyone has time for.
 */
export function connectedSteps(
  g: Graph,
  wanted: (step: Step) => boolean = () => true
) {
  const seen = new Set<string>()
  const next = [g.root]
  while (next.length) {
    const id = next.pop()!
    const step = g.nodes[id]
    if (seen.has(id) || !step || !wanted(step)) continue
    seen.add(id)
    for (let i = step.n.length - 1; i >= 0; i--) next.push(step.n[i])
  }
  return [...seen]
}

/** Steps that still matter: reachable from the goal without passing a done step. */
export const liveSteps = (g: Graph) => connectedSteps(g, (step) => !step.d)

export const readySteps = (g: Graph, now: number) =>
  liveSteps(g).filter((x) => stepState(g, x, now) === "ready")

export const waitingSteps = (g: Graph, now: number) =>
  liveSteps(g)
    .filter((x) => stepState(g, x, now) === "later")
    .sort((a, b) => g.nodes[a].w! - g.nodes[b].w!)

/** The ids of the goals, last changed first. */
export const goalsInOrder = (goals: Record<string, Goal>) =>
  Object.keys(goals).sort((a, b) => goals[b].at - goals[a].at)

/** The ready steps of all goals: the started ones, then the others, both in the order of the goals. */
export function readyInAll(goals: Record<string, Goal>, now: number) {
  const ready = goalsInOrder(goals).flatMap((goal) =>
    readySteps(goals[goal], now).map((step) => ({
      goal,
      step,
      isStarted: goals[goal].doing === step,
    }))
  )
  return [
    ...ready.filter((x) => x.isStarted),
    ...ready.filter((x) => !x.isStarted),
  ]
}

/**
 * When the time of a step came last, up to `now`. The same steps are ready then as now, so what a screen shows of them
 * can stay until this or a goal changes.
 */
export function lastTimeCome(goals: Record<string, Goal>, now: number) {
  let last = 0
  for (const id in goals)
    for (const x in goals[id].nodes) {
      const { w } = goals[id].nodes[x]
      if (w && w <= now && w > last) last = w
    }
  return last
}

/** The step and everything it is in the way of, directly or not. */
function stepsAbove(g: Graph, id: string) {
  const blocked = new Map<string, string[]>()
  for (const x in g.nodes)
    for (const blocker of g.nodes[x].n) {
      const list = blocked.get(blocker)
      if (list) list.push(x)
      else blocked.set(blocker, [x])
    }
  const above = new Set([id])
  // A set also visits what is added to it on the way.
  for (const x of above) blocked.get(x)?.forEach((y) => above.add(y))
  return above
}

/** Steps that can be added as a blocker of `id` without making a loop. */
export function linkableSteps(g: Graph, id: string) {
  const above = stepsAbove(g, id)
  return Object.keys(g.nodes).filter(
    (x) => !g.nodes[x].d && !g.nodes[id].n.includes(x) && !above.has(x)
  )
}

export const formatWhen = (ms: number) =>
  new Date(ms).toLocaleString(undefined, {
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  })
