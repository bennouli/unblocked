import { afterEach, describe, expect, test, vi } from "vitest"

import {
  MAX_CHANGES,
  MAX_REQUEST_BYTES,
  MAX_STEPS,
  MAX_TEXT_LENGTH,
} from "@/shared/limits"
import type { Change } from "@/shared/protocol"

import { createDevice } from "./device"
import type { ChangeElsewhere } from "./goal-storage"
import type { Goal } from "./graph"
import { runSync, type SyncServer } from "./sync-run"
import { createTestAccount } from "./test-server"
import {
  createTestBrowser,
  createTestTab,
  type TestBrowser,
} from "./test-storage"

// What lib/sync.test.ts, with its random edits and mishaps, doesn't get to.

const goal = (t: string, root = "g"): Goal => ({
  root,
  nodes: { [root]: { t, n: [], a: true, d: false } },
  doing: null,
  stuck: { blocker: 0, start: 0 },
  at: 1,
})
const ANN = { id: "ann", email: "ann@mail.example" }
const BEN = { id: "ben", email: "ben@mail.example" }

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

/** A page of the app in a browser. */
function open(browser: TestBrowser = createTestBrowser()) {
  const tab = createTestTab(browser)
  const moved: [string, string][] = []
  const device = createDevice(tab.storage, (...ids) => moved.push(ids))
  const isReadable = device.load()
  return {
    browser,
    tab,
    device,
    moved,
    isReadable,
    /** Whoever is signed in. */
    at: () => device.accounts().current!,
    add: (id: string, made: Goal) =>
      device.edit(device.accounts().current!, id, null, made),
    goals: () =>
      Object.fromEntries(
        [...device.entries()].map(([id, entry]) => [id, entry.goal])
      ),
  }
}

function openAs(who: typeof ANN, browser?: TestBrowser) {
  const page = open(browser)
  page.device.signIn(who)
  return page
}

/** A server that keeps the requests it gets. */
function serverOf(account = createTestAccount()) {
  const requests: Change[][] = []
  const reads: (string | undefined)[] = []
  const server: SyncServer = {
    syncGoals: async (_, changes) => {
      requests.push(changes)
      return { ok: true, value: account.sync(changes) }
    },
    readGoals: async (_, since) => {
      reads.push(since)
      const page = account.read(since)
      return page
        ? { ok: true, value: page }
        : { ok: false, why: "cursor-expired" }
    },
  }
  return { account, requests, reads, server }
}

const old = (id: string) => `unblocked:goal:${id}`

