import { env } from "cloudflare:workers"
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"

import { createAccounts } from "./accounts"
import { keyedHash } from "./keyed-hash"
import { breakable, count } from "./test/database"
import {
  APP,
  newAddress,
  server,
  signIn,
  type Client,
  type Server,
} from "./test/server"
import { terminal } from "./test/terminal"

const MINUTE = 60 * 1000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
const SEND = "/api/auth/email-otp/send-verification-otp"
const SESSION = "/api/auth/get-session"

const start = new Date("2030-03-01T08:00:00Z").getTime()

beforeEach(() => void vi.useFakeTimers({ toFake: ["Date"], now: start }))
afterEach(() => void vi.useRealTimers())

const all = (count: number, status = 200) => Array(count).fill(status)

/** Asks for codes for one address, each time from another network address. Gives the statuses. */
async function ask(on: Server, email: string, times: number) {
  const statuses: number[] = []
  for (let i = 0; i < times; i++)
    statuses.push((await on.browser().askForCode(email)).status)
  return statuses
}

/** The status, and the code of Better Auth's own errors. */
async function guess(client: Client, email: string, code: string) {
  const answer = await client.enterCode(email, code)
  return [answer.status, (await answer.json<{ code?: string }>()).code]
}

const wrong = (code: string) => (code === "000000" ? "000001" : "000000")

/** Mail leaves after the answer. When someone else's has arrived, everything asked for before has left too. */
async function mailsTo(on: Server, email: string) {
  await signIn(on)
  return on.mailbox.filter(({ to }) => to === email).length
}

