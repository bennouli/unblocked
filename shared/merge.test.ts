import * as fc from "fast-check"
import { describe, expect, test } from "vitest"

import type { Goal, Step } from "../lib/graph"
import { goalProblem, reach, sameGoal, tidyGoal } from "./goal"
import { MAX_STEPS, MAX_STUCK } from "./limits"
import { merge } from "./merge"
import vectors from "./merge.vectors.json"

type Vector = {
  name: string
  base: Goal | null
  stored: Goal | null
  sent: Goal | null
  /** the result; without it `refused` says why there is none */
  goal?: Goal | null
  refused?: string
}

// The order of links counts, the order of steps does not: toEqual sees it the same way.
describe("merge.vectors.json", () => {
  test.each(vectors as unknown as Vector[])(
    "$name",
    ({ base, stored, sent, goal, refused }) => {
      for (const x of [base, stored, sent])
        if (x) expect(goalProblem(x)).toBeNull()
      expect(merge(base, stored, sent)).toEqual(
        refused ? { ok: false, reason: refused } : { ok: true, goal }
      )
    }
  )
})

const step = (n: string[] = [], rest: Partial<Step> = {}): Step => ({
  t: "",
  n,
  a: true,
  d: false,
  ...rest,
})

const goal = (nodes: Goal["nodes"], rest: Partial<Goal> = {}): Goal => ({
  root: "goal",
  nodes,
  doing: null,
  stuck: { blocker: 0, start: 0 },
  at: 0,
  ...rest,
})

/** A goal with this many steps right below it. */
const wide = (prefix: string, count: number) => {
  const groups = Array.from({ length: 10 }, (_, i) => `${prefix}-${i}`)
  const nodes: Goal["nodes"] = { goal: step(groups) }
  for (const x of groups) nodes[x] = step()
  for (let i = 0; i < count - 11; i++) {
    nodes[`${prefix}${i}`] = step()
    nodes[groups[i % 10]].n.push(`${prefix}${i}`)
  }
  return goal(nodes)
}

test("says so when the goals are over a limit together", () => {
  const base = goal({ goal: step() })
  const half = MAX_STEPS / 2
  // The goal itself counts once.
  expect(merge(base, wide("a", half), wide("b", half + 1)).ok).toBe(true)
  expect(merge(base, wide("a", half + 1), wide("b", half + 1))).toEqual({
    ok: false,
    reason: "merge-too-large",
  })
})

test("a counter stops at its highest value", () => {
  const stuck = (n: number, at: number) =>
    goal({ goal: step() }, { at, stuck: { blocker: n, start: n } })
  expect(
    merge(null, stuck(MAX_STUCK, 1), stuck(MAX_STUCK - 1, 2))
  ).toMatchObject({ goal: { stuck: { blocker: MAX_STUCK, start: MAX_STUCK } } })
})

test("steps that nothing links to count as deleted", () => {
  const base = goal({ goal: step(["a"]), a: step() })
  const stored = goal({ goal: step([], { t: "stored" }), a: step() })
  const sent = goal(
    { goal: step(["a"]), a: step(), loose: step() },
    { doing: "loose" }
  )
  expect(merge(base, stored, sent)).toEqual({
    ok: true,
    goal: goal({ goal: step([], { t: "stored" }) }),
  })
})

// ---- properties over many generated goals

/** One thing somebody does to a goal. Which steps it is about depends on what is there. */
type Edit = { what: string; x: number; y: number; value: number }

const WHAT = [
  "add",
  "insert",
  "link",
  "link",
  "link",
  "move",
  "move",
  "unlink",
  "unlink",
  "delete",
  "rename",
  "answer",
  "done",
  "time",
  "unattainable",
  "start",
  "stuck",
  "undo stuck",
  "project",
  "describe",
  "task",
]

const edits = (maxLength: number) =>
  fc.array(
    fc.record({
      what: fc.constantFrom(...WHAT),
      x: fc.nat(20),
      y: fc.nat(20),
      value: fc.nat(3),
    }),
    { maxLength }
  )

