import { env } from "cloudflare:workers"
import { afterEach, expect, test, vi } from "vitest"

import { breakable, count } from "./test/database"
import { change, goal } from "./test/goals"
import {
  newAddress,
  server,
  signIn,
  type Client,
  type Server,
} from "./test/server"
import { terminal } from "./test/terminal"

const DAY = 24 * 60 * 60 * 1000

afterEach(() => void vi.useRealTimers())

/** The tables with rows of an account. */
const OWNED = ["session", "account", "goalAccount", "goal", "appliedChange"]

/** An account with something in every table, also what only a sign-in with Apple would leave. */
async function fullAccount(on: Server, client: Client) {
  const email = newAddress()
  await signIn(on, client, email)
  await client.sync(change("a", null, goal("A")), change("b", null, goal("B")))
  await client.sync(change("b", goal("B"), null))
  const { id } = (await client.user())!
  await env.DB.prepare(
    "INSERT INTO account (id, accountId, providerId, userId, createdAt, updatedAt) VALUES (?1, 'x', 'apple', ?1, '', '')"
  )
    .bind(id)
    .run()
  // A code that nobody enters.
  await on.browser().askForCode(email)
  const unused = await on.codeFor(email)
  const rows = async () => {
    const counts = [
      await count(`"user" WHERE id = ?1`, id),
      await count("codeRequest WHERE email = ?1", email),
      await count("verification WHERE identifier LIKE '%' || ?1", email),
    ]
    for (const table of OWNED)
      counts.push(await count(`${table} WHERE userId = ?1`, id))
    return counts
  }
  return { id, email, unused, rows }
}

test.each(["browser", "phone"] as const)(
  "a %s deletes its account with everything in it, and no other",
  async (kind) => {
    const on = server()
    const client = on[kind]()
    const { id, email, unused, rows } = await fullAccount(on, client)
    const other = on.browser()
    const others = await fullAccount(on, other)
    const second = await signIn(on, on.phone(), email)
    expect(await rows()).toEqual([1, 3, 0, 2, 1, 1, 2, 3])
    await on.browser().askForCode(email)
    const before = await others.rows()

    const answer = await client.deleteAccount()
    expect(answer.status).toBe(200)
    expect(await answer.json()).toEqual({
      success: true,
      message: "User deleted",
    })
    expect(answer.headers.getSetCookie().length > 0).toBe(kind === "browser")

    expect(await rows()).toEqual([0, 0, 0, 0, 0, 0, 0, 0])
    expect(await others.rows()).toEqual(before)
    expect(await other.user()).toMatchObject({ id: others.id })
    for (const gone of [client, second]) {
      expect((await gone.goals()).status).toBe(401)
      const again = await gone.deleteAccount()
      expect(again.status).toBe(401)
      expect(await again.json()).toMatchObject({ code: "UNAUTHORIZED" })
    }
    const late = await on.browser().enterCode(email, unused)
    expect(late.status).toBe(400)

    // The address starts over.
    const again = await signIn(on, on.browser(), email)
    expect((await again.user())!.id).not.toBe(id)
    expect(await (await again.goals()).json()).toMatchObject({ goals: [] })
  }
)

test("a client that names another account than its own deletes neither", async () => {
  const on = server()
  const [client, other] = [on.browser(), on.browser()]
  const mine = await fullAccount(on, client)
  const theirs = await fullAccount(on, other)
  const before = [await mine.rows(), await theirs.rows()]
  const deleteAs = (id: string) =>
    client.post("/api/auth/delete-user", {}, { "x-account": id })

  const answer = await deleteAs(theirs.id)
  expect(answer.status).toBe(401)
  expect(await answer.json()).toEqual({ error: "not-signed-in" })
  expect([await mine.rows(), await theirs.rows()]).toEqual(before)

  expect((await deleteAs(mine.id)).status).toBe(200)
  expect((await mine.rows())[0]).toBe(0)
  expect(await theirs.rows()).toEqual(before[1])
})

test("deleting an account doesn't give back codes to everybody", async () => {
  const on = server()
  const client = on.browser()
  await fullAccount(on, client)
  const before = await count("codeRequest")
  await client.deleteAccount()
  expect(await count("codeRequest")).toBe(before)
})

test.each(["browser", "phone"] as const)(
  "a %s has to have signed in within 24 hours; using the session doesn't count",
  async (kind) => {
    const start = Date.now()
    vi.useFakeTimers({ toFake: ["Date"], now: start })
    const on = server()
    const client = on[kind]()
    const { email, rows } = await fullAccount(on, client)
    const before = await rows()
    const signedInAt = Date.now()

    vi.setSystemTime(signedInAt + DAY)
    for (const body of [{}, { password: "x" }, { token: "x" }]) {
      const answer = await client.post("/api/auth/delete-user", body)
      expect([400, 404]).toContain(answer.status)
    }
    const answer = await client.deleteAccount()
    expect(answer.status).toBe(400)
    expect(await answer.json()).toMatchObject({ code: "SESSION_EXPIRED" })
    await client.goals()
    expect((await client.deleteAccount()).status).toBe(400)
    expect(await rows()).toEqual(before)

    await signIn(on, client, email)
    vi.setSystemTime(Date.now() + DAY - 1000)
    expect((await client.deleteAccount()).status).toBe(200)
    expect((await rows())[0]).toBe(0)
  }
)

test.each([
  "UPDATE codeRequest",
  "DELETE FROM verification",
  'DELETE FROM "user"',
])("when one step fails (%s), nothing is deleted", async (sql) => {
  terminal()
  const { DB, failOn } = breakable()
  const on = server({ DB })
  const client = on.browser()
  const { rows } = await fullAccount(on, client)
  const before = await rows()
  failOn(sql)
  const answer = await client.deleteAccount()
  expect(answer.status).toBe(500)
  expect(await answer.json()).toEqual({ error: "server-error" })
  expect(await rows()).toEqual(before)
  expect(await client.user()).not.toBeNull()
})