describe("a code", () => {
  test("signs in to a new account, and later to the same one", async () => {
    const on = server()
    const email = newAddress()
    const first = await signIn(on, on.browser(), email)
    const user = await first.user()
    expect(user).toMatchObject({ id: expect.any(String), email })
    const second = on.phone()
    await second.askForCode(email.toUpperCase())
    await vi.waitFor(() => expect(on.mailbox).toHaveLength(2))
    await second.enterCode(email.toUpperCase(), await on.codeFor(email))
    expect(await second.user()).toEqual(user)
  })

  test("is asked for with the same answer whether or not there is an account", async () => {
    const on = server()
    const [known, unknown] = [newAddress(), newAddress()]
    await signIn(on, undefined, known)
    const answers = [
      await on.browser().askForCode(known),
      await on.browser().askForCode(unknown),
    ]
    expect(answers.map(({ status }) => status)).toEqual([200, 200])
    const [a, b] = answers
    expect(await a.json()).toEqual(await b.json())
    expect([...a.headers]).toEqual([...b.headers])
    const guesses = [known, unknown].map((email) =>
      guess(on.browser(), email, "x")
    )
    expect(await Promise.all(guesses)).toEqual(
      Array(2).fill([400, "INVALID_OTP"])
    )
    expect([await mailsTo(on, known), await mailsTo(on, unknown)]).toEqual([
      2, 1,
    ])
  })

  test("is kept as a hash that takes the secret to make", async () => {
    const on = server()
    const email = newAddress()
    await on.browser().askForCode(email)
    const code = await on.codeFor(email)
    const kept = await env.DB.prepare(
      "SELECT value FROM verification WHERE identifier = ?1"
    )
      .bind(`sign-in-otp-${email}`)
      .first<string>("value")

    const bytes = new TextEncoder()
    const key = await crypto.subtle.importKey(
      "raw",
      bytes.encode(env.BETTER_AUTH_SECRET),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"]
    )
    const hash = await crypto.subtle.sign(
      "HMAC",
      key,
      bytes.encode(`sign-in-code:${code}`)
    )
    expect(kept).toBe(`${Buffer.from(hash).toString("hex")}:0`)
  })

  test("Better Auth itself trusts only the app's address, too", async () => {
    const { trustedOrigins } = createAccounts(env)!.auth.options
    const trusted = (headers: HeadersInit) =>
      trustedOrigins(new Request(APP, { headers }))
    expect(trusted({ origin: APP })).toEqual([APP])
    expect(trusted({ origin: "https://evil.example" })).toEqual([])
    expect(trusted({})).toEqual([])
  })

  test("is void after 5 minutes", async () => {
    const on = server()
    const [early, late] = [newAddress(), newAddress()]
    await on.browser().askForCode(early)
    await on.browser().askForCode(late)
    const codes = [await on.codeFor(early), await on.codeFor(late)]
    vi.setSystemTime(start + 5 * MINUTE - 1000)
    expect(await guess(on.browser(), early, codes[0])).toEqual([200, undefined])
    vi.setSystemTime(start + 5 * MINUTE + 1000)
    expect(await guess(on.browser(), late, codes[1])).toEqual([
      400,
      "OTP_EXPIRED",
    ])
  })

  test("is void after 3 wrong guesses, and after its use", async () => {
    const on = server()
    const email = newAddress()
    const browser = on.browser()
    await browser.askForCode(email)
    let code = await on.codeFor(email)
    for (let i = 0; i < 3; i++)
      expect(await guess(browser, email, wrong(code))).toEqual([
        400,
        "INVALID_OTP",
      ])
    expect(await guess(browser, email, code)).toEqual([
      403,
      "TOO_MANY_ATTEMPTS",
    ])
    expect(await browser.user()).toBeNull()

    on.mailbox.length = 0
    await on.browser().askForCode(email)
    code = await on.codeFor(email)
    await guess(on.browser(), email, wrong(code))
    await guess(on.browser(), email, wrong(code))
    expect(await guess(on.browser(), email, code)).toEqual([200, undefined])
    expect(await guess(on.browser(), email, code)).toEqual([400, "INVALID_OTP"])
  })

  test.each([
    { type: "email-verification" },
    { type: "forget-password" },
    { type: "change-email" },
    { type: "other" },
    {},
  ])("is only for signing in, not for %j", async (purpose) => {
    const on = server()
    const email = newAddress()
    await signIn(on, undefined, email)
    const before = await count("verification")
    const answer = await on.browser().post(SEND, { email, ...purpose })
    expect(answer.status).toBe(400)
    expect(await answer.json()).toEqual({
      code: "VALIDATION_ERROR",
      message: '[body.type] Invalid option: expected "sign-in"',
    })
    expect(await count("verification")).toBe(before)
    expect(await mailsTo(on, email)).toBe(1)
  })

  const longest = "@mail.example".padStart(254, "a")

  test.each([
    "",
    "nonsense",
    "someone@localhost",
    " someone@mail.example",
    "a@mail.example,b@mail.example",
    `a${longest}`,
    42,
    undefined,
  ])("can't be sent to %j, and that counts for no limit", async (email) => {
    const on = server()
    const answer = await on.browser().askForCode(email)
    expect(answer.status).toBe(400)
    expect(await answer.json()).toMatchObject({ code: "INVALID_EMAIL" })
    expect(await count("codeRequest")).toBe(0)
  })

  test("can be sent to the longest address there is", async () => {
    const on = server()
    expect(await ask(on, longest, 1)).toEqual([200])
  })

  test("needs a body to be asked for", async () => {
    const answer = await server().browser().post(SEND)
    expect(answer.status).toBe(400)
  })
})

