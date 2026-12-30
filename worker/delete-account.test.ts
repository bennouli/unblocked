import { env } from "cloudflare:workers"
import { afterEach, expect, test, vi } from "vitest"

import {
  APPLE_SETUP,
  fakeApple,
  FROM_APP,
  IOS,
  newPerson,
  viaApple,
  WEB,
} from "./test/apple"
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

/** Somebody who signs in with Apple in one place or both. Gives the client that signed in last. */
async function withApple(
  apple: ReturnType<typeof fakeApple>,
  on: Server,
  ...places: ("web" | "app")[]
) {
  const person = newPerson()
  let client = on.browser()
  for (const place of places)
    if (place === "web") {
      client = on.browser()
      await viaApple(apple, client, person)
    } else {
      client = on.phone()
      await client.post(FROM_APP, await apple.forApp(person))
    }
  return { client, person }
}

const isGone = async (email: string) =>
  (await count(`"user" WHERE email = ?1`, email)) === 0

test.each([
  { places: ["web"], ids: [WEB] },
  { places: ["app"], ids: [IOS] },
  { places: ["web", "app"], ids: [WEB, IOS] },
  { places: ["app", "web"], ids: [WEB, IOS] },
] as const)(
  "deleting an account that signed in with Apple ($places) revokes what Apple gave each app",
  async ({ places, ids }) => {
    const apple = fakeApple()
    const on = server(APPLE_SETUP)
    const written = terminal()
    const others = await withApple(apple, on, "web", "app")
    const { client, person } = await withApple(apple, on, ...places)
    expect((await client.deleteAccount()).status).toBe(200)
    await vi.waitFor(() => expect(apple.revoked).toHaveLength(ids.length))
    expect(apple.revoked.map(({ clientId }) => clientId).sort()).toEqual(
      [...ids].sort()
    )
    for (const { token } of apple.revoked)
      expect(token).toMatch(/^refresh-code-\d+$/)
    expect(await isGone(person.email!)).toBe(true)
    expect(await others.client.user()).not.toBeNull()

    // With Apple it starts over, too.
    const again = on.browser()
    await viaApple(apple, again, person)
    expect(await again.user()).toMatchObject({ email: person.email })
    expect(written()).toEqual([])
  }
)

test("signing in with Apple again is recent enough", async () => {
  const start = Date.now()
  vi.useFakeTimers({ toFake: ["Date"], now: start })
  const apple = fakeApple()
  const on = server(APPLE_SETUP)
  const { client, person } = await withApple(apple, on, "web")
  vi.setSystemTime(start + DAY)
  expect((await client.deleteAccount()).status).toBe(400)
  await viaApple(apple, client, person)
  expect((await client.deleteAccount()).status).toBe(200)
})

test.each<[string, () => Response, number, string]>([
  ["500", () => new Response(null, { status: 500 }), 3, "answered 500"],
  ["429", () => new Response(null, { status: 429 }), 3, "answered 429"],
  [
    "no answer",
    () => {
      throw new Error("refresh-code")
    },
    3,
    "didn't answer",
  ],
  [
    "400",
    () => Response.json({ error: "invalid_client" }, { status: 400 }),
    1,
    "answered 400 invalid_client",
  ],
])(
  "the account goes without Apple, too (%s)",
  async (_, answer, times, what) => {
    const written = terminal()
    const apple = fakeApple()
    const on = server(APPLE_SETUP)
    const { client, person } = await withApple(apple, on, "app")
    apple.says["/auth/revoke"] = answer
    expect((await client.deleteAccount()).status).toBe(200)
    expect(await isGone(person.email!)).toBe(true)
    const tries = () => apple.asked.filter((path) => path === "/auth/revoke")
    await vi.waitFor(() => expect(written()).toHaveLength(times), 8000)
    // No further one.
    await new Promise((resolve) => setTimeout(resolve, 700))
    expect(tries()).toHaveLength(times)
    expect(written()).toEqual(Array(times).fill(`Apple: /auth/revoke ${what}`))
  }
)

test("Apple is asked again when it didn't answer", async () => {
  terminal()
  const apple = fakeApple()
  const { client } = await withApple(apple, server(APPLE_SETUP), "web")
  apple.says["/auth/revoke"] = () => {
    delete apple.says["/auth/revoke"]
    throw new Error("offline")
  }
  await client.deleteAccount()
  await vi.waitFor(() => expect(apple.revoked).toHaveLength(1), 3000)
})

test("a token that can't be used any more doesn't hold up the account", async () => {
  const written = terminal()
  const apple = fakeApple()
  const on = server(APPLE_SETUP)
  const [ann, ben] = [
    await withApple(apple, on, "web"),
    await withApple(apple, on, "web"),
  ]
  // Apple's settings were taken out since.
  const byCode = await signIn(server(), undefined, ann.person.email)
  expect((await byCode.deleteAccount()).status).toBe(200)
  // The server got another secret since.
  const BETTER_AUTH_SECRET = "another-secret-for-the-tests-0123456789"
  const later = server({ ...APPLE_SETUP, BETTER_AUTH_SECRET })
  const again = await signIn(later, undefined, ben.person.email)
  expect((await again.deleteAccount()).status).toBe(200)
  await vi.waitFor(() =>
    expect(written()).toEqual([
      "Apple: not set up, so a token stays valid",
      "Apple: a token can't be read, so it stays valid",
    ])
  )
  expect(await isGone(ann.person.email!)).toBe(true)
  expect(await isGone(ben.person.email!)).toBe(true)
  expect(apple.revoked).toEqual([])
})

test("an account that couldn't be deleted keeps its token at Apple", async () => {
  terminal()
  const apple = fakeApple()
  const { DB, failOn } = breakable()
  const { client } = await withApple(
    apple,
    server({ ...APPLE_SETUP, DB }),
    "web"
  )
  failOn('DELETE FROM "user"')
  expect((await client.deleteAccount()).status).toBe(500)
  await new Promise((resolve) => setTimeout(resolve, 100))
  expect(apple.asked).not.toContain("/auth/revoke")
})