describe("a request", () => {
  test("holds as many changes as the server takes, and the rest goes with the next", async () => {
    const page = openAs(ANN)
    for (let i = 0; i < MAX_CHANGES * 2 + 1; i++) page.add(`g${i}`, goal("A"))
    const { server, requests, account } = serverOf()
    expect(await runSync(page.device, server)).toBe("done")
    expect(requests.map((x) => x.length)).toEqual([MAX_CHANGES, MAX_CHANGES, 1])
    expect(account.goals()).toEqual(page.goals())
  })

  test("is no larger than the server takes", async () => {
    const page = openAs(ANN)
    // Of some 250 KB each, most of it in letters of more than one byte.
    const large = (t: string): Goal => {
      const steps = Array.from({ length: 80 }, (_, i) => `s${i}`)
      const { nodes, ...rest } = goal(t)
      const text = "ü".repeat(MAX_TEXT_LENGTH) + t
      return {
        ...rest,
        nodes: Object.fromEntries([
          ["g", { ...nodes.g, n: steps }],
          ...steps.map((id) => [
            id,
            { t: text.slice(-MAX_TEXT_LENGTH), n: [], a: true, d: false },
          ]),
        ]),
      }
    }
    for (let i = 0; i < 30; i++) page.add(`g${i}`, large(`${i}`))
    const { server, requests, account } = serverOf()
    await runSync(page.device, server)
    expect(Object.keys(account.goals())).toHaveLength(30)
    const sizes = requests.map(
      (changes) => new Blob([JSON.stringify({ changes })]).size
    )
    expect(Math.max(...sizes)).toBeLessThanOrEqual(MAX_REQUEST_BYTES)
    // As full as they can be.
    const [first] = sizes
    expect(first + first / requests[0].length).toBeGreaterThan(
      MAX_REQUEST_BYTES
    )
  })

  test("is measured to the byte", () => {
    // Ids of one length.
    vi.spyOn(Math, "random").mockReturnValue(0.123456789)
    const page = openAs(ANN)
    const steps = Array.from({ length: 200 }, (_, i) => `s${i}`)
    /** A goal with this many letters in its steps. */
    const filler = (letters: number): Goal => {
      const { nodes, ...rest } = goal("")
      const text = (i: number) =>
        "x".repeat(Math.min(1000, Math.max(0, letters - i * 1000)))
      return {
        ...rest,
        nodes: Object.fromEntries([
          ["g", { ...nodes.g, n: steps }],
          ...steps.map((id, i) => [id, { ...nodes.g, t: text(i) }]),
        ]),
      }
    }
    const send = () => page.device.outbox(page.at(), new Set())
    const sizeOf = (changes: Change[]) => JSON.stringify({ changes }).length
    for (let i = 0; i < 13; i++) page.add(`g${i}`, filler(150_000))
    page.add("last", filler(0))
    const letters = MAX_REQUEST_BYTES - sizeOf(send())
    expect(letters).toBeGreaterThan(0)
    for (const over of [-1, 0, 1, 2, 3]) {
      page.device.remove(ANN.id)
      page.device.signIn(ANN)
      for (let i = 0; i < 13; i++) page.add(`g${i}`, filler(150_000))
      page.add("last", filler(letters + over))
      const changes = send()
      // One comma is counted too many.
      expect(changes).toHaveLength(over < 0 ? 14 : 13)
      expect(sizeOf(changes)).toBeLessThanOrEqual(MAX_REQUEST_BYTES)
    }
  })

  test("doesn't repeat what was refused, and leaves out what would be", async () => {
    const page = openAs(ANN)
    const { root, nodes, ...rest } = goal("Too large")
    const steps = Array.from({ length: MAX_STEPS }, (_, i) => `s${i}`)
    const tooLarge = {
      ...rest,
      root,
      nodes: Object.fromEntries([
        ["g", { ...nodes.g, n: steps.slice(0, 200) }],
        ...steps.map((id, i) => [
          id,
          {
            t: "",
            n: i < 100 ? steps.slice(200 + i * 8, 208 + i * 8) : [],
            a: true,
            d: false,
          },
        ]),
      ]),
    }
    page.add("large", tooLarge)
    page.add("full", goal("No room"))
    const { server, requests, reads } = serverOf()
    server.syncGoals = async (_, changes) => {
      requests.push(changes)
      return {
        ok: true,
        value: changes.map(({ id }) => ({
          id,
          status: "refused",
          reason: "account-full",
          retry: true,
        })),
      }
    }
    // There may be room later.
    expect(await runSync(page.device, server)).toBe("retry")
    expect(requests).toMatchObject([[{ goalId: "full" }]])
    expect(page.device.entries().get("large")!.unsent!.refused).toEqual({
      reason: "too-large",
      retry: false,
    })
    await runSync(page.device, server)
    expect(requests).toHaveLength(2)
    expect(reads).toEqual([undefined, "0"])
    expect(page.device.unsentOf(ANN.id)).toBe(2)
  })
})

describe("a run that can't go on", () => {
  test("still receives when only sending fails", async () => {
    const page = openAs(ANN)
    page.add("mine", goal("Mine"))
    const { account, server } = serverOf()
    account.save("theirs", goal("Theirs"))
    server.syncGoals = async () => ({ ok: false, why: "failed" })
    expect(await runSync(page.device, server)).toBe("retry")
    expect(page.goals()).toEqual({
      mine: goal("Mine"),
      theirs: goal("Theirs"),
    })
  })

  test("asks no more without a network", async () => {
    const page = openAs(ANN)
    page.add("mine", goal("Mine"))
    const { server, reads } = serverOf()
    server.syncGoals = async () => ({ ok: false, why: "no-answer" })
    expect(await runSync(page.device, server)).toBe("retry")
    expect(reads).toEqual([])
  })

  test("notes that the session is over, keeps everything, and doesn't ask again", async () => {
    const page = openAs(ANN)
    page.add("mine", goal("Mine"))
    const { server, requests } = serverOf()
    const { syncGoals } = server
    server.syncGoals = async () => ({ ok: false, why: "not-signed-in" })
    const seen: unknown[] = []
    const onStep = () => seen.push(page.at().ended)
    expect(await runSync(page.device, server, onStep)).toBe("done")
    expect(seen.at(-1)).toBe(true)
    expect(open(page.browser).at()).toMatchObject({ ...ANN, ended: true })

    server.syncGoals = syncGoals
    await runSync(page.device, server)
    expect(requests).toEqual([])
    // The same account goes on.
    page.device.signIn(ANN)
    expect(page.at().ended).toBeUndefined()
    await runSync(page.device, server)
    expect(requests).toMatchObject([[{ goalId: "mine" }]])

    server.readGoals = async () => ({ ok: false, why: "not-signed-in" })
    await runSync(page.device, server, onStep)
    expect(seen.at(-1)).toBe(true)
  })

  test("gives up on a server that never knows its own cursor", async () => {
    const page = openAs(ANN)
    const { server, reads } = serverOf()
    server.readGoals = async (_, since) => {
      reads.push(since)
      return { ok: false, why: "cursor-expired" }
    }
    page.device.setCursor(page.at(), "7")
    expect(await runSync(page.device, server)).toBe("retry")
    expect(reads).toEqual(["7", undefined])
  })
})

