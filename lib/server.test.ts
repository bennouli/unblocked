import { afterEach, beforeEach, expect, test, vi } from "vitest"

import {
  askForCode,
  deleteAccount,
  endSession,
  enterCode,
  readGoals,
  startWithApple,
  syncGoals,
  waysToSignIn,
  whoIsSignedIn,
} from "./server"

/** The network: what comes back, or an error if nothing does. */
const network = vi.fn<typeof fetch>()
beforeEach(() => vi.stubGlobal("fetch", network))
afterEach(() => {
  network.mockReset()
  vi.unstubAllGlobals()
})

const answers = (
  status: number,
  body: unknown,
  headers?: Record<string, string>
) =>
  network.mockImplementation(async () =>
    Response.json(body, { status, headers })
  )
/** The last request, as the server sees it. */
function request() {
  const [path, init] = network.mock.lastCall!
  const { method = "GET", body, headers, cache } = init!
  return {
    asked: `${method} ${path as string}`,
    body: body && JSON.parse(body as string),
    account: new Headers(headers).get("x-account"),
    type: new Headers(headers).get("content-type"),
    cache,
  }
}

const EMAIL = "ann@mail.example"

test("asks as docs/backend.md says", async () => {
  answers(200, {})
  const type = "application/json"
  await askForCode(EMAIL)
  expect(request()).toMatchObject({
    asked: "POST /api/auth/email-otp/send-verification-otp",
    body: { email: EMAIL, type: "sign-in" },
    type,
    cache: "no-store",
  })
  await enterCode(EMAIL, "123456")
  expect(request()).toMatchObject({
    asked: "POST /api/auth/sign-in/email-otp",
    body: { email: EMAIL, otp: "123456" },
  })
  await endSession()
  expect(request()).toMatchObject({
    asked: "POST /api/auth/sign-out",
    body: {},
  })
  await deleteAccount("ann")
  expect(request()).toMatchObject({
    asked: "POST /api/auth/delete-user",
    account: "ann",
    body: {},
  })
  await syncGoals("ann", [])
  expect(request()).toMatchObject({
    asked: "POST /api/v1/goals/sync",
    body: { changes: [] },
    account: "ann",
    type,
  })
  await readGoals("ann")
  expect(request()).toMatchObject({
    asked: "GET /api/v1/goals",
    account: "ann",
  })
  await readGoals("ann", "50-120")
  expect(request()).toMatchObject({ asked: "GET /api/v1/goals?since=50-120" })
  await waysToSignIn()
  expect(request()).toMatchObject({ asked: "GET /api/v1/config" })
  await startWithApple("delete")
  expect(request()).toMatchObject({
    asked: "POST /api/auth/sign-in/social",
    body: { provider: "apple", callbackURL: "/?apple=delete" },
    type,
  })
  await whoIsSignedIn()
  expect(request()).toMatchObject({
    asked: "GET /api/auth/get-session",
    cache: "no-store",
  })
})

test("doesn't wait for an answer for ever", async () => {
  const signal = vi.spyOn(AbortSignal, "timeout")
  answers(200, {})
  await endSession()
  expect(signal).toHaveBeenCalledOnce()
  expect(network.mock.lastCall![1]!.signal).toBe(signal.mock.results[0].value)
})

test("says what went wrong with the account", async () => {
  for (const [status, body, why] of [
    [400, { code: "INVALID_EMAIL" }, "not-an-address"],
    [400, { code: "INVALID_OTP" }, "wrong-code"],
    [400, { code: "OTP_EXPIRED" }, "expired-code"],
    [403, { code: "TOO_MANY_ATTEMPTS" }, "used-up-code"],
    [400, { code: "SESSION_EXPIRED" }, "sign-in-too-old"],
    [401, { code: "UNAUTHORIZED" }, "not-signed-in"],
    [401, { error: "not-signed-in" }, "not-signed-in"],
    [503, { error: "unavailable" }, "unavailable"],
    [500, { error: "server-error" }, "failed"],
    [418, null, "failed"],
  ] as const) {
    answers(status, body)
    for (const ask of [
      () => askForCode(EMAIL),
      endSession,
      () => deleteAccount("ann"),
    ])
      expect(await ask()).toEqual({ why })
    expect(await enterCode(EMAIL, "1")).toEqual({
      ok: false,
      problem: { why },
    })
  }
  answers(429, {}, { "x-retry-after": "90" })
  expect(await askForCode(EMAIL)).toEqual({
    why: "too-many-codes",
    seconds: 90,
  })
  answers(429, {})
  expect(await askForCode(EMAIL)).toEqual({ why: "too-many-codes" })
  expect(await enterCode(EMAIL, "1")).toEqual({
    ok: false,
    problem: { why: "too-many-codes" },
  })
  // Not about codes.
  expect(await endSession()).toEqual({ why: "too-many" })
  expect(await deleteAccount("ann")).toEqual({ why: "too-many" })
  answers(200, {})
  expect(await askForCode(EMAIL)).toBeNull()
})

