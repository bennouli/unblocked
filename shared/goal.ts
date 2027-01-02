// Rules about a goal that a schema can't express, and the clean-up that makes a saved goal follow them.
// No zod here, so that the web app can use this without loading it. Nothing here is recursive: a goal from
// outside must not be able to overflow the stack.

import type { Goal, Project, Step, Task } from "../lib/graph"
import {
  MAX_DESCRIPTION_LENGTH,
  MAX_GOAL_BYTES,
  MAX_ID_LENGTH,
  MAX_LINKS,
  MAX_PROJECT_NAME_LENGTH,
  MAX_STEPS,
  MAX_TASKS,
  MAX_TEXT_LENGTH,
  MAX_TIME,
} from "./limits"

/**
 * The format of every id: `newId()` and lower-case UUIDs meet it. No name that every JavaScript object has, such
 * as `__proto__` or `toString`, does; `constructor` is the only one that needs naming.
 */
export const ID_PATTERN = new RegExp(
  `^(?!constructor$)[0-9a-z-]{1,${MAX_ID_LENGTH}}$`
)

/** Half of a character that takes two UTF-16 units. UTF-8 has no form for it, and Swift refuses to read one. */
const HALF_CHARACTER = /[\uD800-\uDFFF]/gu

export const isWellFormed = (text: string) => text.search(HALF_CHARACTER) === -1

/** A name of a project needs something in it other than white space. Clients trim it. */
export const NOT_BLANK = /\S/

/** Every id that can be reached from `from`, itself included, nearest first. */
export function reach(
  from: string,
  next: (id: string) => Iterable<string>
): Set<string> {
  const seen = new Set([from])
  // A set also visits what is added to it on the way.
  for (const id of seen) for (const x of next(id)) seen.add(x)
  return seen
}

/** The size of a goal as the server stores it: the UTF-8 bytes of its JSON. */
export function goalBytes(goal: Goal) {
  let bytes = 0
  // By code point. JSON.stringify leaves no half characters.
  for (const char of JSON.stringify(goal)) {
    const code = char.codePointAt(0)!
    bytes += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4
  }
  return bytes
}

/** Whether following the links ever leads back to the same step. Expects links to existing steps only. */
function hasLoop({ nodes }: Goal) {
  // Takes away steps that nothing (left) links to. The steps of a loop always have a link to them.
  const links = new Map(Object.keys(nodes).map((id) => [id, 0]))
  for (const id in nodes)
    for (const x of nodes[id].n) links.set(x, links.get(x)! + 1)
  const free = [...links.keys()].filter((id) => !links.get(id))
  for (const id of free)
    for (const x of nodes[id].n) {
      links.set(x, links.get(x)! - 1)
      if (!links.get(x)) free.push(x)
    }
  return free.length < links.size
}

/**
 * What is wrong with a goal of the right shape: it contradicts itself (`invalid`), or it is over a limit
 * (`too-large`). Steps that nothing links to are allowed; the app drops them with its next change.
 */
export function goalProblem(goal: Goal): "invalid" | "too-large" | null {
  const { root, nodes, doing } = goal
  const exists = (id: string) => Object.hasOwn(nodes, id)
  const steps = Object.values(nodes)
  if (
    !exists(root) ||
    (doing !== null && !exists(doing)) ||
    steps.some(({ n }) => new Set(n).size < n.length || !n.every(exists)) ||
    steps.some(({ k = [] }) => new Set(k.map(({ i }) => i)).size < k.length) ||
    hasLoop(goal)
  )
    return "invalid"
  if (
    steps.length > MAX_STEPS ||
    steps.some(
      ({ t, n, x = "", k = [] }) =>
        n.length > MAX_LINKS ||
        [...t].length > MAX_TEXT_LENGTH ||
        [...x].length > MAX_DESCRIPTION_LENGTH ||
        k.length > MAX_TASKS ||
        k.some(({ t }) => [...t].length > MAX_TEXT_LENGTH)
    ) ||
    [...(goal.project?.name ?? "")].length > MAX_PROJECT_NAME_LENGTH ||
    goalBytes(goal) > MAX_GOAL_BYTES
  )
    return "too-large"
  return null
}

const sameList = (a: string[], b: string[]) =>
  a.length === b.length && a.every((x, i) => x === b[i])

/** Whether two steps have the same tasks, in the same order, or both none. */
export const sameTasks = (a: Task[] = [], b: Task[] = []) =>
  a.length === b.length &&
  a.every((x, i) => x.i === b[i].i && x.t === b[i].t && x.d === b[i].d)

