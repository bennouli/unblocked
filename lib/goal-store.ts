import { useSyncExternalStore } from "react"

import { sameGoal, tidyGoal } from "@/shared/goal"

import { takeAppleReturn, type AppleReturn } from "./address-bar"
import { createDevice } from "./device"
import * as storage from "./goal-storage"
import type { Account, CurrentAccount } from "./goal-storage"
import {
  formatWhen,
  linkableSteps,
  newId,
  openBlockers,
  readySteps,
  waitingSteps,
  type Goal,
} from "./graph"
import * as server from "./server"
import { appleText, statusText } from "./status"
import { runSync } from "./sync-run"
import { createSchedule } from "./sync-schedule"
import { HOME, stayInPlace, type View } from "./view"

type State = {
  loaded: boolean
  /** Whoever is signed in. */
  account: CurrentAccount | null
  /** Others who have goals on this device: their session ended before somebody else signed in. */
  parked: Account[]
  goals: Record<string, Goal>
  /** Why the server doesn't take a goal, by the id of the goal. */
  refused: Record<string, string>
  /** All goals of the account were received once. */
  complete: boolean
  view: View
  undo: { id: string; before: Goal | undefined; view: View }[]
  status: string
  /** the time this state was rendered for */
  now: number
}

const INITIAL: State = {
  loaded: false,
  account: null,
  parked: [],
  goals: {},
  refused: {},
  complete: false,
  view: HOME,
  undo: [],
  status: "Loading saved goals…",
  now: 0,
}

let state = INITIAL
const listeners = new Set<() => void>()

function set(patch: Partial<State>) {
  state = { ...state, ...patch, now: Date.now() }
  listeners.forEach((l) => l())
}

export const setView = (patch: Partial<View>) =>
  set({ view: { ...state.view, ...patch } })

// ---- what the device has (lib/device.ts), and the sync

let device = createDevice(storage, moved)
let isReadable = true

const schedule = createSchedule(() => runSync(device, server, follow))

/** Sends and receives what there is. Done when that is, or when it didn't work. */
export const syncNow = schedule.again

/** The account has another goal under the id `from`. The user stays with their own, which now has another id. */
function moved(from: string, to: string) {
  const { [from]: goal, ...goals } = state.goals
  if (!goal) return
  state = {
    ...state,
    goals: { ...goals, [to]: goal },
    undo: state.undo.map((x) => (x.id === from ? { ...x, id: to } : x)),
    view: state.view.cur === from ? { ...state.view, cur: to } : state.view,
  }
}

/** Shows what the device has now, whoever changed it. */
export function follow() {
  const { current: account, parked } = device.accounts()
  // What was asked for before the first load counts too.
  const isSame = !state.loaded || account?.id === state.account?.id
  let { view, undo } = isSame ? state : { view: HOME, undo: [] }
  const shown = isSame ? state.goals : {}

  const goals: State["goals"] = {}
  const refused: State["refused"] = {}
  let hasUnsent = false
  for (const [id, { goal, unsent }] of device.entries()) {
    if (unsent) hasUnsent = true
    if (!goal) continue
    if (unsent?.refused) refused[id] = unsent.refused.reason
    goals[id] = shown[id] && sameGoal(shown[id], goal) ? shown[id] : goal
  }

  // Undo puts a whole goal back, and would undo what came from elsewhere with it.
  undo = undo.filter(({ id }) => goals[id] === shown[id])
  const { cur } = view
  if (cur && shown[cur] && shown[cur] !== goals[cur]) {
    const before = shown[cur]
    view = goals[cur]
      ? stayInPlace(view, before, goals[cur], Date.now())
      : {
          ...HOME,
          note: `“${before.nodes[before.root].t}” was deleted somewhere else.`,
        }
  }

  const complete = account !== null && device.cursor(account) !== undefined
  set({
    account,
    parked,
    goals,
    refused,
    complete,
    view,
    undo,
    status: statusText({
      isReadable,
      isSignedIn: account !== null,
      hasUnsaved: device.hasUnsaved(),
      hasUnsent,
      isComplete: complete,
    }),
  })
}

function load() {
  isReadable = device.load()
  follow()
}

function begin() {
  device = createDevice(storage, moved)
  state = { ...INITIAL, view: state.view }
  isReadable = device.load()
  const ready = () => {
    follow()
    set({ loaded: true })
    void syncNow()
  }
  const finishLeaving = () => {
    const { current } = device.accounts()
    if (!current?.leaving) return ready()
    // The page was closed while they signed out.
    set({ status: "Signing out…" })
    void leave(current).then(ready)
  }
  const back = takeAppleReturn()
  if (!back) return finishLeaving()
  set({ status: "Signing in…" })
  void comeBack(back).then(finishLeaving)
}

export function subscribe(listener: () => void) {
  listeners.add(listener)
  if (listeners.size === 1) connect()
  return () => {
    listeners.delete(listener)
    if (!listeners.size) disconnect()
  }
}

let disconnect = () => {}
function connect() {
  const listening = new AbortController()
  const { signal } = listening
  begin()
  const unlisten = storage.onChangedElsewhere((change) => {
    if (change.what === "accounts") return load()
    if (change.account !== state.account?.id) return
    device.refresh(change.account, change.id)
    follow()
  })
  window.addEventListener("online", () => void syncNow(), { signal })
  document.addEventListener(
    "visibilitychange",
    () => {
      if (document.visibilityState !== "visible") return
      // A page that was put away doesn't hear of other tabs.
      load()
      void syncNow()
    },
    { signal }
  )
  // Bring steps back when their time comes.
  const timer = setInterval(() => {
    const count = (now: number) =>
      Object.values(state.goals)
        .map((g) => waitingSteps(g, now).length)
        .join()
    if (count(Date.now()) !== count(state.now)) set({})
  }, 15000)
  disconnect = () => {
    unlisten()
    listening.abort()
    clearInterval(timer)
    schedule.stop()
  }
}

