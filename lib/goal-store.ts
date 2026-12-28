import { useSyncExternalStore } from "react"

import {
  loadGoals,
  onGoalsChangedElsewhere,
  saveGoal,
} from "@/lib/goal-storage"
import {
  formatWhen,
  linkableSteps,
  newId,
  openBlockers,
  prune,
  readySteps,
  waitingSteps,
  type Goal,
} from "@/lib/graph"

type View = {
  /** open goal */
  cur: string | null
  /** step being asked about */
  focus: string | null
  /** step being renamed */
  rename: string | null
  /** step being given a time */
  later: string | null
  /** asking for a smaller first action */
  shrink: boolean
  /** the next text field should take focus, because the user was typing */
  typing: boolean
  draft: string
  note: string
}

type State = {
  loaded: boolean
  goals: Record<string, Goal>
  view: View
  undo: { id: string; before: Goal | undefined; view: View }[]
  status: string
  /** the time this state was rendered for */
  now: number
}

const HOME: View = {
  cur: null,
  focus: null,
  rename: null,
  later: null,
  shrink: false,
  typing: false,
  draft: "",
  note: "",
}

const INITIAL: State = {
  loaded: false,
  goals: {},
  view: HOME,
  undo: [],
  status: "Loading saved goals…",
  now: 0,
}

let state = INITIAL
const listeners = new Set<() => void>()
const dirty = new Set<string>()

function set(patch: Partial<State>) {
  state = { ...state, ...patch, now: Date.now() }
  listeners.forEach((l) => l())
}

export const setView = (patch: Partial<View>) =>
  set({ view: { ...state.view, ...patch } })

// ---- saving

function load() {
  try {
    const goals = loadGoals()
    // Changes that could not be saved yet win over what is stored.
    for (const id of dirty) {
      if (state.goals[id]) goals[id] = state.goals[id]
      else delete goals[id]
    }
    set({ goals, loaded: true, ...(dirty.size ? {} : { status: "Saved" }) })
  } catch {
    set({ loaded: true, status: "Nothing is saved in this view." })
  }
}

function save(id: string) {
  dirty.add(id)
  try {
    for (const x of [...dirty]) {
      saveGoal(x, state.goals[x])
      dirty.delete(x)
    }
    set({ status: "Saved" })
  } catch {
    set({ status: "Not saved. Your next change tries again." })
  }
}

let stop = () => {}
function subscribe(listener: () => void) {
  listeners.add(listener)
  if (listeners.size === 1) {
    load()
    const unlisten = onGoalsChangedElsewhere(load)
    // Bring steps back when their time comes.
    const timer = setInterval(() => {
      const count = (now: number) =>
        Object.values(state.goals)
          .map((g) => waitingSteps(g, now).length)
          .join()
      if (count(Date.now()) !== count(state.now)) set({})
    }, 15000)
    stop = () => {
      unlisten()
      clearInterval(timer)
    }
  }
  return () => {
    listeners.delete(listener)
    if (!listeners.size) stop()
  }
}

export const useGoalStore = () =>
  useSyncExternalStore(
    subscribe,
    () => state,
    () => INITIAL
  )

// ---- changes

function replaceGoal(id: string, goal: Goal | undefined) {
  const goals = { ...state.goals }
  if (goal) goals[id] = goal
  else delete goals[id]
  return goals
}

/** Applies one undoable change to a goal. */
function change(id: string, goal: Goal | undefined, view: Partial<View> = {}) {
  if (goal) {
    goal.at = Date.now()
    prune(goal)
  }
  set({
    undo: [
      ...state.undo,
      { id, before: state.goals[id], view: state.view },
    ].slice(-50),
    goals: replaceGoal(id, goal),
    view: {
      ...state.view,
      note: "",
      draft: "",
      later: null,
      typing: false,
      ...view,
    },
  })
  save(id)
}

function edit(fn: (g: Goal) => Partial<View> | void) {
  const id = state.view.cur
  if (!id || !state.goals[id]) return
  const goal = structuredClone(state.goals[id])
  const view = fn(goal)
  change(id, goal, view ?? {})
}