describe("a run", () => {
  test("shows every step, and goes on from its last cursor", async () => {
    const page = openAs(ANN)
    page.add("mine", goal("Mine"))
    const { account, server, reads } = serverOf(createTestAccount(1))
    account.save("theirs", goal("Theirs"))
    const seen: string[] = []
    await runSync(page.device, server, () => {
      const [mine, theirs] = ["mine", "theirs"].map((id) =>
        page.device.entries().get(id)
      )
      const { sent } = mine?.unsent ?? {}
      const state = `${sent ? "sending" : "sent"}, ${theirs ? "received" : "nothing"}`
      if (seen.at(-1) !== state) seen.push(state)
    })
    expect(seen).toEqual([
      "sending, nothing",
      "sent, nothing",
      "sent, received",
    ])

    page.device.edit(page.at(), "mine", goal("Mine"), goal("New"))
    await runSync(page.device, server)
    expect(reads).toEqual([undefined, "1", "2"])
    expect(await runSync(page.device, server)).toBe("done")
  })

  test("comes back for a goal that was refused for now, among others that weren't", async () => {
    const page = openAs(ANN)
    page.add("a", goal("a"))
    page.add("b", goal("b"))
    page.add("c", goal("c"))
    const { server } = serverOf()
    const answer = (reasons: Record<string, boolean>) =>
      (server.syncGoals = async (_, changes) => ({
        ok: true,
        value: changes.flatMap(({ id, goalId, goal }) =>
          goalId === "c"
            ? [] // The server forgot about it.
            : goalId in reasons
              ? {
                  id,
                  status: "refused" as const,
                  reason: "x",
                  retry: reasons[goalId],
                }
              : { id, status: "ok" as const, version: 1, goal }
        ),
      }))
    answer({ a: true })
    expect(await runSync(page.device, server)).toBe("retry")
    expect(page.device.unsentOf(ANN.id)).toBe(2)
    answer({ a: false })
    expect(await runSync(page.device, server)).toBe("done")
  })

  test("keeps its cursor when reading fails", async () => {
    const page = openAs(ANN)
    const { server } = serverOf()
    page.device.setCursor(page.at(), "5")
    const reads: unknown[] = []
    server.readGoals = async (_, since) => {
      reads.push(since)
      return { ok: false, why: "failed" }
    }
    expect(await runSync(page.device, server)).toBe("retry")
    expect(reads).toEqual(["5"])
    expect(page.device.cursor(page.at())).toBe("5")

    // An expired one goes at once: the page could be closed before everything is read.
    server.readGoals = async (_, since) => ({
      ok: false,
      why: since === undefined ? "no-answer" : "cursor-expired",
    })
    await runSync(page.device, server)
    expect(page.device.cursor(page.at())).toBeUndefined()
  })

  test("doesn't begin when another tab knows that the session is over", async () => {
    const page = openAs(ANN)
    const other = open(page.browser)
    other.device.mark(other.at(), { ended: true })
    const { server, reads } = serverOf()
    expect(await runSync(page.device, server)).toBe("done")
    expect(reads).toEqual([])
  })

  test("doesn't put goals back that another tab removed when signing out, also those that weren't saved", async () => {
    const page = openAs(ANN)
    page.browser.full = true
    page.add("a", goal("a"))
    const at = page.at()
    const { server } = serverOf()
    const { syncGoals } = server
    server.syncGoals = async (...args) => {
      const answer = await syncGoals(...args)
      page.browser.full = false
      open(page.browser).device.remove(ANN.id)
      return answer
    }
    await runSync(page.device, server)
    expect([...page.browser.saved.keys()]).toEqual(["unblocked:accounts"])
    expect(page.device.outbox(at, new Set())).toEqual([])
  })
})

