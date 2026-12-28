import { tidyGoal } from "@/shared/goal"
import { MAX_CHANGES, MAX_REQUEST_BYTES } from "@/shared/limits"
import type { Change, SyncAnswer } from "@/shared/protocol"

import {
  answered,
  changeOf,
  edited,
  isToSend,
  received,
  sending,
  withOld,
  type Entry,
} from "./goal-entry"
import type { Account, Accounts, CurrentAccount } from "./goal-storage"
import { newId, type Goal } from "./graph"

// What this device has: who is signed in, their goals, and how far they are synced. It is in storage, and a copy is in
// memory for the page. Every step here reads what storage has at that moment, decides and writes, without waiting for
// anything in between: other tabs do the same.
//
// The page can be gone after any single write. So:
// - A goal and what is unsent of it are one value (lib/goal-entry.ts).
// - The change that is about to be sent is saved before it leaves, with its id.
// - The cursor is saved after the goals that came with it, and removed before them.
// - A goal from before there were accounts is removed from its old place once the server has it, before the entry that
//   says so is forgotten.
// - Who is signed in changes last when goals are removed, and first when somebody signs in.
//
// What can't be saved stays in memory, counts here, and is tried again with every write. It is also sent: with full storage
// that is the way to keep it. Only if then the answer is lost and the page too, the change goes out again as another one,
// and the merge may count a `stuck` twice.

export type DeviceStorage = Pick<
  typeof import("./goal-storage"),
  | "loadAccounts"
  | "saveAccounts"
  | "loadEntries"
  | "loadEntry"
  | "saveEntry"
  | "loadCursor"
  | "saveCursor"
  | "removeData"
  | "loadOldGoals"
  | "removeOldGoal"
>

/** What the page has of one account. */
type Book = {
  entries: Map<string, Entry>
  /** Ids of the goals whose entry here is newer than the saved one, because it couldn't be saved. */
  unsaved: Set<string>
  /** Where reading goes on, as long as that can't be saved. */
  cursor?: { value: string | undefined }
}

export type Device = ReturnType<typeof createDevice>

const encoder = new TextEncoder()
const bytesOf = (value: unknown) => encoder.encode(JSON.stringify(value)).length

