// Two devices changed the same goal: docs/backend.md, "Two devices change the same goal". merge.vectors.json has the
// cases as data, for other clients. Same input, same output: no clock, no randomness, and the order in which a goal
// lists its steps makes no difference.

import type { Goal, Step } from "../lib/graph"
import { goalProblem, reach, sameGoal, sameProject, sameTasks } from "./goal"
import { MAX_STUCK } from "./limits"

export type Merged =
  /** null: the goal is deleted */
  | { ok: true; goal: Goal | null }
  /** `other-root`: two different goals under one id. `merge-too-large`: together they are over a limit. */
  | { ok: false; reason: "other-root" | "merge-too-large" }

/** The steps of one version of a goal that are connected to it, nearest first. Others count as deleted. */
type Steps = Map<string, Step>

function connectedSteps(goal: Goal | null): Steps {
  if (!goal) return new Map()
  const ids = reach(goal.root, (id) => goal.nodes[id].n)
  return new Map([...ids].map((id) => [id, goal.nodes[id]]))
}

const linked = (steps: Steps, from: string, to: string) =>
  steps.get(from)?.n.includes(to) ?? false

/** One value that both sides may have changed. The later request, `sent`, wins. */
const pick = <T>(base: T, stored: T, sent: T) => (sent === base ? stored : sent)

const addUp = (base = 0, stored: number, sent: number) =>
  Math.min(Math.max(stored + sent - base, 0), MAX_STUCK)

/**
 * The steps that one side added, changed, newly linked to or started. They stay, whatever the other side did.
 * A link that went away together with its step is not a change to the step that had it.
 */
function touchedSteps(base: Steps, side: Steps) {
  const touched = new Set<string>()
  for (const [id, step] of side) {
    const was = base.get(id)
    const added = step.n.filter((x) => !linked(base, id, x))
    const removed = was?.n.some((x) => side.has(x) && !step.n.includes(x))
    if (
      !was ||
      step.t !== was.t ||
      step.a !== was.a ||
      step.d !== was.d ||
      step.w !== was.w ||
      step.u !== was.u ||
      step.x !== was.x ||
      !sameTasks(step.k, was.k) ||
      added.length ||
      removed
    )
      touched.add(id)
    added.forEach((x) => touched.add(x))
  }
  return touched
}

/** Links that can be looked up from both ends. */
class Links {
  readonly blockers = new Map<string, string[]>()
  readonly blocked = new Map<string, string[]>()

  add(from: string, to: string) {
    for (const [map, key, value] of [
      [this.blockers, from, to],
      [this.blocked, to, from],
    ] as const) {
      const list = map.get(key)
      if (list) list.push(value)
      else map.set(key, [value])
    }
  }

  /** `id` and everything in its way, directly or not. */
  below = (id: string) => reach(id, (x) => this.blockers.get(x) ?? [])
  /** `id` and everything it is in the way of, directly or not. */
  above = (id: string) => reach(id, (x) => this.blocked.get(x) ?? [])
}

const linksOf = (steps: Steps) => {
  const links = new Links()
  for (const [id, { n }] of steps) n.forEach((x) => links.add(id, x))
  return links
}

/** The shortest way down to `to` from a step that `isStart`, over steps that `isOpen`. */
function wayTo(
  links: Links,
  to: string,
  isStart: (id: string) => boolean,
  isOpen: (id: string) => boolean
): string[] | undefined {
  const ways = new Map([[to, [to]]])
  for (const [id, way] of ways)
    for (const x of links.blocked.get(id) ?? []) {
      if (isStart(x)) return [x, ...way]
      if (isOpen(x) && !ways.has(x)) ways.set(x, [x, ...way])
    }
}

/**
 * Merges what two devices made of the same goal. `base` is the goal as the sending device had it before its change,
 * `stored` the one the server has now and `sent` the one that device made of `base`. null: there is no such goal, or
 * it is deleted. All three have to pass the server's checks; then the result does too.
 */
export function merge(
  base: Goal | null,
  stored: Goal | null,
  sent: Goal | null
): Merged {
  if (sameGoal(sent, stored) || sameGoal(sent, base))
    return { ok: true, goal: stored }
  if (sameGoal(stored, base)) return { ok: true, goal: sent }
  // Deleted on one side, changed on the other.
  if (!stored || !sent) return { ok: true, goal: stored ?? sent }
  if (stored.root !== sent.root) return { ok: false, reason: "other-root" }

  const goal = mergeGoals(base, stored, sent)
  return goalProblem(goal)
    ? { ok: false, reason: "merge-too-large" }
    : { ok: true, goal }
}