/** Does what the app's actions do. `who` keeps the ids and texts of two devices apart. */
function apply(before: Goal, list: Edit[], who: string): Goal {
  let g = structuredClone(before)
  list.forEach(({ what, x, y, value }, i) => {
    const ids = Object.keys(g.nodes).sort()
    const id = ids[x % ids.length]
    const other = ids[y % ids.length]
    const at = g.nodes[id]
    const below = (from: string) => reach(from, (s) => g.nodes[s].n)
    const canLink = !below(other).has(id) && !at.n.includes(other)
    const blocker = at.n[y % at.n.length]
    const added = `${who}${Object.keys(before.nodes).length}-${i}`
    if (what === "add") {
      g.nodes[added] = step([], { a: value > 1 })
      at.n.push(added)
    } else if (what === "insert" && blocker) {
      g.nodes[added] = step([blocker])
      at.n = at.n.map((s) => (s === blocker ? added : s))
    } else if (what === "link" && canLink) at.n.push(other)
    else if (what === "move" && canLink) {
      for (const s of ids)
        g.nodes[s].n = g.nodes[s].n.filter((s) => s !== other)
      at.n.push(other)
    } else if (what === "unlink") at.n = at.n.filter((s) => s !== blocker)
    else if (what === "delete" && id !== g.root) delete g.nodes[id]
    else if (what === "rename") at.t = `${who}${value}`
    else if (what === "answer") at.a = !at.a
    else if (what === "done") {
      at.d = !at.d
      g.doing = null
    } else if (what === "time") {
      if (value) at.w = value
      else delete at.w
    } else if (what === "unattainable") {
      if (at.u) delete at.u
      else at.u = true
    } else if (what === "start") g.doing = at.d ? null : id
    else if (what === "stuck") g.stuck[value > 1 ? "start" : "blocker"]++
    else if (what === "undo stuck")
      g.stuck.start = Math.max(0, g.stuck.start - 1)
    else if (what === "project")
      // Some the same on both devices, one that differs in the icon alone.
      g.project = [undefined, ...PROJECTS][value]
    else if (what === "describe")
      // Sometimes the same on both devices.
      at.x = [undefined, "x", "y", `${who}${i}`][value]
    else if (what === "task") {
      const k = at.k ?? []
      const first = k[y % (k.length || 1)]
      if (value === 0 || !first) k.push({ i: added, t: "", d: false })
      else if (value === 1) first.d = !first.d
      else if (value === 2) first.t = `${who}${i}`
      else k.splice(k.indexOf(first), 1)
      at.k = k
    }
    g.at += value
    g = tidyGoal(g)
  })
  return g
}

const start = goal({ goal: step() })

/** Lists of tasks that differ in one thing at a time. */
const TASKS = [
  [{ i: "t1", t: "", d: false }],
  [{ i: "t1", t: "", d: true }],
  [{ i: "t1", t: "x", d: false }],
  [
    { i: "t1", t: "", d: false },
    { i: "t2", t: "", d: false },
  ],
  [
    { i: "t2", t: "", d: false },
    { i: "t1", t: "", d: false },
  ],
]

const PROJECTS = [
  { name: "Home", icon: "home" },
  { name: "Home", icon: "heart" },
  { name: "Work", icon: "work" },
]

/**
 * Any goal with some of the steps a to f. Two of these agree and disagree about far more than two devices would, which
 * is what it takes to have loops and steps that lose every link.
 */
const anyGoal: fc.Arbitrary<Goal> = fc
  .record({
    // A step only links to steps after it, so there are no loops.
    order: fc.shuffledSubarray([..."abcdef"], { minLength: 2 }),
    links: fc.array(fc.nat(3), { minLength: 21, maxLength: 21 }),
    fields: fc.array(
      fc.record({
        t: fc.constantFrom("", "", "", "x", "y"),
        d: fc.boolean(),
        w: fc.constantFrom(undefined, undefined, 1, 2),
        u: fc.constantFrom(undefined, true as const),
        x: fc.constantFrom(undefined, undefined, "x", "y"),
        k: fc.constantFrom(undefined, undefined, ...TASKS),
      }),
      { minLength: 7, maxLength: 7 }
    ),
    doing: fc.nat(6),
    stuck: fc.record({ blocker: fc.nat(3), start: fc.nat(3) }),
    at: fc.nat(9),
    project: fc.constantFrom(undefined, ...PROJECTS),
  })
  .map(({ order, links, fields, doing, stuck, at, project }) => {
    const ids = ["goal", ...order]
    const nodes: Goal["nodes"] = {}
    let i = 0
    ids.forEach((id, x) => {
      const { t, d, w, u, x: about, k } = fields[x]
      const n = ids.slice(x + 1).filter(() => links[i++] === 0)
      nodes[id] = step(n, {
        t,
        d,
        ...(w && { w }),
        ...(u && { u }),
        ...(about && { x: about }),
        ...(k && { k: structuredClone(k) }),
      })
    })
    // Rather more connected steps than chance gives.
    ids.slice(1).forEach((id, x) => {
      if (!ids.some((from) => nodes[from].n.includes(id)))
        nodes[ids[links[x] % (x + 1)]].n.push(id)
    })
    const started = ids[doing]
    return goal(nodes, {
      doing: started && !nodes[started].d ? started : null,
      stuck,
      at,
      ...(project && { project }),
    })
  })