describe("reading from the start", () => {
  test("keeps a goal that another tab sent meanwhile", async () => {
    const page = openAs(ANN)
    page.add("a", goal("a"))
    const { server } = serverOf()
    server.syncGoals = async () => ({ ok: false, why: "failed" })
    const { readGoals } = server
    server.readGoals = async (...args) => {
      const answer = await readGoals(...args)
      const [change] = page.device.outbox(page.at(), new Set())
      const { id } = change
      page.device.settle(
        page.at(),
        [change],
        [{ id, status: "ok", version: 9, goal: goal("a") }]
      )
      return answer
    }
    await runSync(page.device, server)
    expect(page.goals()).toEqual({ a: goal("a") })
  })

  test("drops the goals that don't come, except those with unsent changes", async () => {
    const page = openAs(ANN)
    const first = serverOf()
    for (const id of ["stays", "goes", "edited"])
      first.account.save(id, goal(id))
    await runSync(page.device, first.server)
    page.device.edit(page.at(), "edited", goal("edited"), goal("New"))

    // The server has forgotten everything but one goal, its own cursors included.
    const { account, server, reads } = serverOf(createTestAccount(1))
    account.save("stays", goal("stays"))
    server.syncGoals = async () => ({ ok: false, why: "failed" })
    await runSync(page.device, server)
    expect(reads).toEqual(["3", undefined])
    expect(page.goals()).toEqual({
      stays: goal("stays"),
      edited: goal("New"),
    })
  })

  test("begins again when it was interrupted, or a goal that is gone would stay", async () => {
    const page = openAs(ANN)
    const first = serverOf()
    first.account.save("goes", goal("goes"))
    await runSync(page.device, first.server)

    const { account, server, reads } = serverOf(createTestAccount(1))
    for (const id of ["a", "b"]) account.save(id, goal(id))
    page.device.setCursor(page.at(), undefined)
    const { readGoals } = server
    server.readGoals = async (id, since) =>
      since === undefined
        ? readGoals(id, since)
        : { ok: false, why: "no-answer" }
    expect(await runSync(page.device, server)).toBe("retry")
    expect(Object.keys(page.goals()).sort()).toEqual(["a", "goes"])

    server.readGoals = readGoals
    const next = open(page.browser)
    expect(await runSync(next.device, server)).toBe("done")
    expect(Object.keys(next.goals()).sort()).toEqual(["a", "b"])
    expect(reads).toEqual([undefined, undefined, "1"])
    await runSync(next.device, server)
    expect(reads.at(-1)).toBe("2")
  })
})

describe("two goals under one id", () => {
  test("both stay, wherever the page is closed in the middle of it", async () => {
    for (let writes = 0; writes < 9; writes++) {
      const page = openAs(ANN)
      const { account, server } = serverOf()
      await runSync(page.device, server)
      page.add("x", goal("Mine", "mine"))
      account.save("x", goal("Theirs", "theirs"))
      // The server's goal comes first, and is passed over.
      const { syncGoals } = server
      server.syncGoals = async () => ({ ok: false, why: "failed" })
      await runSync(page.device, server)
      server.syncGoals = syncGoals

      page.tab.writesLeft = writes
      await runSync(page.device, {
        ...server,
        // Whoever is gone doesn't ask any more.
        syncGoals: async (...args) =>
          page.tab.isGone()
            ? { ok: false, why: "no-answer" }
            : syncGoals(...args),
      })
      const next = open(page.browser)
      expect(await runSync(next.device, server)).toBe("done")
      await runSync(next.device, server)
      const texts = Object.values(account.goals())
        .map(({ root, nodes }) => nodes[root].t)
        .sort()
      expect(texts, `after ${writes} writes`).toEqual(["Mine", "Theirs"])
      expect(next.goals()).toEqual(account.goals())
    }
  })

  test("what was done to the new one stays when the old one is refused again", async () => {
    const page = openAs(ANN)
    page.add("x", goal("Mine", "mine"))
    const { account, server } = serverOf()
    account.save("x", goal("Theirs", "theirs"))
    // The new goal, and then nothing more.
    const at = page.at()
    const [change] = page.device.outbox(at, new Set())
    page.tab.writesLeft = 1
    const answers = account.sync([change])
    page.device.settle(at, [change], answers)

    const next = open(page.browser)
    expect(Object.keys(next.goals()).sort()).toEqual([change.id, "x"].sort())
    const edit = goal("Edited", "mine")
    next.device.edit(next.at(), change.id, goal("Mine", "mine"), edit)
    await runSync(next.device, server)
    expect(account.goals()).toEqual({
      x: goal("Theirs", "theirs"),
      [change.id]: edit,
    })
    expect(next.goals()).toEqual(account.goals())
  })

  test("the page is told where its goal went", async () => {
    const page = openAs(ANN)
    page.add("x", goal("Mine", "mine"))
    const { account, server } = serverOf()
    account.save("x", goal("Theirs", "theirs"))
    await runSync(page.device, server)
    const [[from, to]] = page.moved
    expect(from).toBe("x")
    expect(page.goals()).toEqual({
      x: goal("Theirs", "theirs"),
      [to]: goal("Mine", "mine"),
    })
  })
})

