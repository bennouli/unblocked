import { exports } from "cloudflare:workers"
import { expect, test } from "vitest"

import { ERROR_STATUS, type ErrorCode } from "../shared/protocol"
import { errorAnswer } from "./errors"
import { breakable } from "./test/database"
import { change, goal } from "./test/goals"
import {
  APP,
  LOCAL,
  LOCAL_APP,
  newAddress,
  server,
  signIn,
  type Client,
} from "./test/server"
import { terminal } from "./test/terminal"

// A server for each test, not the one of index.ts: Stryker finds the tests of a mutant by what runs during them.

test("the Worker says that it is up", async () => {
  const answer = await exports.default.fetch(new Request(`${APP}/api/health`))
  expect(answer.status).toBe(200)
  expect(await answer.json()).toEqual({ ok: true })
  expect(answer.headers.get("cache-control")).toBe("no-store")
})

test("says to anyone how to sign in", async () => {
  const answer = await server().browser().get("/api/v1/config")
  expect(answer.status).toBe(200)
  expect(await answer.json()).toEqual({ signIn: { email: true, apple: false } })
})

test.each([
  ["GET", "/api"],
  ["GET", "/api/nope"],
  ["POST", "/api/health"],
  ["GET", "/api/v1/goals/sync"],
  ["POST", "/api/v1/goals"],
  ["GET", "/api/v1/goals/a"],
])("answers %s %s, which it does not have, with JSON", async (method, path) => {
  for (const bindings of [{}, LOCAL]) {
    const origin = bindings === LOCAL ? LOCAL_APP : APP
    const browser = server(bindings).browser({ origin })
    const answer = await browser.send(method, path)
    expect(answer.status).toBe(404)
    expect(await answer.json()).toEqual({ error: "not-found" })
    expect(answer.headers.get("cache-control")).toBe("no-store")
  }
})

test("any other path is one of the files'", async () => {
  const ASSETS = {
    fetch: async ({ url }: Request) => new Response(`The file for ${url}`),
  } as unknown as Fetcher
  const answer = await server({ ASSETS }).browser().get("/nope")
  expect(await answer.text()).toBe(`The file for ${APP}/nope`)
  expect(answer.headers.get("cache-control")).toBe("no-store")
})

test("every error has its status", async () => {
  for (const [code, status] of Object.entries(ERROR_STATUS)) {
    const answer = errorAnswer(code as ErrorCode)
    expect(answer.status).toBe(status)
    expect(await answer.json()).toEqual({ error: code })
  }
})

const SEND = "POST /api/auth/email-otp/send-verification-otp"
const SYNC = "POST /api/v1/goals/sync"

type Ask = (client: Client, email: string, secrets: string) => Promise<Response>
const askForCode: Ask = (client, email) => client.askForCode(email)
const read: Ask = (client, _, secrets) =>
  client.goals(encodeURIComponent(secrets))
const sync: Ask = (client, _, secrets) =>
  client.post("/api/v1/goals/sync", {
    changes: [change("a", null, goal(secrets))],
  })

test.each<[string, Ask, string]>([
  ["rateLimit", askForCode, `${SEND} failed: Error`],
  ["codeRequest", askForCode, `${SEND} failed: Error`],
  ["verification", askForCode, `${SEND} failed: Error`],
  [
    "verification",
    (client, email) => client.enterCode(email, "123456"),
    "POST /api/auth/sign-in/email-otp failed: Error",
  ],
  [
    "session",
    (client, _, secrets) =>
      client.get(`/api/auth/get-session?x=${encodeURIComponent(secrets)}`),
    "GET /api/auth/get-session failed: Better Auth answered 500",
  ],
  [
    "DELETE FROM",
    (client) => client.deleteAccount(),
    "POST /api/auth/delete-user failed: Error",
  ],
  ["session", read, "GET /api/v1/goals failed: APIError"],
  [
    "goalAccount",
    (client) => client.goals(),
    "GET /api/v1/goals failed: Error",
  ],
  ["INTO goalAccount", sync, `${SYNC} failed: Error`],
  ["LEFT JOIN goal", sync, `${SYNC} failed: Error`],
  ["INTO goal ", sync, `${SYNC} failed: Error`],
])(
  "a failure of the database (%s) is an answer without details, and the log doesn't say what was sent",
  async (sql, ask, line) => {
    for (const kind of ["browser", "phone"] as const) {
      const { DB, failOn } = breakable()
      const on = server({ DB })
      const email = newAddress()
      const client = await signIn(on, on[kind](), email)
      const code = await on.codeFor(email)
      const secrets = `${email} ${code} ${client.cookie()} ${client.session.token} Tell nobody`
      failOn(sql, new Error(`D1_ERROR: ${secrets}`, { cause: secrets }))
      const written = terminal()

      const answer = await ask(client, email, secrets)
      expect(answer.status).toBe(500)
      expect(await answer.json()).toEqual({ error: "server-error" })
      expect(answer.headers.get("cache-control")).toBe("no-store")
      expect(written().at(-1)).toBe(line)
      expect(written().join()).not.toMatch(/@|Tell|\d{6}|token/)
    }
  }
)

test("a failure is worded only on a developer's machine", async () => {
  const { DB, failOn } = breakable()
  const on = server({ ...LOCAL, DB })
  const written = terminal()
  const client = await signIn(on, on.browser({ origin: LOCAL_APP }))
  failOn("goalAccount", new Error("no such table"))
  expect((await client.goals()).status).toBe(500)
  expect(written().at(-1)).toBe(
    "GET /api/v1/goals failed: Error: no such table"
  )
})

test("a page that fails is not named", async () => {
  const written = terminal()
  const fetch = () => Promise.reject(new Error("someone@mail.example"))
  const ASSETS = { fetch } as unknown as Fetcher
  // Also where there are no accounts.
  for (const bindings of [{}, { DB: undefined }]) {
    const browser = server({ ASSETS, ...bindings }).browser()
    const answer = await browser.get("/someone@mail.example")
    expect(answer.status).toBe(500)
    expect(await answer.json()).toEqual({ error: "server-error" })
    expect(answer.headers.get("cache-control")).toBe("no-store")
  }
  expect(written()).toEqual(Array(2).fill("GET a page failed: Error"))
})
