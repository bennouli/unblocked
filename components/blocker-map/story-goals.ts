import { mocked } from "storybook/test"

import * as addressBar from "@/lib/address-bar"
import type { Entry } from "@/lib/goal-entry"
import * as storage from "@/lib/goal-storage"
import type { Account, Accounts, ChangeElsewhere } from "@/lib/goal-storage"
import { goHome, openGoal } from "@/lib/goal-store"
import type { Goal } from "@/lib/graph"

import { goalsOnServer, resetServer, setSession } from "./story-server"

// Stands in for localStorage in stories. .storybook/preview.tsx mocks lib/goal-storage.ts with these.

/** Who is signed in in a story, unless it says otherwise. */
export const ANN = { id: "ann", email: "ann@mail.example" }

type Data = { entries: Record<string, Entry>; cursor?: string }

let accounts: Accounts
let data: Record<string, Data>
let old: Record<string, Goal>
let stories = 0
let onChange: (change: ChangeElsewhere) => void = () => {}

const of = (account: string) => (data[account] ??= { entries: {} })

/** The addresses that the page left for. */
export const wentTo = () =>
  mocked(addressBar.goTo).mock.calls.map(([address]) => address)

/** The page that the story renders is the one that Apple sent the user back to. */
export const seedBackFromApple = (
  to: addressBar.AppleReturn["to"],
  error: string | null = null
) => void mocked(addressBar.takeAppleReturn).mockReturnValueOnce({ to, error })

/** Starts a story with Ann signed in, no goals and the home screen. Runs before every story. */
export function resetGoals() {
  resetServer()
  setSession(ANN.id)
  accounts = {
    // One of its own, so that a sync that began in the story before does nothing here.
    current: { ...ANN, key: `story-${++stories}` },
    parked: [],
    old: ANN.id,
  }
  data = { [ANN.id]: { entries: {}, cursor: "0" } }
  old = {}
  goHome()
  mocked(addressBar.goTo).mockReset()
  mocked(addressBar.takeAppleReturn).mockReset().mockReturnValue(null)

  const mocks: { [Name in keyof typeof storage]: (typeof storage)[Name] } = {
    loadAccounts: () => structuredClone(accounts),
    saveAccounts: (now) => void (accounts = structuredClone(now)),
    loadEntries: (account) => structuredClone(of(account).entries),
    loadEntry: (account, id) => structuredClone(of(account).entries[id]),
    saveEntry: (account, id, entry) => {
      if (entry) of(account).entries[id] = structuredClone(entry)
      else delete of(account).entries[id]
    },
    loadCursor: (account) => of(account).cursor,
    saveCursor: (account, cursor) => void (of(account).cursor = cursor),
    removeData: (account) => void delete data[account],
    loadOldGoals: () => structuredClone(old),
    removeOldGoal: (id) => void delete old[id],
    onChangedElsewhere: (callback) => {
      onChange = callback
      return () => {}
    },
  }
  for (const [name, mock] of Object.entries(mocks))
    mocked(storage[name as "loadEntry"]).mockImplementation(
      mock as typeof storage.loadEntry
    )
}

/** Ann's goals, on the device and on the server, before the story renders. Opens one of them. */
export function seedGoals(goals: Record<string, Goal>, open?: string) {
  const server = goalsOnServer(ANN.id)
  for (const id in goals) {
    of(ANN.id).entries[id] = { goal: goals[id] }
    server.save(id, goals[id])
  }
  of(ANN.id).cursor = server.read()!.cursor
  if (open) openGoal(open)
}

/** The session is over when the story renders, and the device knows it. */
export function seedEnded() {
  setSession(null)
  accounts.current!.ended = true
}

/** Somebody else's goals are on the device, one of them changed since the server had it. */
export function seedParked(who: Account, goals: Record<string, Goal>) {
  accounts.parked.push(who)
  for (const id in goals) of(who.id).entries[id] = { goal: goals[id] }
  const [first] = Object.values(of(who.id).entries)
  first.unsent = { base: null }
}

/** The server hasn't taken this goal of Ann's, or not yet. */
export function seedUnsent(id: string, goal: Goal, reason?: string) {
  of(ANN.id).entries[id] = {
    goal,
    unsent: {
      base: null,
      ...(reason && { refused: { reason, retry: false } }),
    },
  }
}

/** Nobody is signed in when the story renders. `goals` are there from before there were accounts. */
export function seedSignedOut(goals: Record<string, Goal> = {}) {
  setSession(null)
  accounts = { current: null, parked: [] }
  data = {}
  old = goals
}

/** The goals that an account would find after a reload. */
export const savedGoals = (account = ANN.id) =>
  Object.fromEntries(
    Object.entries(data[account]?.entries ?? {}).flatMap(([id, { goal }]) =>
      goal ? [[id, goal]] : []
    )
  )

/** Everything that is on the device about goals and accounts. */
export const onDevice = () => ({ accounts, data, old })

/** Ann signs out in another tab while the story is open. */
export function signOutInAnotherTab() {
  setSession(null)
  accounts = { current: null, parked: [] }
  data = {}
  onChange({ what: "accounts" })
}

/** Another tab saves these goals, and deletes the others, while the story is open. */
export function saveInAnotherTab(goals: Record<string, Goal>) {
  const { entries } = of(ANN.id)
  const ids = new Set([...Object.keys(entries), ...Object.keys(goals)])
  data[ANN.id].entries = Object.fromEntries(
    Object.entries(goals).map(([id, goal]) => [id, { goal }])
  )
  for (const id of ids) onChange({ what: "goal", account: ANN.id, id })
}