describe("goals from before there were accounts", () => {
  const withOld = (...ids: string[]) => {
    const browser = createTestBrowser()
    for (const id of ids) browser.saved.set(old(id), JSON.stringify(goal(id)))
    return browser
  }

  test("go to the first account alone, and leave their old place once it has them", async () => {
    const browser = withOld("a", "b")
    const page = openAs(ANN, browser)
    expect(page.goals()).toEqual({ a: goal("a"), b: goal("b") })
    expect(browser.saved.has(old("a"))).toBe(true)

    page.device.mark(page.at(), { ended: true })
    page.device.signIn(BEN)
    expect(page.goals()).toEqual({})
    page.device.signIn(ANN)
    const { account, server } = serverOf()
    await runSync(page.device, server)
    expect(Object.keys(account.goals())).toEqual(["a", "b"])
    expect([browser.saved.has(old("a")), browser.saved.has(old("b"))]).toEqual([
      false,
      false,
    ])
  })

  test("stay in their old place while the server refuses them", async () => {
    const browser = withOld("a")
    const page = openAs(ANN, browser)
    const { server } = serverOf()
    server.syncGoals = async (_, [{ id }]) => ({
      ok: true,
      value: [{ id, status: "refused", reason: "invalid", retry: false }],
    })
    await runSync(page.device, server)
    expect(browser.saved.has(old("a"))).toBe(true)
    expect(open(browser).goals()).toEqual({ a: goal("a") })
  })

  test("are not taken a second time when they had to move, or when they were deleted", async () => {
    const browser = withOld("a", "b")
    const page = openAs(ANN, browser)
    page.device.edit(page.at(), "b", goal("b"), null)
    expect(browser.saved.has(old("b"))).toBe(false)
    const { account, server } = serverOf()
    account.save("a", goal("Theirs", "theirs"))
    const { syncGoals } = server
    // Only the first request gets through.
    const { readGoals } = server
    server.syncGoals = async (...args) => {
      server.syncGoals = async () => ({ ok: false, why: "no-answer" })
      return syncGoals(...args)
    }
    await runSync(page.device, server)
    const next = open(browser)
    expect(Object.values(next.goals())).toEqual([goal("a")])
    await runSync(next.device, { syncGoals, readGoals })
    expect(browser.saved.has(old("a"))).toBe(false)
    expect(Object.keys(account.goals())).toHaveLength(2)
  })

  test("belong to the account that took them until that is removed", () => {
    const browser = withOld("a")
    const page = openAs(ANN, browser)
    page.device.signIn(BEN)
    page.device.remove(BEN.id)
    expect(page.device.accounts()).toEqual({
      current: null,
      parked: [ANN],
      old: ANN.id,
    })
    page.device.signIn(BEN)
    expect(page.goals()).toEqual({})
    // Also by a page that never had them open.
    const next = open(browser)
    next.device.remove(ANN.id)
    expect(browser.saved.has(old("a"))).toBe(false)
    expect(next.device.accounts()).not.toHaveProperty("old")

    // A tab with the old app saves one: it is for whoever signs in next.
    browser.saved.set(old("b"), JSON.stringify(goal("b")))
    const { size } = browser.saved
    next.device.load()
    expect(next.goals()).toEqual({})
    expect(browser.saved.size).toBe(size)
    next.device.remove(BEN.id)
    next.device.remove(BEN.id)
    next.device.signIn(BEN)
    expect(next.goals()).toEqual({ b: goal("b") })
  })

  test("that didn't fit into the account's place are removed with it as well", () => {
    const browser = withOld("a")
    const page = open(browser)
    browser.full = true
    page.device.signIn(ANN)
    page.add("b", goal("b"))
    expect(Object.keys(page.goals()).sort()).toEqual(["a", "b"])
    page.device.remove(ANN.id)
    expect(browser.saved.has(old("a"))).toBe(false)
    page.device.signIn(ANN)
    expect(page.goals()).toEqual({})
  })

  test("are cleaned up, and one that can't be read is left alone", () => {
    const browser = withOld()
    const untidy = { ...goal("a"), doing: "gone" }
    browser.saved.set(old("a"), JSON.stringify(untidy))
    browser.saved.set(old("b"), "{")
    browser.saved.set(old("c"), `{"nodes":{}}`)
    const page = openAs(ANN, browser)
    expect(page.goals()).toEqual({ a: goal("a") })
    page.device.remove(ANN.id)
    expect([...browser.saved.keys()].sort()).toEqual([
      "unblocked:accounts",
      old("b"),
      old("c"),
    ])
  })

  test("saved again by a tab with the old app are added to what the account has", async () => {
    const browser = withOld("a")
    const { account, server } = serverOf()
    await runSync(openAs(ANN, browser).device, server)
    browser.saved.set(
      old("a"),
      JSON.stringify({
        ...goal("a"),
        nodes: {
          g: { t: "a", n: ["s"], a: true, d: false },
          s: { t: "New", n: [], a: true, d: false },
        },
      })
    )
    const page = open(browser)
    await runSync(page.device, server)
    expect(Object.keys(account.goals())).toEqual(["a"])
    expect(account.goals().a.nodes.s.t).toBe("New")
    expect(browser.saved.has(old("a"))).toBe(false)
  })
})