const sameStep = (a: Step, b: Step | undefined) =>
  b !== undefined &&
  a.t === b.t &&
  a.a === b.a &&
  a.d === b.d &&
  a.w === b.w &&
  a.u === b.u &&
  a.x === b.x &&
  sameList(a.n, b.n) &&
  sameTasks(a.k, b.k)

/** Whether two goals belong to the same project, or both to none. */
export const sameProject = (a: Project | undefined, b: Project | undefined) =>
  a?.name === b?.name && a?.icon === b?.icon

/** Whether two goals have the same content. The order of the steps means nothing: other languages don't keep it. */
export function sameGoal(a: Goal | null, b: Goal | null) {
  if (!a || !b) return a === b
  const ids = Object.keys(a.nodes)
  return (
    a.root === b.root &&
    a.doing === b.doing &&
    a.at === b.at &&
    a.stuck.blocker === b.stuck.blocker &&
    a.stuck.start === b.stuck.start &&
    sameProject(a.project, b.project) &&
    ids.length === Object.keys(b.nodes).length &&
    ids.every((id) => sameStep(a.nodes[id], b.nodes[id]))
  )
}

const isTime = (ms: number | undefined): ms is number =>
  Number.isInteger(ms) && ms! >= 0 && ms! <= MAX_TIME

const tidyText = (t: string, max = MAX_TEXT_LENGTH) =>
  [...t.replace(HALF_CHARACTER, "\uFFFD")].slice(0, max).join("")

/** The project as the server takes it, or none if its name is blank or its icon no name. */
function tidyProject(project: Project | undefined): Project | undefined {
  if (!project) return
  const name = tidyText(project.name, MAX_PROJECT_NAME_LENGTH)
  const { icon } = project
  if (NOT_BLANK.test(name) && ID_PATTERN.test(icon)) return { name, icon }
}

/** The tasks as the server takes them, without ones whose id is none or repeats an earlier one. */
function tidyTasks(tasks: Task[] = []): Task[] {
  const ids = new Set<string>()
  const kept: Task[] = []
  for (const { i, t, d } of tasks)
    if (ID_PATTERN.test(i) && !ids.has(i)) {
      ids.add(i)
      kept.push({ i, t: tidyText(t), d })
    }
  return kept
}

/**
 * The links of the steps that are connected to the goal, without repeated ones, ones to missing steps and ones
 * that lead back to a step they come from.
 */
function tidyLinks({ root, nodes }: Goal) {
  const links = new Map<string, string[]>([[root, []]])
  // The steps from the goal to where the walk is, each with the links still to follow.
  const path = [{ id: root, rest: [...nodes[root].n] }]
  const onPath = new Set([root])
  while (path.length) {
    const { id, rest } = path.at(-1)!
    const x = rest.shift()
    if (x === undefined) {
      path.pop()
      onPath.delete(id)
    } else if (Object.hasOwn(nodes, x) && !onPath.has(x)) {
      const kept = links.get(id)!
      if (!kept.includes(x)) kept.push(x)
      if (links.has(x)) continue
      links.set(x, [])
      path.push({ id: x, rest: [...nodes[x].n] })
      onPath.add(x)
    }
  }
  return links
}

/**
 * Makes a goal that the app saved one that the server accepts, unless it is over a limit on size. Run it before
 * sending a goal; it changes nothing about a goal that is fine. It repairs what the app doesn't look at: a `doing`
 * or a link whose step is gone, steps that nothing links to, half characters, times that are none, a project without a
 * name or with an icon that is none, an empty description or list of tasks, tasks whose id is none or repeats one.
 */
export function tidyGoal(goal: Goal): Goal {
  const links = tidyLinks(goal)
  const nodes: Goal["nodes"] = {}
  for (const [id, step] of Object.entries(goal.nodes)) {
    const n = links.get(id)
    if (!n) continue
    const { t, a, d, w, u } = step
    const x = tidyText(step.x ?? "", MAX_DESCRIPTION_LENGTH)
    const k = tidyTasks(step.k)
    nodes[id] = {
      t: tidyText(t),
      n,
      a,
      d,
      ...(isTime(w) && { w }),
      ...(u && { u }),
      ...(x && { x }),
      ...(k.length && { k }),
    }
  }
  const { root, doing, stuck, at } = goal
  const project = tidyProject(goal.project)
  return {
    root,
    nodes,
    doing: doing !== null && links.has(doing) ? doing : null,
    stuck: { blocker: stuck.blocker, start: stuck.start },
    at: isTime(at) ? at : 0,
    ...(project && { project }),
  }
}