describe("how many codes there are", () => {
  test("5 an hour for an email address, however it is written and whoever asks", async () => {
    const on = server()
    const email = newAddress()
    expect(await ask(on, email, 3)).toEqual(all(3))
    expect(await ask(on, email.toUpperCase(), 3)).toEqual([...all(2), 429])
    expect(await ask(on, newAddress(), 1)).toEqual([200])
    expect(await mailsTo(on, email)).toBe(5)

    vi.setSystemTime(start + HOUR - 1000)
    expect(await ask(on, email, 1)).toEqual([429])
    vi.setSystemTime(start + HOUR + 1000)
    expect(await ask(on, email, 1)).toEqual([200])
  })

  test("20 a day for an email address", async () => {
    const on = server()
    const email = newAddress()
    for (let hour = 0; hour < 4; hour++) {
      vi.setSystemTime(start + hour * (HOUR + MINUTE))
      expect(await ask(on, email, 5)).toEqual(all(5))
    }
    vi.setSystemTime(start + DAY - MINUTE)
    expect(await ask(on, email, 1)).toEqual([429])
    vi.setSystemTime(start + DAY + MINUTE)
    expect(await ask(on, email, 1)).toEqual([200])
  })

  test("a refusal leaves the last code and its wrong guesses as they are", async () => {
    const on = server()
    const email = newAddress()
    await ask(on, email, 5)
    const code = await on.codeFor(email)
    const browser = on.browser()
    await guess(browser, email, wrong(code))
    await guess(browser, email, wrong(code))
    const refused = await on.browser().askForCode(email)
    expect(refused.status).toBe(429)
    expect(await refused.json()).toEqual({
      message: "Too many requests. Please try again later.",
    })
    await guess(browser, email, wrong(code))
    expect(await guess(browser, email, code)).toEqual([
      403,
      "TOO_MANY_ATTEMPTS",
    ])
  })

  test("6 requests at once for one address get 5 between them", async () => {
    const on = server()
    const email = newAddress()
    const statuses = await Promise.all(
      Array.from({ length: 6 }, () => ask(on, email, 1))
    )
    expect(statuses.flat().sort()).toEqual([...all(5), 429])
  })

  test("100 a day for everybody together", async () => {
    const on = server()
    const sent = env.DB.prepare(
      "INSERT INTO codeRequest (email, sentAt, network) VALUES (?1, ?2, ?1)"
    )
    await env.DB.batch(
      Array.from({ length: 99 }, (_, i) => sent.bind(`${i}`, start - HOUR))
    )
    expect(await ask(on, newAddress(), 1)).toEqual([200])
    expect(await ask(on, newAddress(), 1)).toEqual([429])
    vi.setSystemTime(start + DAY - HOUR + 1000)
    expect(await ask(on, newAddress(), 1)).toEqual([200])
  })

  /** Asks from one network address, each time for another email address. */
  async function askFrom(on: Server, address: string, times: number) {
    const statuses: number[] = []
    for (let i = 0; i < times; i++)
      statuses.push(
        (await on.browser({ address }).askForCode(newAddress())).status
      )
    return statuses
  }

  test.each([
    [
      "an IPv6 address in the same /48",
      "2001:db8:1::1",
      "2001:db8:1:f::2",
      429,
    ],
    ["an IPv6 address in another /48", "2001:db8:2::1", "2001:db8:3::1", 200],
    ["another IPv4 address", "203.0.113.7", "203.0.113.8", 200],
  ])(
    "5 in 10 minutes and 20 a day for a network address; %s counts so",
    async (_, one, other, status) => {
      const on = server()
      expect(await askFrom(on, one, 6)).toEqual([...all(5), 429])
      expect(await askFrom(on, other, 1)).toEqual([status])
      vi.setSystemTime(start + 9 * MINUTE)
      expect(await askFrom(on, one, 1)).toEqual([429])
      for (let round = 1; round < 4; round++) {
        vi.setSystemTime(start + round * 11 * MINUTE)
        expect(await askFrom(on, one, 5)).toEqual(all(5))
      }
      vi.setSystemTime(start + 60 * MINUTE)
      expect(await askFrom(on, one, 1)).toEqual([429])
      expect(await askFrom(on, other, 1)).toEqual([status])
    }
  )

  test("requests without a network address count as from one", async () => {
    const on = server()
    const statuses: number[] = []
    for (let i = 0; i < 6; i++) {
      const body = { email: newAddress(), type: "sign-in" }
      const none = { "cf-connecting-ip": null }
      const answer = await on.browser().post(SEND, body, none)
      statuses.push(answer.status)
      if (i === 5) {
        const wait = Number(answer.headers.get("x-retry-after"))
        expect(wait).toBeGreaterThan(0)
        expect(wait).toBeLessThanOrEqual(600)
        expect(Object.keys(await answer.json<object>())).toEqual(["message"])
      }
    }
    expect(statuses).toEqual([...all(5), 429])
    const { results } = await env.DB.prepare(
      "SELECT DISTINCT network FROM codeRequest"
    ).all()
    const { BETTER_AUTH_SECRET: secret } = env
    expect(results).toEqual([
      { network: await keyedHash(secret, "network-address", "none") },
    ])
  })

  test("entering codes is limited for a network address too", async () => {
    const on = server()
    const browser = on.browser()
    const statuses: unknown[] = []
    for (let i = 0; i < 6; i++)
      statuses.push((await guess(browser, newAddress(), "123456"))[0])
    expect(statuses).toEqual([...all(5, 400), 429])
  })

  test("the record of sent codes doesn't say from where they were asked for", async () => {
    const on = server()
    await on.browser({ address: "203.0.113.99" }).askForCode(newAddress())
    const row = await env.DB.prepare("SELECT * FROM codeRequest").first()
    const { BETTER_AUTH_SECRET: secret } = env
    expect(row!.network).toBe(
      await keyedHash(secret, "network-address", "203.0.113.99")
    )
    expect(row!.network).toMatch(/^[0-9a-f]{64}$/)
    expect(JSON.stringify(row)).not.toContain("203.0")
  })
})

