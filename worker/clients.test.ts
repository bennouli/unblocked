import { afterEach, describe, expect, test, vi } from "vitest"

import { change, goal } from "./test/goals"
import {
  newAddress,
  server,
  signIn,
  type Client,
  type Server,
} from "./test/server"

const DAY = 24 * 60 * 60 * 1000
const SESSION = "/api/auth/get-session"
const ELSEWHERE = "https://elsewhere.example"

afterEach(() => void vi.useRealTimers())

const token = (answer: Response) => answer.headers.get("set-auth-token")
const exposed = (answer: Response) =>
  answer.headers.get("access-control-expose-headers")

/** Asks for a code and enters it, with the headers given. Gives the answer. */
async function enter(on: Server, client: Client, extra = {}) {
  const email = newAddress()
  await client.askForCode(email)
  const body = { email, otp: await on.codeFor(email) }
  return client.post("/api/auth/sign-in/email-otp", body, extra)
}

describe("a browser", () => {
  test("gets its session in a cookie that no script can read, and no token", async () => {
    const on = server()
    const answer = await enter(on, on.browser())
    expect(answer.headers.getSetCookie()).toEqual([
      expect.stringMatching(
        /^__Secure-better-auth\.session_token=[^;]+; Max-Age=7776000; Path=\/; HttpOnly; Secure; SameSite=Lax$/
      ),
    ])
    expect(token(answer)).toBeNull()
    expect(exposed(answer)).toBeNull()
  })

  test("gets no token either when a script on the page asks for one", async () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    const on = server()
    const asking = { "x-session": "token" }
    const entered = await enter(on, on.browser(), asking)
    expect(token(entered)).toBeNull()

    // Requests that only read name no origin. These would extend the session, which is when there is a token to get.
    const browser = await signIn(on)
    vi.setSystemTime(Date.now() + 2 * DAY)
    for (const path of [SESSION, "/api/v1/goals"])
      for (const extra of [asking, { authorization: "Bearer x" }]) {
        const answer = await browser.get(path, extra)
        expect(token(answer)).toBeNull()
        expect(answer.headers.getSetCookie()).toEqual([])
      }
    expect((await browser.goals()).headers.getSetCookie()).toHaveLength(1)
  })

  test("can't use the token in an answer's body: it isn't signed", async () => {
    const on = server()
    const browser = on.browser()
    const { token } = await (await enter(on, browser)).json<{ token: string }>()
    const { session } = await (
      await browser.get(SESSION)
    ).json<{ session: { token: string } }>()
    expect(session.token).toBe(token)
    const answer = await on
      .phone()
      .get("/api/v1/goals", { authorization: `Bearer ${token}` })
    expect(answer.status).toBe(401)
  })
})

describe("a client that keeps a token", () => {
  test("gets one when it asks, and no cookie", async () => {
    const on = server()
    const phone = on.phone()
    const answer = await enter(on, phone)
    expect(token(answer)).toMatch(/^\w+\.\S+$/)
    expect(answer.headers.getSetCookie()).toEqual([])
    expect(exposed(answer)).toBeNull()
    expect(await phone.user()).not.toBeNull()
  })

  test("gets none if it doesn't ask", async () => {
    const on = server()
    for (const value of [null, "cookie"]) {
      const answer = await enter(on, on.phone(), { "x-session": value })
      expect(answer.status).toBe(200)
      expect(token(answer)).toBeNull()
    }
  })

  test("does everything with it, without an origin", async () => {
    const on = server()
    const phone = await signIn(on, on.phone())
    await phone.sync(change("a", null, goal("A")))
    expect((await phone.goals()).status).toBe(200)

    const signedOut = await phone.signOut()
    expect(signedOut.status).toBe(200)
    expect(signedOut.headers.getSetCookie()).toEqual([])
    expect((await phone.goals()).status).toBe(401)
    expect(await phone.user()).toBeNull()
  })

  test("is told when its session was extended, on whatever it asks", async () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    const on = server()
    const phone = await signIn(on, on.phone())
    const start = Date.now()
    const { token: kept } = phone.session
    expect(token(await phone.goals())).toBeNull()

    const later = [
      () => phone.goals(),
      () => phone.goals("no cursor"),
      () => phone.post("/api/v1/goals/sync", { changes: [] }),
      () => phone.get(SESSION),
      // Sending the token is asking for it.
      () => phone.get("/api/v1/goals", { "x-session": null }),
    ]
    for (const [i, ask] of later.entries()) {
      vi.setSystemTime(start + (i + 1) * 2 * DAY)
      const answer = await ask()
      expect(token(answer)).toBe(kept)
      expect(answer.headers.getSetCookie()).toEqual([])
      expect(exposed(answer)).toBeNull()
      expect(token(await ask())).toBeNull()
    }
  })

  test("is told so also when the request then fails", async () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    const on = server()
    const phone = await signIn(on, on.phone())
    vi.setSystemTime(Date.now() + 2 * DAY)
    const answer = await phone.send("POST", "/api/v1/goals/sync", "{")
    expect(answer.status).toBe(400)
    expect(token(answer)).toBe(phone.session.token)
  })

  test.each([
    [
      "changed",
      (kept: string) => `${kept[0] === "a" ? "b" : "a"}${kept.slice(1)}`,
    ],
    ["without its signature", (kept: string) => kept.split(".")[0]],
    ["with another signature", (kept: string) => `${kept.split(".")[0]}.AAAA`],
  ])("isn't let in with a token %s", async (_, make) => {
    const on = server()
    const phone = await signIn(on, on.phone())
    const authorization = `Bearer ${make(phone.session.token!)}`
    const answer = await phone.get("/api/v1/goals", { authorization })
    expect(answer.status).toBe(401)
  })
})