describe("signing out", () => {
  test("leaves nothing of the goals, and touches nothing else", () => {
    const browser = createTestBrowser()
    browser.saved.set(old("a"), JSON.stringify(goal("a")))
    browser.saved.set("something else", "1")
    const page = openAs(ANN, browser)
    page.add("mine", goal("Mine"))
    page.device.setCursor(page.at(), "5")
    page.device.remove(ANN.id)
    expect(page.device.accounts()).toEqual({ current: null, parked: [] })
    expect(page.goals()).toEqual({})
    expect([...browser.saved.keys()].sort()).toEqual([
      "something else",
      "unblocked:accounts",
    ])
  })

  test("goes on where it was interrupted, and never leaves a cursor without its goals", () => {
    for (let writes = 0; writes < 8; writes++) {
      const browser = createTestBrowser()
      browser.saved.set(old("a"), JSON.stringify(goal("a")))
      const page = openAs(ANN, browser)
      page.add("b", goal("b"))
      page.device.setCursor(page.at(), "5")
      page.device.mark(page.at(), { leaving: true })
      page.tab.writesLeft = writes
      page.device.remove(ANN.id)

      const next = open(browser)
      if (next.at()) {
        // Nothing is sent or edited meanwhile, and the old goals aren't taken again.
        expect(next.device.begin()).toBeNull()
        const { size } = next.device.entries()
        if (size < 2) expect(next.device.cursor(next.at())).toBeUndefined()
        next.device.remove(ANN.id)
      }
      expect([...browser.saved.keys()]).toEqual(["unblocked:accounts"])
    }
  })

  test("in another tab ends every step of this one", async () => {
    const browser = createTestBrowser()
    const page = openAs(ANN, browser)
    const at = page.at()
    page.add("a", goal("a"))
    const { account, server } = serverOf()
    account.save("b", goal("b"))
    const { syncGoals } = server
    const steps: string[] = []
    const run = runSync(
      page.device,
      {
        ...server,
        syncGoals: async (...args) => {
          const answer = await syncGoals(...args)
          open(browser).device.remove(ANN.id)
          return answer
        },
      },
      () => steps.push("")
    )
    expect(await run).toBe("done")
    page.device.receive(at, "b", goal("b"))
    page.device.setCursor(at, "9")
    page.device.mark(at, { ended: true })
    expect(page.device.edit(at, "c", null, goal("c"))).toBe(false)
    expect(page.device.accounts()).toEqual({ current: null, parked: [] })
    expect(page.device.outbox(at, new Set())).toEqual([])
    expect([...browser.saved.keys()]).toEqual(["unblocked:accounts"])
  })

  test("and in again is a new beginning: a run from before does nothing to it", () => {
    const page = openAs(ANN)
    const before = page.at()
    page.device.remove(ANN.id)
    page.device.signIn(ANN)
    page.device.setCursor(before, "9")
    page.device.receive(before, "a", goal("a"))
    expect(page.device.cursor(page.at())).toBeUndefined()
    expect(page.goals()).toEqual({})
  })
})

describe("somebody else signing in", () => {
  test("gets nothing of the goals that are here, and those wait", async () => {
    const page = openAs(ANN)
    page.add("a", goal("Ann's"))
    page.device.setCursor(page.at(), "5")
    page.device.mark(page.at(), { ended: true })
    page.device.signIn(BEN)
    expect(page.device.accounts().parked).toEqual([ANN])
    expect(page.goals()).toEqual({})
    const { account, server } = serverOf()
    await runSync(page.device, server)
    expect(account.goals()).toEqual({})
    page.add("b", goal("Ben's"))

    const next = open(page.browser)
    expect(next.device.unsentOf(ANN.id)).toBe(1)
    next.device.mark(next.at(), { ended: true })
    next.device.signIn(ANN)
    expect(next.goals()).toEqual({ a: goal("Ann's") })
    expect(next.device.cursor(next.at())).toBe("5")
    expect(next.device.accounts().parked).toEqual([BEN])

    // Whoever is not signed in can be removed as well.
    next.device.remove(BEN.id)
    expect(next.device.accounts()).toMatchObject({ current: ANN, parked: [] })
    expect(next.goals()).toEqual({ a: goal("Ann's") })
    expect([...page.browser.saved.keys()].join()).not.toContain("ben")
  })
})