describe("a session", () => {
  const ends = async (client: Client) => {
    const answer = await client.get(SESSION)
    const body = await answer.json<{ session: { expiresAt: string } } | null>()
    return body && new Date(body.session.expiresAt).getTime()
  }
  /** Signing in takes some milliseconds of the test's clock. */
  const days = (ms: number) => Math.round((ms / DAY) * 1000) / 1000

  test.each(["browser", "phone"] as const)(
    "of a %s lasts 90 days from its last use, by the day",
    async (kind) => {
      const on = server()
      const client = await signIn(on, on[kind]())
      expect(days((await ends(client))! - start)).toBe(90)
      vi.setSystemTime(start + DAY - MINUTE)
      expect(days((await ends(client))! - start)).toBe(90)
      // Only syncing is a use too.
      vi.setSystemTime(start + 80 * DAY)
      await client.sync()
      vi.setSystemTime(start + 160 * DAY)
      expect((await client.goals()).status).toBe(200)
      vi.setSystemTime(start + 250 * DAY + MINUTE)
      expect((await client.goals()).status).toBe(401)
      expect(await client.user()).toBeNull()
    }
  )

  test("ends on one device alone", async () => {
    const on = server()
    const email = newAddress()
    const [one, other] = [
      await signIn(on, on.browser(), email),
      await signIn(on, on.browser(), email),
    ]
    const cookie = one.cookie()!
    expect((await one.signOut()).status).toBe(200)
    expect(one.cookie()).toBeUndefined()
    expect(await other.user()).toMatchObject({ email })
    // Also for who kept the cookie.
    const late = await on.browser().get("/api/v1/goals", { cookie })
    expect(late.status).toBe(401)
  })

  test("doesn't record the network address or the browser", async () => {
    const browser = await signIn(server())
    const answer = await browser.get(SESSION)
    expect(await answer.json()).toMatchObject({
      session: { ipAddress: "", userAgent: "" },
    })
  })

  test.each([
    ["deleted", `delete from "session"`, "the session is still there"],
    ["deleted or read", `"session"`, "APIError"],
  ])(
    "that can't be %s goes on, and signing out says that it failed",
    async (_, sql, logged) => {
      const written = terminal()
      const { DB, failOn, mend } = breakable()
      const browser = await signIn(server({ DB }))
      const until = await ends(browser)
      const { id } = (await browser.user())!
      vi.setSystemTime(start + 2 * DAY)
      failOn(sql)
      const answer = await browser.signOut()
      expect(answer.status).toBe(500)
      expect(await answer.json()).toEqual({ error: "server-error" })
      expect(written()).toEqual([`POST /api/auth/sign-out failed: ${logged}`])
      expect(browser.cookie()).toBeDefined()
      mend()
      // Looking whether it is still there was no use of it.
      const kept = await env.DB.prepare(
        "SELECT expiresAt FROM session WHERE userId = ?1"
      )
        .bind(id)
        .first<string>("expiresAt")
      expect(new Date(kept!).getTime()).toBe(until)
      expect((await browser.signOut()).status).toBe(200)
      expect(await browser.user()).toBeNull()
    }
  )

  test("signing out too often is refused, not a failure", async () => {
    const written = terminal()
    const on = server()
    const browser = await signIn(on)
    let answer = await browser.post("/api/auth/sign-out", {}, { cookie: null })
    for (let i = 0; i < 150 && answer.status === 200; i++)
      answer = await browser.post("/api/auth/sign-out", {}, { cookie: null })
    expect(answer.status).toBe(429)
    expect((await browser.signOut()).status).toBe(429)
    expect(written()).toEqual([])
  })
})

