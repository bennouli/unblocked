import { isGoal, isGoalOrNone } from "./answers"
import type { Entry } from "./goal-entry"
import type { Goal } from "./graph"

// The only module that touches localStorage. Every function throws when the browser blocks storage, and those that save
// also when it is full. lib/device.ts says what is saved in which order.

/** Somebody who signed in on this browser. */
export type Account = { id: string; email: string }

export type CurrentAccount = Account & {
  /** Made anew with every sign-in, so that whatever began before it can tell. */
  key: string
  /** The server said that the session is over. */
  ended?: boolean
  /** The user signed out, and the goals are about to go. */
  leaving?: boolean
}

export type Accounts = {
  current: CurrentAccount | null
  /** Those whose session ended before somebody else signed in. Their goals are still here. */
  parked: Account[]
  /** The id of the account that the goals from before there were accounts go to: the first that signed in. */
  old?: string
}

const ACCOUNTS = "unblocked:accounts"
/** From before there were accounts: one entry for every goal. */
const OLD_GOAL = "unblocked:goal:"

const dataOf = (account: string) => `unblocked:account:${account}:`
const goalsOf = (account: string) => `${dataOf(account)}goal:`
const cursorOf = (account: string) => `${dataOf(account)}cursor`

const keysWith = (prefix: string) =>
  Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)!)
    // Something else could have been removed meanwhile.
    .filter((key) => key?.startsWith(prefix))

/** What is saved there, if it can be read. What can't is left alone. */
function read<T>(key: string, isRight: (value: unknown) => value is T) {
  const text = localStorage.getItem(key)
  try {
    const value: unknown = JSON.parse(text ?? "null")
    return isRight(value) ? value : undefined
  } catch {
    return undefined
  }
}

function write(key: string, value: string | undefined) {
  if (value === undefined) localStorage.removeItem(key)
  else localStorage.setItem(key, value)
}

function readAll<T>(prefix: string, isRight: (value: unknown) => value is T) {
  const found: Record<string, T> = {}
  for (const key of keysWith(prefix)) {
    const value = read(key, isRight)
    if (value) found[key.slice(prefix.length)] = value
  }
  return found
}

const isAccounts = (value: unknown): value is Accounts =>
  Array.isArray((value as Accounts | null)?.parked)

const isEntry = (value: unknown): value is Entry => {
  const { goal, unsent } = (value ?? {}) as Entry
  return (
    isGoalOrNone(goal) &&
    (unsent === undefined ||
      (isGoalOrNone(unsent.base) &&
        (unsent.sent === undefined || isGoalOrNone(unsent.sent.goal))))
  )
}

export const loadAccounts = (): Accounts =>
  read(ACCOUNTS, isAccounts) ?? { current: null, parked: [] }

export const saveAccounts = (accounts: Accounts) =>
  write(ACCOUNTS, JSON.stringify(accounts))

export const loadEntries = (account: string) =>
  readAll(goalsOf(account), isEntry)

export const loadEntry = (account: string, id: string) =>
  read(goalsOf(account) + id, isEntry)

export const saveEntry = (
  account: string,
  id: string,
  entry: Entry | undefined
) => write(goalsOf(account) + id, entry && JSON.stringify(entry))

export const loadCursor = (account: string) =>
  localStorage.getItem(cursorOf(account)) ?? undefined

export const saveCursor = (account: string, cursor: string | undefined) =>
  write(cursorOf(account), cursor)

/** Removes everything that is saved for an account. The cursor goes first: it may not say more than the goals do. */
export function removeData(account: string) {
  saveCursor(account, undefined)
  keysWith(dataOf(account)).forEach((key) => localStorage.removeItem(key))
}

export const loadOldGoals = (): Record<string, Goal> =>
  readAll(OLD_GOAL, isGoal)

export const removeOldGoal = (id: string) =>
  localStorage.removeItem(OLD_GOAL + id)

/** What another tab changed: who is signed in, one goal of an account, or possibly everything. */
export type ChangeElsewhere =
  { what: "accounts" } | { what: "goal"; account: string; id: string }

/** Calls back when another tab changes something. */
export function onChangedElsewhere(
  callback: (change: ChangeElsewhere) => void
) {
  const listener = ({ key }: StorageEvent) => {
    // null: all of it was removed.
    if (key === null || key === ACCOUNTS) return callback({ what: "accounts" })
    const [, account, id] = /^unblocked:account:(.+):goal:(.+)$/.exec(key) ?? []
    if (id) callback({ what: "goal", account, id })
  }
  window.addEventListener("storage", listener)
  return () => window.removeEventListener("storage", listener)
}
