import { createScheduledController } from "cloudflare:test"
import { env } from "cloudflare:workers"
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"

import { DELETION_DAYS, PAGE_GOALS } from "../shared/limits"
import { type GoalsPage } from "../shared/protocol"
import { cleanUp } from "./cleanup"
import worker from "./index"
import { breakable, count } from "./test/database"
import { change, goal } from "./test/goals"
import { newAddress, server, signIn, type Client } from "./test/server"
import { terminal } from "./test/terminal"

const MINUTE = 60 * 1000
const DAY = 24 * 60 * MINUTE
const KEPT = DELETION_DAYS * DAY

// Every test has some years of its own, so that it finds nothing left by the one before.
let start = new Date("2030-01-01T03:00:00Z").getTime()
beforeEach(async () => {
  start += 1000 * DAY
  vi.useFakeTimers({ toFake: ["Date"], now: start })
  for (const table of ['"user"', "verification", "rateLimit"])
    await env.DB.prepare(`DELETE FROM ${table}`).run()
})
afterEach(() => void vi.useRealTimers())

/** Cleans up, with sessions that go on: in between, their users would have been there. */
async function tidy(now: number, ...portions: number[]) {
  await env.DB.prepare(
    "UPDATE session SET expiresAt = '9999-01-01T00:00:00.000Z'"
  ).run()
  await cleanUp(env.DB, now, ...portions)
}

const read = async (client: Client, since?: string) => {
  const answer = await client.goals(since)
  return answer.status === 200
    ? await answer.json<GoalsPage>()
    : [answer.status, await answer.json()]
}
const expired = [410, { error: "cursor-expired" }]

describe("a deletion mark", () => {
  /** An account with a goal that stays and one that was deleted, at the time returned. */
  async function deleted() {
    const client = await signIn(server())
    const made = goal("A")
    await client.sync(change("a", null, made), change("b", null, made))
    await client.sync(change("a", made, null))
    return { client, made, at: Date.now() }
  }

  test(`is kept ${DELETION_DAYS} days, and an older cursor is expired after that`, async () => {
    const { client, made, at } = await deleted()
    await tidy(at + KEPT)
    expect(await read(client, "2")).toMatchObject({
      goals: [{ id: "a", version: 3, goal: null }],
    })

    await tidy(at + KEPT + 1)
    for (const since of ["1", "2"])
      expect(await read(client, since)).toEqual(expired)
    // Who has seen the deletion goes on, and so does who starts over.
    expect(await read(client, "3")).toMatchObject({ goals: [], cursor: "3" })
    expect(await read(client)).toEqual({
      goals: [{ id: "b", version: 2, goal: made }],
      cursor: "3",
      more: false,
    })
    // Nothing takes its version again.
    expect(await client.sync(change("a", null, made))).toMatchObject([
      { version: 4 },
    ])
  })

  test("of a goal that came back is none", async () => {
    const { client, made, at } = await deleted()
    await client.sync(change("a", null, made))
    await tidy(at + 2 * KEPT)
    expect(await read(client, "2")).toMatchObject({
      goals: [{ id: "a", version: 4, goal: made }],
    })
  })

  test("that was purged long ago doesn't keep a new device from reading page after page", async () => {
    const client = await signIn(server())
    const changes = Array.from({ length: PAGE_GOALS }, (_, i) =>
      change(`g${i}`, null, goal(`${i}`))
    )
    await client.sync(...changes)
    await client.sync(
      ...["x", "y", "z"].map((id) => change(id, null, goal(id)))
    )
    await client.sync(change("y", goal("y"), null))
    await tidy(Date.now() + KEPT + 1)

    const first = (await read(client)) as GoalsPage
    expect(first).toMatchObject({ more: true })
    const second = (await read(client, first.cursor)) as GoalsPage
    expect(second.goals.map(({ id }) => id)).toEqual(["x", "z"])
    expect(second.more).toBe(false)

    // But one that is purged while it reads does: it may have the goal already.
    await client.sync(change("g0", goal("0"), null))
    await client.sync(change("z", goal("z"), null))
    await tidy(Date.now() + KEPT + 1)
    expect(await read(client, first.cursor)).toEqual(expired)
    expect(await read(client, second.cursor)).toEqual(expired)
  })

  test("is purged with others, of this account and of another", async () => {
    const accounts = [await deleted(), await deleted()]
    const { at, made } = accounts[1]
    for (const { client } of accounts)
      await client.sync(change("b", made, null))
    await tidy(at + KEPT + 1)
    for (const { client } of accounts) {
      expect(await read(client, "3")).toEqual(expired)
      expect(await read(client, "4")).toMatchObject({ goals: [] })
    }
  })

  test("from a clock that was behind is purged first, and the cursors before it stay expired", async () => {
    const { client, made, at } = await deleted()
    vi.setSystemTime(at - DAY)
    await client.sync(change("b", made, null))
    for (const later of [0, DAY]) {
      await tidy(at - DAY + KEPT + 1 + later)
      expect(await read(client, "3")).toEqual(expired)
    }
  })

  test("makes no other account's cursor expire", async () => {
    const { at } = await deleted()
    const other = await signIn(server())
    await other.sync(...["a", "b"].map((id) => change(id, null, goal())))
    await tidy(at + KEPT + MINUTE)
    expect(await read(other, "1")).toMatchObject({ goals: [{ id: "b" }] })
  })
})