/** A goal, and what two devices made of it. */
const editedGoals = fc
  .tuple(edits(14), edits(6), edits(6))
  .map(([first, ours, theirs]) => {
    const base = apply(start, first, "b")
    return {
      base,
      stored: apply(base, ours, "s"),
      sent: apply(base, theirs, "t"),
    }
  })
const threeGoals = fc.oneof(
  editedGoals,
  fc.record({ base: anyGoal, stored: anyGoal, sent: anyGoal })
)

// The seed is fixed, so that a run in CI can be repeated. For a long run with other seeds:
// FC_RUNS=100000 FC_SEED=$RANDOM pnpm test:unit shared/merge.test.ts
// `fc.assert` answers with a promise, so every test has to return it.
const check = <T>(goals: fc.Arbitrary<T>, holds: (x: T) => void) =>
  fc.assert(fc.property(goals, holds), {
    seed: Number(process.env.FC_SEED ?? 1),
    numRuns: Number(process.env.FC_RUNS ?? 400),
  })

function merged(base: Goal | null, stored: Goal | null, sent: Goal | null) {
  const result = merge(base, stored, sent)
  if (!result.ok) throw new Error(result.reason)
  return result.goal
}

const below = (g: Goal, id: string) => reach(id, (x) => g.nodes[x].n)

/** What the merge rules say about every step, field and link, written down without how to get there. */
function expectNothingLost(base: Goal, stored: Goal, sent: Goal, result: Goal) {
  const sides = [stored, sent]
  const has = (g: Goal, id: string) => Object.hasOwn(g.nodes, id)
  const linked = (g: Goal, from: string, to: string) =>
    has(g, from) && g.nodes[from].n.includes(to)

  // Nothing is made up, and everything is connected.
  for (const id in result.nodes)
    expect(sides.some((g) => has(g, id))).toBe(true)
  expect(below(result, "goal").size).toBe(Object.keys(result.nodes).length)

  const extra: [from: string, to: string][] = []
  const ids = new Set(sides.flatMap((g) => Object.keys(g.nodes)))
  for (const id of ids) {
    const having = sides.filter((g) => has(g, id))
    const changes = having.map((g) => {
      const { n, ...fields } = g.nodes[id]
      const before = base.nodes[id]
      if (!before) return true
      const { n: links, ...was } = before
      return (
        JSON.stringify(Object.entries(fields).sort()) !==
          JSON.stringify(Object.entries(was).sort()) ||
        n.some((x) => !links.includes(x)) ||
        links.some((x) => has(g, x) && !n.includes(x)) ||
        Object.keys(g.nodes).some(
          (x) => linked(g, x, id) && !linked(base, x, id)
        ) ||
        (g.doing === id && base.doing !== id)
      )
    })
    const kept = having.length === 2 || changes.some(Boolean)
    if (!has(result, id)) {
      expect(kept).toBe(false)
      continue
    }
    // A deleted step that nobody changed is only there for a step below it.
    if (!kept)
      expect(
        result.nodes[id].n.length,
        `${id} came back for nothing`
      ).toBeGreaterThan(0)

    const expected = (field: "t" | "a" | "d" | "w") => {
      const values = having.map((g) => g.nodes[id][field])
      const was = base.nodes[id]?.[field]
      return values.findLast((x) => x !== was) ?? values.at(-1)
    }
    for (const field of ["t", "a", "d"] as const)
      expect(result.nodes[id][field]).toBe(expected(field))
    for (const field of ["w", "u", "x"] as const) {
      const was = base.nodes[id]?.[field]
      const changed = having
        .map((g) => g.nodes[id][field])
        .filter((x) => x !== was)
      expect(result.nodes[id][field]).toBe(
        changed.length ? changed.at(-1) : was
      )
    }

    // The tasks are one value, compared in full.
    const tasksOf = (g: Goal) => JSON.stringify(g.nodes[id]?.k ?? [])
    const newTasks = having.filter((g) => tasksOf(g) !== tasksOf(base))
    expect(tasksOf(result)).toBe(tasksOf(newTasks.at(-1) ?? base))

    for (const to of Object.keys(result.nodes)) {
      const say = sides.filter((g) => has(g, id) && has(g, to))
      const now = say.map((g) => linked(g, id, to))
      const was = linked(base, id, to)
      const wanted = now.includes(!was) ? !was : was
      const there = linked(result, id, to)
      // Left out: only a sent link, and only because it would close a loop.
      if (say.length && wanted && !there) {
        expect(below(result, to).has(id)).toBe(true)
        expect(linked(stored, id, to)).toBe(false)
      }
      if (there && !(say.length && wanted)) extra.push([id, to])
    }
  }

  // Too many: only links that give a step its way to the goal back.
  const without = structuredClone(result)
  for (const [from, to] of extra)
    without.nodes[from].n = without.nodes[from].n.filter((x) => x !== to)
  const connected = below(without, "goal")
  for (const [from, to] of extra) {
    expect(connected.has(to)).toBe(false)
    expect(from === "goal" || sides.some((g) => linked(g, from, to))).toBe(true)
  }

  const count = (reason: "blocker" | "start") =>
    Math.max(0, stored.stuck[reason] + sent.stuck[reason] - base.stuck[reason])
  expect(result.stuck).toEqual({
    blocker: count("blocker"),
    start: count("start"),
  })
  expect(result.at).toBe(Math.max(stored.at, sent.at))

  const projectOf = (g: Goal) => JSON.stringify(g.project ?? null)
  const moved = sides.filter((g) => projectOf(g) !== projectOf(base))
  expect(projectOf(result)).toBe(projectOf(moved.at(-1) ?? base))

  const doing = sent.doing === base.doing ? stored.doing : sent.doing
  if (doing && !result.nodes[doing].d) expect(result.doing).toBe(doing)
  else expect([null, stored.doing]).toContain(result.doing)
  if (result.doing) expect(result.nodes[result.doing].d).toBe(false)
}