export function createDevice(
  storage: DeviceStorage,
  /** The account now has the goal `from` under the id `to`. */
  onMoved: (from: string, to: string) => void = () => {}
) {
  let accounts: Accounts = { current: null, parked: [] }
  let accountsUnsaved = false
  const books = new Map<string, Book>()

  /** Whether storage did what it was asked for. */
  function works(attempt: () => void) {
    try {
      attempt()
      return true
    } catch {
      return false
    }
  }

  const look = () =>
    accountsUnsaved || works(() => (accounts = storage.loadAccounts()))

  function setAccounts(next: Accounts) {
    accounts = next
    accountsUnsaved = !works(() => storage.saveAccounts(next))
  }

  function bookOf(account: string) {
    const book: Book = books.get(account) ?? {
      entries: new Map(),
      unsaved: new Set(),
    }
    books.set(account, book)
    return book
  }

  /** The newest entry for a goal: another tab may have saved one that this page hasn't heard of. */
  function newest(account: string, id: string) {
    const { entries, unsaved } = bookOf(account)
    let entry = entries.get(id)
    if (!unsaved.has(id))
      works(() => {
        entry = storage.loadEntry(account, id)
      })
    return entry
  }

  function put(account: string, id: string, entry: Entry | undefined) {
    const { entries, unsaved } = bookOf(account)
    if (entry) entries.set(id, entry)
    else entries.delete(id)
    unsaved.add(id)
    // This one first: what failed before may be larger.
    for (const x of new Set([id, ...unsaved])) {
      if (!works(() => storage.saveEntry(account, x, entries.get(x)))) break
      unsaved.delete(x)
    }
  }

  function update(
    account: string,
    id: string,
    step: (entry: Entry | undefined) => Entry | undefined
  ) {
    const before = newest(account, id)
    const after = step(before)
    const { old } = before ?? {}
    if (old !== undefined && after?.old === undefined)
      works(() => storage.removeOldGoal(old))
    if (after !== before) put(account, id, after)
    else if (after) bookOf(account).entries.set(id, after)
    return after
  }

  function takeOldGoals(account: string) {
    let found: Record<string, Goal> = {}
    works(() => (found = storage.loadOldGoals()))
    const { entries } = bookOf(account)
    const taken = new Set([...entries.values()].map(({ old }) => old))
    for (const id in found)
      if (!taken.has(id))
        update(account, id, (entry) => withOld(entry, id, tidyGoal(found[id])))
  }

  /** Reads everything again. What couldn't be saved yet wins over what is saved. false: storage is blocked. */
  function load() {
    const isReadable = look()
    const { current, old } = accounts
    if (!current) return isReadable
    const book = bookOf(current.id)
    works(() => {
      const saved = new Map(Object.entries(storage.loadEntries(current.id)))
      for (const id of book.unsaved) {
        const entry = book.entries.get(id)
        if (entry) saved.set(id, entry)
        else saved.delete(id)
      }
      book.entries = saved
    })
    if (old === current.id) takeOldGoals(old)
    return isReadable
  }

  /** The account of `at` is still signed in, and nobody signed out or in since. */
  const isStill = (at: CurrentAccount) => {
    look()
    return accounts.current?.key === at.key
  }

  return {
    load,

    accounts: () => accounts,

    /** What there is of the goals of whoever is signed in. */
    entries: (): ReadonlyMap<string, Entry> =>
      accounts.current ? bookOf(accounts.current.id).entries : new Map(),

    /** Whether some of what only this device has isn't even saved here. */
    hasUnsaved() {
      if (!accounts.current) return false
      const { entries, unsaved } = bookOf(accounts.current.id)
      return [...unsaved].some((id) => entries.get(id)?.unsent)
    },

    /** Another tab saved this goal. */
    refresh(account: string, id: string) {
      const book = bookOf(account)
      const { entries, unsaved } = book
      if (unsaved.has(id) && entries.get(id)?.unsent) return
      // Gives up what the server said last about this goal. Reading goes on from before that, where storage is.
      if (unsaved.delete(id)) book.cursor = undefined
      const entry = newest(account, id)
      if (entry) entries.set(id, entry)
      else entries.delete(id)
    },

    /** The user turned the goal `before` into `after`. false: they are signed out by now. */
    edit(
      at: CurrentAccount,
      id: string,
      before: Goal | null,
      after: Goal | null
    ) {
      if (!isStill(at)) return false
      update(at.id, id, (entry) => edited(entry, before, after))
      return true
    },

    // ---- who is signed in

    /** Somebody signed in. Another account that was here stays, with its goals, until it is back. */
    signIn(account: Account) {
      look()
      const { current, parked, old } = accounts
      const others = [...parked, ...(current ? [current] : [])]
        .filter(({ id }) => id !== account.id)
        .map(({ id, email }) => ({ id, email }))
      setAccounts({
        current: { ...account, key: newId() },
        parked: others,
        old: old ?? account.id,
      })
      load()
    },

    /** Notes that the session is over, or that the user is signing out. */
    mark(at: CurrentAccount, what: Pick<CurrentAccount, "ended" | "leaving">) {
      if (!isStill(at)) return
      setAccounts({ ...accounts, current: { ...accounts.current!, ...what } })
    },

    /** How many goals of an account have changes that the server doesn't have. */
    unsentOf(account: string) {
      const book = bookOf(account)
      let entries = [...book.entries.values()]
      if (account !== accounts.current?.id)
        works(() => (entries = Object.values(storage.loadEntries(account))))
      return entries.filter(({ unsent }) => unsent).length
    },

    /** Removes the goals of an account from the device, and the account with them. */
    remove(account: string) {
      look()
      const entries = [...bookOf(account).entries.values()]
      works(() => entries.push(...Object.values(storage.loadEntries(account))))
      for (const { old } of entries)
        if (old !== undefined) works(() => storage.removeOldGoal(old))
      works(() => storage.removeData(account))
      books.delete(account)
      const { current, parked, old } = accounts
      setAccounts({
        current: current?.id === account ? null : current,
        parked: parked.filter(({ id }) => id !== account),
        ...(old !== account && { old }),
      })
    },

    // ---- syncing. Each step does nothing once `at` isn't signed in any more.

    /** Whose goals can be synced now, if anybody's. */
    begin(): CurrentAccount | null {
      look()
      const { current } = accounts
      return current && !current.ended && !current.leaving ? current : null
    },

    isStill,

    /**
     * The next changes to send, as many as one request may hold, each saved as on its way. Adds the goals they are about
     * to `tried`, and leaves out those that are in it.
     */
    outbox(at: CurrentAccount, tried: Set<string>): Change[] {
      const changes: Change[] = []
      if (!isStill(at)) return changes
      let bytes = bytesOf({ changes })
      for (const [id, { unsent }] of bookOf(at.id).entries) {
        if (!unsent || tried.has(id)) continue
        const entry = update(at.id, id, (x) =>
          x && isToSend(x) ? sending(x, newId() + newId()) : x
        )
        const change = entry ? changeOf(id, entry) : null
        if (change) {
          // The comma counts too. A change that doesn't fit goes with the next request.
          bytes += bytesOf(change) + 1
          if (changes.length && bytes > MAX_REQUEST_BYTES) break
          changes.push(change)
        }
        tried.add(id)
        if (changes.length === MAX_CHANGES) break
      }
      return changes
    },

    /** What the server made of the changes. */
    settle(at: CurrentAccount, changes: Change[], answers: SyncAnswer[]) {
      const byId = new Map(answers.map((answer) => [answer.id, answer]))
      for (const { id, goalId } of changes) {
        const answer = byId.get(id)
        if (!answer || !isStill(at)) continue
        const { entry, moved } = answered(newest(at.id, goalId), answer)
        // The account's own goal under this id was passed over while there was a change to it here.
        if (answer.status === "refused" && answer.reason === "other-root")
          this.setCursor(at, undefined)
        if (moved) {
          // It is there already if the page was gone in the middle of this the last time.
          if (!newest(at.id, moved.id)) put(at.id, moved.id, moved.entry)
          put(at.id, goalId, undefined)
          onMoved(goalId, moved.id)
        } else update(at.id, goalId, () => entry)
      }
    },

    /** The server says what a goal is now, or null when it has none. */
    receive(at: CurrentAccount, id: string, goal: Goal | null) {
      if (isStill(at)) update(at.id, id, (entry) => received(entry, goal))
    },

    cursor(at: CurrentAccount) {
      const { cursor } = bookOf(at.id)
      let value = cursor?.value
      if (!cursor) works(() => (value = storage.loadCursor(at.id)))
      return value
    },

    /** Everything up to this cursor has been received; undefined: read everything again. */
    setCursor(at: CurrentAccount, value: string | undefined) {
      if (!isStill(at)) return
      const book = bookOf(at.id)
      const isSaved =
        (value === undefined || !book.unsaved.size) &&
        works(() => storage.saveCursor(at.id, value))
      book.cursor = isSaved ? undefined : { value }
    },
  }
}