function mergeGoals(base: Goal | null, stored: Goal, sent: Goal): Goal {
  const root = stored.root
  const was = connectedSteps(base)
  const ours = connectedSteps(stored)
  const theirs = connectedSteps(sent)

  // ---- which steps stay

  const touched = new Set([
    ...touchedSteps(was, ours),
    ...touchedSteps(was, theirs),
  ])
  for (const [side, { doing }] of [
    [ours, stored],
    [theirs, sent],
  ] as const)
    if (doing !== null && doing !== base?.doing && side.has(doing))
      touched.add(doing)

  const stays = new Set(touched)
  for (const id of ours.keys()) if (theirs.has(id)) stays.add(id)

  // A step that one side deleted needs a step above it. If those are all deleted, the nearest ones come back.
  const oursLinks = linksOf(ours)
  const theirsLinks = linksOf(theirs)
  for (const [side, links, other] of [
    [ours, oursLinks, theirs],
    [theirs, theirsLinks, ours],
  ] as const)
    for (const id of side.keys())
      if (stays.has(id) && !other.has(id))
        wayTo(
          links,
          id,
          (x) => stays.has(x),
          () => true
        )!.forEach((x) => stays.add(x))

  // ---- which links stay

  /** Only a side that has both steps has a say about a link: otherwise it went with the step. */
  function linkStays(from: string, to: string) {
    const [a, b] = [ours, theirs].map((side) =>
      side.has(from) && side.has(to) ? linked(side, from, to) : undefined
    )
    if (a === undefined || b === undefined) return a ?? b
    // When they differ, one side changed it.
    return a === b ? a : !linked(was, from, to)
  }

  // Links of steps that go do no harm: nothing leads there.
  const links = new Links()
  for (const [id, { n }] of ours)
    for (const x of n) if (stays.has(x) && linkStays(id, x)) links.add(id, x)
  // The stored links make no loop among themselves, so one that would close a loop is always a sent one.
  for (const [id, { n }] of theirs) {
    const added = n.filter(
      (x) => stays.has(x) && !linked(ours, id, x) && linkStays(id, x)
    )
    if (!added.length) continue
    const above = links.above(id)
    for (const x of added) if (!above.has(x)) links.add(id, x)
  }

  // Each side may have taken away the link that the other one relied on. A step that stays gets its way back: the one it
  // had, or a link from the goal itself where that would close a loop. Nothing links to the goal, so that never does.
  let connected = links.below(root)
  for (const id of new Set([...ours.keys(), ...theirs.keys()])) {
    if (!stays.has(id) || connected.has(id)) continue
    const isStart = (x: string) => connected.has(x)
    const isOpen = (x: string) => stays.has(x)
    const way = wayTo(oursLinks, id, isStart, isOpen) ??
      wayTo(theirsLinks, id, isStart, isOpen) ?? [root, id]
    way.slice(1).forEach((x, i) => {
      links.add(links.below(x).has(way[i]) ? root : way[i], x)
    })
    connected = links.below(root)
  }

  // ---- what is in them

  const nodes: Goal["nodes"] = {}
  for (const id of connected)
    nodes[id] = mergeStep(
      was.get(id),
      ours.get(id),
      theirs.get(id),
      links.blockers.get(id) ?? []
    )

  const canDo = (id: string | null) => id !== null && nodes[id]?.d === false
  const doing = [
    pick(base?.doing ?? null, stored.doing, sent.doing),
    stored.doing,
  ].find(canDo)

  // A project is one value, name and icon together.
  const project = sameProject(sent.project, base?.project)
    ? stored.project
    : sent.project

  return {
    root,
    nodes,
    doing: doing ?? null,
    stuck: {
      blocker: addUp(
        base?.stuck.blocker,
        stored.stuck.blocker,
        sent.stuck.blocker
      ),
      start: addUp(base?.stuck.start, stored.stuck.start, sent.stuck.start),
    },
    at: Math.max(stored.at, sent.at),
    ...(project && { project }),
  }
}

/** The fields of a step that at least one side has, with the links that are left. `links` may repeat one. */
function mergeStep(
  was: Step | undefined,
  ours: Step | undefined,
  theirs: Step | undefined,
  links: string[]
): Step {
  const a = (ours ?? theirs)!
  const b = (theirs ?? ours)!
  const w = pick(was?.w, a.w, b.w)
  const u = pick(was?.u, a.u, b.u)
  const x = pick(was?.x, a.x, b.x)
  // The tasks are one value: the sent ones win if they differ in anything from the ones before.
  const k = sameTasks(b.k, was?.k) ? a.k : b.k
  // The order of the side that did more to its links than take some away. Both did: stored first, as in `links`.
  const tookAway = ({ n }: Step) =>
    was?.n.filter((x) => n.includes(x)).join() === n.join()
  const order = !tookAway(a) ? [] : tookAway(b) ? was!.n : b.n
  return {
    t: pick(was?.t, a.t, b.t)!,
    n: [...new Set([...order.filter((x) => links.includes(x)), ...links])],
    a: pick(was?.a, a.a, b.a)!,
    d: pick(was?.d, a.d, b.d)!,
    ...(w !== undefined && { w }),
    ...(u && { u }),
    ...(x && { x }),
    ...(k?.length && { k }),
  }
}