describe("for any goals", () => {
  test("a side that changed nothing leaves the other one as it is", () => {
    return check(threeGoals, ({ base, stored, sent }) => {
      expect(merged(base, base, sent)).toEqual(sent)
      expect(merged(base, stored, base)).toEqual(stored)
      expect(merged(base, sent, sent)).toEqual(sent)
      expect(merged(null, null, sent)).toEqual(sent)
    })
  })

  test("the result is valid and no change is lost", () => {
    return check(threeGoals, ({ base, stored, sent }) => {
      const result = merged(base, stored, sent)!
      expect(goalProblem(result)).toBeNull()
      if (![stored, sent].some((x) => sameGoal(x, base)))
        if (!sameGoal(stored, sent))
          expectNothingLost(base, stored, sent, result)
    })
  })

  test("goals with nothing in common but the id of some steps merge too", () => {
    return check(fc.tuple(anyGoal, anyGoal), ([stored, sent]) => {
      const result = merged(null, stored, sent)!
      expect(goalProblem(result)).toBeNull()
      if (!sameGoal(stored, sent))
        expectNothingLost(goal({}, { root: "none" }), stored, sent, result)
    })
  })

  test("the order in which a goal lists its steps makes no difference", () => {
    const turned = (g: Goal) => ({
      ...g,
      nodes: Object.fromEntries(Object.entries(g.nodes).reverse()),
    })
    return check(threeGoals, ({ base, stored, sent }) => {
      expect(merge(turned(base), turned(stored), turned(sent))).toEqual(
        merge(base, stored, sent)
      )
    })
  })

  // The client edits on while its first change is on its way: G0 is what it had, G1 what it sent, G2 what it has then.
  test("edits made while a change is on its way are kept, and counted once", () => {
    const run = fc.record({
      g0: anyGoal,
      one: edits(5),
      two: edits(5),
      before: edits(4),
      between: edits(4),
    })
    return check(run, ({ g0, one, two, before, between }) => {
      const g1 = apply(g0, one, "t")
      const g2 = apply(g1, two, "u")
      const stored0 = apply(g0, before, "s")
      const stored1 = merged(g0, stored0, g1)!
      const stored2 = apply(stored1, between, "r")
      const last = merged(g1, stored2, g2)!

      expect(goalProblem(last)).toBeNull()
      if (![g2, stored2].some((x) => sameGoal(x, g1)))
        if (!sameGoal(stored2, g2)) expectNothingLost(g1, stored2, g2, last)

      const never = [one, two, before, between].every((list) =>
        list.every((x) => x.what !== "undo stuck")
      )
      const same =
        sameGoal(stored0, g1) || (sameGoal(stored2, g2) && !sameGoal(g1, g2))
      if (!never || same) return
      const stuck = (g: Goal) => g.stuck.blocker + g.stuck.start
      const times = (list: Edit[]) =>
        list.filter((x) => x.what === "stuck").length
      expect(stuck(last)).toBe(
        stuck(g0) +
          [one, two, before, between].reduce((n, x) => n + times(x), 0)
      )
    })
  })
})