describe("several accounts on one device", () => {
  test("each stays until it is removed, whichever tab it came from", () => {
    const page = openAs(ANN)
    const other = open(page.browser)
    other.device.signIn(BEN)
    const cem = { id: "cem", email: "cem@mail.example" }
    page.device.signIn(cem)
    expect(page.device.accounts().parked).toEqual([ANN, BEN])
    // The other tab hasn't heard of the third.
    other.device.remove(ANN.id)
    expect(page.at().id).toBe(cem.id)
    expect(open(page.browser).device.accounts()).toMatchObject({
      current: cem,
      parked: [BEN],
    })
  })

  test("only what is unsent counts as that, saved or not", async () => {
    const page = openAs(ANN)
    page.add("a", goal("a"))
    await runSync(page.device, serverOf().server)
    page.add("b", goal("b"))
    expect(page.device.edit(page.at(), "c", null, goal("c"))).toBe(true)
    page.browser.full = true
    page.add("d", goal("d"))
    expect(page.device.unsentOf(ANN.id)).toBe(3)
    page.browser.full = false
    page.device.signIn(BEN)
    page.device.remove(BEN.id)
    expect(open(page.browser).device.unsentOf(ANN.id)).toBe(2)
  })
})

describe("storage that doesn't work", () => {
  test("holds a goal back, and the cursor waits for it", () => {
    const page = openAs(ANN)
    page.device.setCursor(page.at(), "4")
    page.browser.full = true
    page.device.receive(page.at(), "a", goal("a"))
    // Room for a cursor, but not for the goal.
    page.browser.full = false
    page.device.setCursor(page.at(), "5")
    expect(page.device.cursor(page.at())).toBe("5")
    expect(open(page.browser).device.cursor(page.at())).toBe("4")
    page.device.setCursor(page.at(), undefined)
    expect(page.device.cursor(page.at())).toBeUndefined()
    expect(open(page.browser).device.cursor(page.at())).toBeUndefined()
    page.device.receive(page.at(), "b", goal("b"))
    page.device.setCursor(page.at(), "6")
    const next = open(page.browser)
    expect(next.device.cursor(next.at())).toBe("6")
    expect(Object.keys(next.goals()).sort()).toEqual(["a", "b"])
  })

  test("a deletion that couldn't be saved holds for this page", () => {
    const page = openAs(ANN)
    page.device.receive(page.at(), "a", goal("a"))
    page.device.setCursor(page.at(), "4")
    page.add("b", goal("b"))
    page.browser.blocked = true
    page.device.receive(page.at(), "a", null)
    page.device.edit(page.at(), "b", goal("b"), null)
    expect(page.goals()).toEqual({})
    // Nothing that only this device has is lost.
    expect(page.device.hasUnsaved()).toBe(false)
    page.browser.blocked = false
    page.device.load()
    expect(page.goals()).toEqual({})

    // Another tab saved it since. The server will say again that it is gone.
    page.device.setCursor(page.at(), "6")
    page.device.refresh(ANN.id, "a")
    expect(page.goals()).toEqual({ a: goal("a") })
    expect(page.device.cursor(page.at())).toBe("4")
  })

  test("keeps everything in the page as long as that is open", async () => {
    const browser = createTestBrowser()
    browser.blocked = true
    const page = open(browser)
    expect(page.isReadable).toBe(false)
    expect(page.device.hasUnsaved()).toBe(false)
    expect(page.device.accounts()).toEqual({ current: null, parked: [] })
    page.device.signIn(ANN)
    page.add("a", goal("a"))
    expect(page.device.hasUnsaved()).toBe(true)
    const { account, server } = serverOf()
    account.save("b", goal("b"))
    expect(await runSync(page.device, server)).toBe("done")
    expect(account.goals()).toEqual({ a: goal("a"), b: goal("b") })
    expect(page.goals()).toEqual(account.goals())
    // What the server has is not lost with the page.
    expect(page.device.hasUnsaved()).toBe(false)
    expect(page.device.cursor(page.at())).toBe("2")
    page.device.load()
    expect(page.goals()).toEqual(account.goals())
  })

  test("saves later what it couldn't at first, and no cursor before that", async () => {
    const page = openAs(ANN)
    const { account, server } = serverOf()
    account.save("a", goal("a"))
    page.browser.full = true
    await runSync(page.device, server)
    page.add("b", goal("b"))
    expect(page.device.hasUnsaved()).toBe(true)
    expect(page.device.cursor(page.at())).toBe("1")
    const before = open(page.browser)
    expect(before.goals()).toEqual({})
    expect(before.device.cursor(before.at())).toBeUndefined()

    page.browser.full = false
    page.add("c", goal("c"))
    expect(page.device.hasUnsaved()).toBe(false)
    expect(Object.keys(open(page.browser).goals()).sort()).toEqual([
      "a",
      "b",
      "c",
    ])
  })

  test("a small goal is saved also when a large one didn't fit", () => {
    const page = openAs(ANN)
    page.browser.full = true
    page.add("large", goal("x".repeat(500)))
    const { setItem } = localStorage
    // Room for a little.
    localStorage.setItem = (key, value) => {
      page.browser.full = value.length > 400
      setItem(key, value)
    }
    page.add("small", goal("Small"))
    expect(Object.keys(open(page.browser).goals())).toEqual(["small"])
    expect(page.device.hasUnsaved()).toBe(true)
  })

  test("what another tab saved gives way to what this one couldn't save, but not to old news", () => {
    const browser = createTestBrowser()
    const page = openAs(ANN, browser)
    page.add("mine", goal("Mine"))
    page.device.receive(page.at(), "theirs", goal("Theirs"))
    browser.full = true
    page.device.edit(page.at(), "mine", goal("Mine"), goal("Mine, and longer"))
    page.device.receive(page.at(), "theirs", goal("Theirs, and longer"))
    browser.full = false

    const other = open(browser)
    for (const id of ["mine", "theirs"]) {
      const { goal: before } = other.device.entries().get(id)!
      other.device.edit(other.at(), id, before, goal("Other"))
      page.device.refresh(ANN.id, id)
    }
    expect(page.goals()).toEqual({
      mine: goal("Mine, and longer"),
      theirs: goal("Other"),
    })
  })
})