describe("the routes", () => {
  const ours = [
    `POST ${SEND}`,
    "POST /api/auth/sign-in/email-otp",
    `GET ${SESSION}`,
    "POST /api/auth/sign-out",
    "POST /api/auth/delete-user",
  ]

  /** Every route that the installed Better Auth has with our options. */
  function theirs() {
    const { api } = createAccounts({ ...env, EMAIL: env.EMAIL })!.auth
    const endpoints = Object.values(api) as {
      path?: string
      options?: {
        method?: string | string[]
        metadata?: { SERVER_ONLY?: boolean }
      }
    }[]
    return endpoints
      .filter((x) => x.path && !x.options?.metadata?.SERVER_ONLY)
      .flatMap(({ path, options }) =>
        [options?.method]
          .flat()
          .map((method) => [
            method!,
            `/api/auth${path!.replaceAll(/:\w+/g, "any")}`,
          ])
      )
  }

  test("of Better Auth that aren't used are not found, and leave no trace", async () => {
    const routes = theirs()
    const names = routes.map((route) => route.join(" "))
    expect(names).toEqual(expect.arrayContaining(ours))
    expect(names).toContain("POST /api/auth/email-otp/reset-password")
    const browser = await signIn(server())
    const before = await count("rateLimit")
    const others = [
      ...routes.filter((route) => !ours.includes(route.join(" "))),
      // Not another way to write one either.
      ["POST", "/api/auth/sign-out/"],
      ["POST", "/api/auth/%73ign-out"],
      ["POST", "/api/auth//sign-out"],
      ["GET", "/api/auth/sign-out"],
      ["GET", "/api/auth"],
      ["GET", "/api/auth/invented"],
    ]
    for (const [method, path] of others) {
      const body = method === "GET" ? undefined : "{}"
      const answer = await browser.send(method, path, body)
      expect([path, answer.status]).toEqual([path, 404])
      expect(await answer.json()).toEqual({ error: "not-found" })
    }
    expect(await count("rateLimit")).toBe(before)
  })

  test("read at most 4 KB", async () => {
    const on = server()
    const body = (email: string, length: number) =>
      JSON.stringify({ email, type: "sign-in" }).padEnd(length, " ")
    const send = (length: number) =>
      on.browser().send("POST", SEND, body(newAddress(), length))
    expect((await send(4096)).status).toBe(200)
    const larger = await send(4097)
    expect(larger.status).toBe(413)
    expect(await larger.json()).toEqual({ error: "request-too-large" })
  })
})