export const useGoalStore = () =>
  useSyncExternalStore(
    subscribe,
    () => state,
    () => INITIAL
  )

// ---- the account

/** Somebody signed in. What was here of anybody else stays (lib/device.ts). */
export function enter(account: Account) {
  device.signIn(account)
  if (state.account?.id === account.id) setView({ page: null, note: "" })
  follow()
  void syncNow()
}

/** The user is back from Apple, on a page that has just been loaded. The session is in a cookie, if it worked. */
async function comeBack({ to, error }: AppleReturn) {
  const answer = error === null ? await server.whoIsSignedIn() : null
  const { current } = device.accounts()
  if (!answer?.ok) {
    const isIn = current && !current.ended
    // They have signed in in another tab meanwhile, so nothing is wrong.
    if (isIn && to === "sign-in") return
    return setView({
      page: isIn ? "delete" : "sign-in",
      note: appleText(to, error ?? answer!.problem.why),
    })
  }
  enter(answer.user)
  if (to !== "delete") return
  // They can delete it now, but they still have to say so: anybody could have sent them to this address.
  if (current?.id === answer.user.id) setView({ page: "delete" })
  else setView({ note: "This is another account. Nothing was deleted." })
}

/** Tells the server that the session is over, and only when it is, removes the goals from the device. */
export async function leave(at: CurrentAccount) {
  // Noted first: if the page is closed meanwhile, the next one goes on with it.
  device.mark(at, { leaving: true })
  const problem = await server.endSession()
  if (problem) {
    device.mark(at, { leaving: false })
    follow()
    return problem
  }
  forget(at, "You are signed out. Your goals are no longer on this device.")
  return null
}

/** Removes the goals and the account from the device. */
export function forget(at: CurrentAccount, note: string) {
  if (!device.isStill(at)) return follow()
  device.remove(at.id)
  follow()
  setView({ note })
}

/** How many goals of an account have changes that only this device has. */
export const unsentOf = (account: Account) => device.unsentOf(account.id)

/** Removes what the device still has of somebody who isn't signed in. */
export function forgetParked(account: Account) {
  device.remove(account.id)
  follow()
}

/** The server said that nobody is signed in. */
export function sessionEnded(at: CurrentAccount) {
  device.mark(at, { ended: true })
  follow()
}

// ---- changes

/** Applies one undoable change to a goal. */
function change(id: string, goal: Goal | undefined, view: Partial<View> = {}) {
  if (goal) goal.at = Date.now()
  save(id, goal && tidyGoal(goal), {
    undo: [
      ...state.undo,
      { id, before: state.goals[id], view: state.view },
    ].slice(-50),
    view: {
      ...state.view,
      note: "",
      draft: "",
      later: null,
      typing: false,
      ...view,
    },
  })
}

function save(
  id: string,
  goal: Goal | undefined,
  patch: Pick<State, "undo" | "view">
) {
  const { account, goals } = state
  if (!account || !device.edit(account, id, goals[id] ?? null, goal ?? null))
    // Signed out in another tab a moment ago.
    return load()
  const changed = { ...goals }
  if (goal) changed[id] = goal
  else delete changed[id]
  state = { ...state, ...patch, goals: changed }
  // Another tab may have changed the same goal just before: then it has more in it now.
  follow()
  schedule.soon()
}

function edit(
  fn: (g: Goal) => Partial<View> | void,
  id: string | null = state.view.cur
) {
  if (!id || !state.goals[id]) return
  const goal = structuredClone(state.goals[id])
  const view = fn(goal)
  change(id, goal, view ?? {})
}

export function undo() {
  const last = state.undo.at(-1)
  if (!last) return
  save(last.id, last.before, {
    undo: state.undo.slice(0, -1),
    view: {
      ...last.view,
      note: "",
      draft: "",
      later: null,
      rename: null,
      typing: false,
    },
  })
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
      only: undefined,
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
      only: undefined,
      shrink: false,
      note: `Back on ${formatWhen(ms)}: ${n.t}.`,
    }
  })

export const clearTime = (id: string) =>
  edit((g) => {
    delete g.nodes[id].w
  })

/** Starts a step of the open goal, or of the one that this opens: that is one change, and Undo leads back. */
export function start(id: string, goal = state.view.cur) {
  edit((g) => {
    g.doing = id
    delete g.nodes[id].w
    return { cur: goal, focus: null, only: undefined, shrink: false }
  }, goal)
  window.scrollTo(0, 0)
}

export const putBack = () =>
  edit((g) => {
    g.doing = null
    return { only: undefined }
  })

export const hitBlocker = (id: string) =>
  edit((g) => {
    g.stuck.blocker++
    g.nodes[id].a = false
    g.doing = null
    return { focus: id, only: undefined }
  })

export const startSmaller = (id: string, t: string) =>
  edit((g) => {
    const x = newId()
    g.nodes[x] = { t, n: [], a: true, d: false }
    g.nodes[id].n.push(x)
    g.stuck.start++
    g.doing = x
    return { only: undefined, shrink: false }
  })

// ---- moving around

export const goHome = () => setView(HOME)
export const openAccount = () => setView({ ...HOME, page: "account" })
/** To sign in again. The way back leads to where the user is. */
export const openSignIn = () => setView({ page: "sign-in" })
export const openGoal = (id: string) => setView({ ...HOME, cur: id })
export const askLater = (id: string) => setView({ later: id, draft: "" })

export function pickStep(id: string) {
  setView({ focus: id, rename: null, later: null, draft: "", note: "" })
  window.scrollTo(0, 0)
}