test("knows who signed in, and whether one can", async () => {
  answers(200, { token: "t", user: { id: "ann", email: EMAIL } })
  expect(await enterCode(EMAIL, "123456")).toEqual({
    ok: true,
    user: { id: "ann", email: EMAIL },
  })
  const signIn = { email: false, apple: true }
  answers(200, { signIn })
  expect(await waysToSignIn()).toEqual(signIn)
})

const page = { goals: [], cursor: "0", more: false }

test("reads the answers about goals", async () => {
  answers(200, { answers: [] })
  expect(await syncGoals("ann", [])).toEqual({ ok: true, value: [] })
  answers(200, page)
  expect(await readGoals("ann")).toEqual({ ok: true, value: page })
})

test("tells what a run has to know when there are none", async () => {
  for (const [status, body, why] of [
    [401, { error: "not-signed-in" }, "not-signed-in"],
    [410, { error: "cursor-expired" }, "cursor-expired"],
    [429, { error: "too-many-requests" }, "failed"],
    [500, { error: "server-error" }, "failed"],
    // Not from our server.
    [401, { message: "Log in to this network" }, "no-answer"],
    [200, { message: "Log in to this network" }, "no-answer"],
  ] as const) {
    answers(status, body)
    expect(await syncGoals("ann", [])).toEqual({ ok: false, why })
    expect(await readGoals("ann")).toEqual({ ok: false, why })
  }
})

test.each([
  ["no network", () => Promise.reject(new TypeError("Failed to fetch"))],
  ["a page in place of an answer", async () => new Response("<html>")],
])("%s is no answer", async (_, comesBack) => {
  network.mockImplementation(comesBack)
  const none = { why: "no-answer" }
  expect(await askForCode(EMAIL)).toEqual(none)
  expect(await enterCode(EMAIL, "1")).toEqual({ ok: false, problem: none })
  expect(await waysToSignIn()).toBeNull()
  expect(await startWithApple("sign-in")).toEqual({ ok: false, problem: none })
  expect(await whoIsSignedIn()).toEqual({ ok: false, problem: none })
  expect(await syncGoals("ann", [])).toEqual({ ok: false, ...none })
})

test("a sign-in that is answered with something else is none", async () => {
  answers(200, { message: "Log in to this network" })
  expect(await enterCode(EMAIL, "1")).toEqual({
    ok: false,
    problem: { why: "no-answer" },
  })
})

test("goes to Apple, and nowhere else", async () => {
  const address = "https://appleid.apple.com/auth/authorize?state=x"
  answers(200, { url: address, redirect: false })
  expect(await startWithApple("sign-in")).toEqual({ ok: true, address })
  for (const body of [
    { url: "https://evil.example/https://appleid.apple.com/" },
    { url: "https://appleid.apple.com.evil.example/" },
    { url: 1 },
    {},
    null,
  ]) {
    answers(200, body)
    expect(await startWithApple("sign-in")).toEqual({
      ok: false,
      problem: { why: "no-answer" },
    })
  }
  answers(429, {}, { "x-retry-after": "60" })
  expect(await startWithApple("sign-in")).toEqual({
    ok: false,
    problem: { why: "too-many", seconds: 60 },
  })
})

test("finds out who is signed in", async () => {
  const user = { id: "ann", email: EMAIL }
  answers(200, { user, session: {} })
  expect(await whoIsSignedIn()).toEqual({ ok: true, user })
  for (const [status, body, why] of [
    [200, null, "not-signed-in"],
    [200, { message: "Log in to this network" }, "no-answer"],
    [500, { error: "server-error" }, "failed"],
  ] as const) {
    answers(status, body)
    expect(await whoIsSignedIn()).toEqual({ ok: false, problem: { why } })
  }
})
