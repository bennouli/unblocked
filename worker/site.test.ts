import { describe, expect, test } from "vitest"

import { siteOf } from "./site"
import { APP, LOCAL, newAddress, server, signIn } from "./test/server"
import { terminal } from "./test/terminal"

const unavailable = { error: "unavailable" }

describe("on a developer's machine", () => {
  test("Better Auth takes the app to be at the address of next dev", () =>
    expect(siteOf(LOCAL)?.origin).toBe("http://localhost:3000"))

  test.each([
    "http://localhost",
    "http://localhost:3000",
    "http://my-app.2.localhost:8787",
    "http://127.0.0.1:8787",
    "http://127.255.249.199",
    "http://[::1]:3000",
    "http://10.0.0.1:3000",
    "http://172.16.0.1:3000",
    "http://172.29.0.1:3000",
    "http://172.31.0.1:3000",
    "http://192.168.1.20:3000",
  ])("%s signs in with the code on the terminal", async (origin) => {
    const on = server(LOCAL)
    const browser = await signIn(on, on.browser({ origin }))
    expect(await browser.user()).not.toBeNull()
    expect(on.mailbox).toEqual([])
    expect(browser.cookie()).toMatch(/^better-auth\.session_token=/)
  })

  test("the page may be at another local address than the Worker, as with the proxy of next dev", async () => {
    const on = server(LOCAL)
    const proxied = on.browser({ origin: "http://localhost:8787" })
    const email = newAddress()
    const headers = {
      origin: "http://localhost:3000",
      "x-forwarded-host": "localhost:3000",
    }
    const post = (path: string, body: unknown) =>
      proxied.post(`/api/auth/${path}`, body, headers)
    await post("email-otp/send-verification-otp", { email, type: "sign-in" })
    await post("sign-in/email-otp", { email, otp: await on.codeFor(email) })
    expect(await proxied.user()).toMatchObject({ email })
    const signedOut = await post("sign-out", {})
    expect(signedOut.status).toBe(200)
    expect(await proxied.user()).toBeNull()
  })

  // What a deployed Worker would be reached under, if LOCAL_SIGN_IN were ever set there.
  test.each([
    APP,
    "http://app.example",
    "https://unblocked.someone.workers.dev",
    "https://localhost",
    "http://localhost.evil.example",
    "http://evillocalhost",
    "http://evil.example:3000",
    "http://127.0.0.1.evil.example",
    "http://10.0.0.1.evil.example",
    "http://126.0.0.1",
    "http://11.0.0.1",
    "http://172.15.0.1",
    "http://172.32.0.1",
    "http://192.169.0.1",
    "http://193.168.0.1",
    "http://[::2]",
  ])("nothing at %s has accounts, or writes a code", async (origin) => {
    const on = server(LOCAL)
    const written = terminal()
    const browser = on.browser({ origin })
    for (const [name, value] of [
      ["origin", origin],
      ["origin", "http://localhost:3000"],
      ["host", "localhost:3000"],
      ["x-forwarded-host", "localhost:3000"],
    ]) {
      const answer = await browser.post(
        "/api/auth/email-otp/send-verification-otp",
        { email: newAddress(), type: "sign-in" },
        { [name]: value }
      )
      expect(answer.status).toBe(503)
      expect(await answer.json()).toEqual(unavailable)
    }
    expect(written()).toEqual([])
    expect(on.mailbox).toEqual([])
  })
})

describe("deployed", () => {
  test("it mails the codes and writes nothing to the log", async () => {
    const written = terminal()
    const on = server()
    const browser = await signIn(on)
    expect(browser.cookie()).toMatch(/^__Secure-/)
    expect(on.mailbox).toHaveLength(1)
    expect(written()).toEqual([])
  })

  test.each<[string, Partial<Cloudflare.Env>]>([
    ["no database", { DB: undefined }],
    ["no way to send mail", { EMAIL: undefined }],
    ["no limit on requests", { GOALS_LIMIT: undefined }],
    ["no secret", { BETTER_AUTH_SECRET: undefined }],
    ["a secret that is too short", { BETTER_AUTH_SECRET: "x".repeat(31) }],
    ["no address", { APP_ORIGIN: undefined }],
    ["an empty address", { APP_ORIGIN: "" }],
    ["an address without https", { APP_ORIGIN: "http://app.example" }],
    ["an address without a protocol", { APP_ORIGIN: "app.example" }],
    ["an address with a slash after it", { APP_ORIGIN: `${APP}/` }],
    ["an address that is none", { APP_ORIGIN: "https://" }],
    ["no sender", { MAIL_FROM: undefined }],
    ["an empty sender", { MAIL_FROM: "" }],
    ["a sender that is no address", { MAIL_FROM: "Unblocked" }],
  ])("with %s it has no accounts, and is up", async (_, missing) => {
    const written = terminal()
    const on = server(missing)
    // Also where the address would be fine otherwise.
    const origin = missing.APP_ORIGIN?.startsWith("http://")
      ? missing.APP_ORIGIN
      : APP
    const browser = on.browser({ origin })
    for (const answer of [
      await browser.askForCode(newAddress()),
      await browser.get("/api/auth/get-session"),
      await browser.get("/api/auth/nope"),
      await browser.goals(),
      await browser.post("/api/v1/goals/sync", { changes: [] }),
      // Whoever asks: there is nothing to protect.
      await browser.post(
        "/api/auth/sign-out",
        {},
        { origin: "https://x.example" }
      ),
    ]) {
      expect(answer.status).toBe(503)
      expect(await answer.json()).toEqual(unavailable)
      expect(answer.headers.get("cache-control")).toBe("no-store")
    }
    expect((await browser.get("/api/health")).status).toBe(200)
    const config = await browser.get("/api/v1/config")
    expect(await config.json()).toEqual({
      signIn: { email: false, apple: false },
    })
    expect(on.mailbox).toEqual([])
    expect(written()).toEqual([])
  })

  test("a secret of 32 characters is enough", async () => {
    const on = server({ BETTER_AUTH_SECRET: "x".repeat(32) })
    expect(await (await signIn(on)).user()).not.toBeNull()
  })

  test.each([
    "https://abc123-unblocked.someone.workers.dev",
    "https://www.app.example",
    "https://app.example:8443",
    "http://app.example",
    "http://localhost:8787",
  ])("it has no accounts under %s", async (origin) => {
    const on = server()
    const cookie = (await signIn(on)).cookie()!
    const elsewhere = on.browser({ origin })
    for (const answer of [
      await elsewhere.askForCode(newAddress()),
      await elsewhere.get("/api/auth/get-session", { cookie }),
      await elsewhere.get("/api/v1/goals", { cookie }),
    ])
      expect(answer.status).toBe(503)
    expect(on.mailbox).toHaveLength(1)
  })
})