describe("another tab", () => {
  test("tells what it changed", () => {
    const { tab, browser } = openAs(ANN)
    let listener: (e: { key: string | null }) => void = () => {}
    const removeEventListener = vi.fn()
    vi.stubGlobal("window", {
      addEventListener: (_: string, l: typeof listener) => (listener = l),
      removeEventListener,
    })
    const heard: ChangeElsewhere[] = []
    const stop = tab.storage.onChangedElsewhere((x) => heard.push(x))

    const other = open(browser)
    other.add("x", goal("x"))
    other.device.setCursor(other.at(), "1")
    other.device.mark(other.at(), { ended: true })
    for (const key of other.tab.changed) listener({ key })
    listener({ key: "something else" })
    listener({ key: null })
    expect(heard).toEqual([
      { what: "goal", account: ANN.id, id: "x" },
      { what: "accounts" },
      { what: "accounts" },
    ])
    stop()
    expect(removeEventListener).toHaveBeenCalledWith("storage", listener)
  })

  test("saved a goal that this one hasn't heard of when the server names it", () => {
    const page = openAs(ANN)
    const other = open(page.browser)
    other.add("x", goal("x"))
    page.device.receive(page.at(), "x", goal("Theirs"))
    expect(page.goals()).toEqual({ x: goal("x") })
  })

  test("deleted a goal, or saved one", () => {
    const browser = createTestBrowser()
    const page = openAs(ANN, browser)
    const other = open(browser)
    other.device.receive(other.at(), "x", goal("x"))
    page.device.refresh(ANN.id, "x")
    expect(page.goals()).toEqual({ x: goal("x") })
    other.device.receive(other.at(), "x", null)
    page.device.refresh(ANN.id, "x")
    expect(page.goals()).toEqual({})
  })
})

test("what is saved and can't be read is left alone", () => {
  const browser = createTestBrowser()
  browser.saved.set("unblocked:accounts", "nonsense")
  const page = openAs(ANN, browser)
  page.add("a", goal("a"))
  const key = [...browser.saved.keys()].find((x) => x.endsWith(":goal:a"))!
  const broken = [
    "{",
    "[]",
    `{"goal":{}}`,
    `{"goal":null,"unsent":{"base":{}}}`,
    `{"goal":null,"unsent":{"base":null,"sent":{"id":"c","goal":{}}}}`,
  ]
  broken.forEach((text, i) =>
    browser.saved.set(key.replace(/a$/, `b${i}`), text)
  )
  const { size } = browser.saved
  expect(open(browser).goals()).toEqual({ a: goal("a") })
  expect(browser.saved.size).toBe(size)
})