test(`a change is remembered for ${DELETION_DAYS} days`, async () => {
  const client = await signIn(server())
  const [a, b] = [goal("A"), goal("B")]
  const first = change("a", null, a)
  await client.sync(first)
  await client.sync(change("a", a, b))
  const at = Date.now()
  await tidy(at + KEPT)
  expect(await client.sync(first)).toMatchObject([{ version: 2, goal: b }])
  await tidy(at + KEPT + 1)
  expect(await client.sync(first)).toMatchObject([{ version: 3 }])
})

test("a change that is still remembered when its goal's mark isn't is answered all the same", async () => {
  const client = await signIn(server())
  const gone = change("a", goal(), null)
  await client.sync(gone)
  await env.DB.prepare("DELETE FROM goal").run()
  expect(await client.sync(gone)).toEqual([
    { id: gone.id, status: "ok", version: 1, goal: null },
  ])
})

test("a session goes when it has run out", async () => {
  const client = await signIn(server())
  const answer = await client.get("/api/auth/get-session")
  const { session } = await answer.json<{ session: { expiresAt: string } }>()
  const ends = new Date(session.expiresAt).getTime()
  await cleanUp(env.DB, ends)
  expect(await count("session")).toBe(1)
  await cleanUp(env.DB, ends + 1)
  expect(await count("session")).toBe(0)
  expect(await count(`"user"`)).toBe(1)
})

test("a code goes when it has run out, and what the limits count after a day", async () => {
  const on = server()
  const email = newAddress()
  await on.browser().askForCode(email)
  const left = async () => [
    await count("verification"),
    await count("codeRequest"),
    await count("rateLimit"),
  ]
  await cleanUp(env.DB, start + 5 * MINUTE - 1000)
  expect(await left()).toEqual([1, 1, 1])
  await cleanUp(env.DB, start + 5 * MINUTE + 1000)
  expect(await left()).toEqual([0, 1, 1])
  await cleanUp(env.DB, start + DAY)
  expect(await left()).toEqual([0, 1, 1])
  await cleanUp(env.DB, start + DAY + 1000)
  expect(await left()).toEqual([0, 0, 0])
})

test("rows go in portions, oldest first, and only so many a day", async () => {
  const clients = [await signIn(server()), await signIn(server())]
  for (const client of clients)
    for (const id of ["a", "b", "c"]) {
      vi.setSystemTime(Date.now() + MINUTE)
      await client.sync(change(id, null, null))
    }
  const left = async () => [await count("goal"), await count("appliedChange")]
  const later = Date.now() + KEPT + 1
  await tidy(later, 2, 2)
  expect(await left()).toEqual([2, 2])
  // The watermark follows what is gone.
  expect(await read(clients[0], "2")).toEqual(expired)
  expect(await read(clients[1], "1")).toMatchObject({
    goals: [{ id: "b" }, { id: "c" }],
  })
  await tidy(later, 2, 2)
  expect(await left()).toEqual([0, 0])
  expect(await read(clients[1], "1")).toEqual(expired)
})

test("a day with little to clean up takes few queries", async () => {
  const { DB, beforeBatch } = breakable()
  let batches = 0
  beforeBatch(async () => void batches++)
  await cleanUp(DB, start)
  expect(batches).toBeLessThan(10)
})

test("the cron cleans up as of the time it was set for", async () => {
  const client = await signIn(server())
  await client.sync(change("a", null, null))
  const at = Date.now()
  const run = (scheduledTime: number) =>
    worker.scheduled(createScheduledController({ scheduledTime }), env)
  await run(at + KEPT)
  expect(await count("goal")).toBe(1)
  await run(at + KEPT + 1)
  expect(await count("goal")).toBe(0)
})

test("a part that fails keeps no other from being done, and the log doesn't repeat why", async () => {
  terminal()
  const client = await signIn(server())
  await client.sync(change("a", null, null))
  const { DB, failOn } = breakable()
  failOn("FROM session", new Error("someone@mail.example"))
  const run = cleanUp(DB, start + 2 * KEPT)
  await expect(run).rejects.toThrow(/^The cleanup failed$/)
  const failure = await run.catch((error: Error) => error)
  expect(String((failure as Error).cause)).toBe("undefined")
  expect(await count("session")).toBe(1)
  expect(await count("goal")).toBe(0)
  expect(await count("appliedChange")).toBe(0)
})