export function undo() {
  const last = state.undo.at(-1)
  if (!last) return
  set({
    undo: state.undo.slice(0, -1),
    goals: replaceGoal(last.id, last.before),
    view: {
      ...last.view,
      note: "",
      draft: "",
      later: null,
      rename: null,
      typing: false,
    },
  })
  save(last.id)
}

export function addGoal(t: string) {
  const root = newId()
  const id = newId()
  change(
    id,
    {
      root,
      doing: null,
      stuck: { blocker: 0, start: 0 },
      nodes: { [root]: { t, n: [], a: false, d: false } },
      at: 0,
    },
    { cur: id, focus: root, typing: true }
  )
}

export function deleteGoal() {
  if (state.view.cur) change(state.view.cur, undefined, HOME)
}

export function addBlocker(id: string, t: string) {
  const goal = state.view.cur && state.goals[state.view.cur]
  if (!goal) return
  const named = (x: string) => goal.nodes[x].t.toLowerCase() === t.toLowerCase()
  // Already in the way: nothing changes, so there is nothing to undo or save.
  if (openBlockers(goal, id).some(named)) return setView({ draft: "" })
  const same = linkableSteps(goal, id).find(named)
  edit((g) => {
    const x = same ?? newId()
    if (!same) g.nodes[x] = { t, n: [], a: false, d: false }
    g.nodes[id].n.push(x)
    return { focus: id }
  })
}

export const linkBlocker = (id: string, blocker: string) =>
  edit((g) => {
    g.nodes[id].n.push(blocker)
    return { focus: id }
  })

export const removeBlocker = (id: string, blocker: string) =>
  edit((g) => {
    g.nodes[id].n = g.nodes[id].n.filter((x) => x !== blocker)
    return { focus: id }
  })

/** "That's everything" or "Nothing. I could do it today". */
export const answer = (id: string) =>
  edit((g) => {
    g.nodes[id].a = true
    return { focus: null }
  })

export const rename = (id: string, t: string) =>
  edit((g) => {
    g.nodes[id].t = t
    return { rename: null, typing: true }
  })

export const deleteStep = (id: string) =>
  edit((g) => {
    delete g.nodes[id]
    return { focus: null }
  })

export const finish = (id: string) =>
  edit((g) => {
    const now = Date.now()
    const before = new Set(readySteps(g, now))
    g.nodes[id].d = true
    g.doing = null
    const freed = readySteps(g, now)
      .filter((x) => !before.has(x))
      .map((x) => g.nodes[x].t)
    return {
      focus: null,
      shrink: false,
      note: `Done: ${g.nodes[id].t}${freed.length ? `. Now unblocked: ${freed.join(", ")}` : ""}.`,
    }
  })

export const reopen = (id: string) =>
  edit((g) => {
    g.nodes[id].d = false
    return { focus: null }
  })

export const setTime = (id: string, ms: number) =>
  edit((g) => {
    const n = g.nodes[id]
    n.w = ms
    n.a = true
    g.doing = null
    return {
      focus: null,
      shrink: false,
      note: `Back on ${formatWhen(ms)}: ${n.t}.`,
    }
  })

export const clearTime = (id: string) =>
  edit((g) => {
    delete g.nodes[id].w
  })

export function start(id: string) {
  edit((g) => {
    g.doing = id
    delete g.nodes[id].w
    return { focus: null, shrink: false }
  })
  window.scrollTo(0, 0)
}

export const putBack = () =>
  edit((g) => {
    g.doing = null
  })

export const hitBlocker = (id: string) =>
  edit((g) => {
    g.stuck.blocker++
    g.nodes[id].a = false
    g.doing = null
    return { focus: id }
  })

export const startSmaller = (id: string, t: string) =>
  edit((g) => {
    const x = newId()
    g.nodes[x] = { t, n: [], a: true, d: false }
    g.nodes[id].n.push(x)
    g.stuck.start++
    g.doing = x
    return { shrink: false }
  })

// ---- moving around

export const goHome = () => setView(HOME)
export const openGoal = (id: string) => setView({ ...HOME, cur: id })
export const askLater = (id: string) => setView({ later: id, draft: "" })

export function pickStep(id: string) {
  setView({ focus: id, rename: null, later: null, draft: "", note: "" })
  window.scrollTo(0, 0)
}