describe("a request with a cookie and a token", () => {
  test("is the token's: the cookie counts for nothing", async () => {
    const on = server()
    const [browser, phone] = [await signIn(on), await signIn(on, on.phone())]
    const cookie = browser.cookie()!
    await phone.sync(change("a", null, goal("The phone's")))

    const both = await phone.get("/api/v1/goals", { cookie })
    expect(await both.json()).toMatchObject({
      goals: [{ goal: goal("The phone's") }],
    })
    // Not even when the token is no good.
    const authorization = "Bearer no.good"
    const answer = await browser.get("/api/v1/goals", { authorization })
    expect(answer.status).toBe(401)
    expect(await browser.user()).not.toBeNull()
  })

  test("is refused from another origin, like any other", async () => {
    const on = server()
    const phone = await signIn(on, on.phone())
    const answer = await phone.post(
      "/api/v1/goals/sync",
      { changes: [] },
      { cookie: (await signIn(on)).cookie()!, origin: ELSEWHERE }
    )
    expect(answer.status).toBe(403)
  })
})

describe("the origin of a request that may change something", () => {
  const paths = [
    "/api/auth/email-otp/send-verification-otp",
    "/api/auth/sign-in/email-otp",
    "/api/auth/sign-out",
    "/api/auth/delete-user",
    "/api/v1/goals/sync",
    "/api/nope",
  ]

  test.each([
    ELSEWHERE,
    "http://app.example",
    "https://app.example:8443",
    "https://app.example.elsewhere.example",
    "https://www.app.example",
    "http://localhost:3000",
    "null",
    "not an origin",
  ])("can't be %s", async (origin) => {
    const on = server()
    const clients = [
      on.browser(),
      await signIn(on),
      await signIn(on, on.phone()),
    ]
    for (const client of clients)
      for (const path of paths) {
        const answer = await client.post(path, {}, { origin })
        expect(answer.status).toBe(403)
        expect(await answer.json()).toEqual({ error: "bad-origin" })
      }
    expect(await clients[1].user()).not.toBeNull()
    expect(await clients[2].user()).not.toBeNull()
  })

  test("has to be there with a cookie", async () => {
    const on = server()
    const browser = await signIn(on)
    for (const path of paths) {
      const answer = await browser.post(path, {}, { origin: null })
      expect(answer.status).toBe(403)
      expect(await answer.json()).toEqual({ error: "bad-origin" })
    }
    expect(await browser.user()).not.toBeNull()
  })

  test("needn't be there without one", async () => {
    const on = server()
    const extra = { "x-session": null }
    const answer = await on
      .phone()
      .post(paths[0], { email: newAddress(), type: "sign-in" }, extra)
    expect(answer.status).toBe(200)
  })

  test("doesn't matter for reading", async () => {
    const browser = await signIn(server())
    const answer = await browser.get("/api/v1/goals", { origin: ELSEWHERE })
    expect(answer.status).toBe(200)
    // The page there still can't read it.
    expect(answer.headers.get("access-control-allow-origin")).toBeNull()
    const options = await browser.send("OPTIONS", "/api/nope", null, {
      origin: ELSEWHERE,
    })
    expect(options.status).toBe(404)
    const head = await browser.send("HEAD", "/api/v1/goals", null, {
      origin: ELSEWHERE,
    })
    expect(head.status).toBe(200)
  })
})
