import { env } from "cloudflare:workers"
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"

import {
  APPLE,
  APPLE_SETUP,
  comeBack,
  fakeApple,
  FROM_APP,
  identityToken,
  IOS,
  leave,
  newPerson,
  RETURN,
  sendForm,
  sha256,
  START,
  strangersKey,
  viaApple,
  WEB,
  type FakeApple,
} from "./test/apple"
import { breakable, count } from "./test/database"
import {
  APP,
  LOCAL,
  LOCAL_APP,
  newAddress,
  server,
  signIn,
} from "./test/server"
import { terminal } from "./test/terminal"

const HOUR = 60 * 60 * 1000
const start = new Date("2030-03-01T08:00:00Z").getTime()

let apple: FakeApple
let written: () => string[]

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: start })
  apple = fakeApple()
  written = terminal()
})
afterEach(() => void vi.useRealTimers())

const withApple = (bindings: Partial<Cloudflare.Env> = {}) =>
  server({ ...APPLE_SETUP, ...bindings })

const accountOf = (sub: string) =>
  env.DB.prepare("SELECT * FROM account WHERE accountId = ?1")
    .bind(sub)
    .first<Record<string, unknown>>()
const nameOf = (id: string) =>
  env.DB.prepare(`SELECT name FROM "user" WHERE id = ?1`)
    .bind(id)
    .first<string>("name")

const codeOf = async (answer: Response) => [
  answer.status,
  (await answer.json<{ code?: string }>()).code,
]

describe("a browser", () => {
  test("goes to Apple and comes back signed in, later to the same account", async () => {
    const on = withApple()
    const browser = on.browser()
    const person = newPerson()

    const address = new URL(await leave(browser))
    expect(address.origin + address.pathname).toBe(`${APPLE}/auth/authorize`)
    expect(Object.fromEntries(address.searchParams)).toEqual({
      client_id: WEB,
      redirect_uri: `${APP}${RETURN}`,
      response_type: "code",
      response_mode: "form_post",
      scope: "email",
      state: expect.stringMatching(/^[\w-]{32}$/),
      nonce: expect.stringMatching(/^[\w-]{32}$/),
    })

    const form = apple.onPage(address.href, person)
    const posted = await sendForm(browser, form)
    expect(posted.status).toBe(303)
    expect(posted.headers.getSetCookie()).toEqual([])
    // Without the address that Apple adds.
    expect(posted.headers.get("location")).toBe(
      `${RETURN}?state=${form.state}&code=${form.code}`
    )
    const back = await browser.get(posted.headers.get("location")!)
    expect(back.status).toBe(302)
    expect(back.headers.get("location")).toBe("/?apple=sign-in")
    expect(back.headers.get("cache-control")).toBe("no-store")
    expect(back.headers.get("set-auth-token")).toBeNull()
    const user = (await browser.user())!
    expect(user).toMatchObject({ email: person.email })
    expect(await nameOf(user.id)).toBe("")

    const again = on.browser()
    expect(await viaApple(apple, again, person)).toBe("/?apple=sign-in")
    expect(await again.user()).toEqual(user)
    expect(written()).toEqual([])
  })

  test("comes back to where it wants to delete the account", async () => {
    const browser = withApple().browser()
    const form = apple.onPage(
      await leave(browser, "/?apple=delete"),
      newPerson()
    )
    expect(await comeBack(browser, form)).toBe("/?apple=delete")
    expect(await browser.user()).not.toBeNull()
  })

  test.each([
    { callbackURL: "https://evil.example/" },
    { callbackURL: "//evil.example" },
    { callbackURL: `${APP}/` },
    { callbackURL: "/" },
    { callbackURL: undefined },
    { errorCallbackURL: "/?apple=delete" },
    { newUserCallbackURL: "/" },
    { provider: "google" },
    { scopes: ["name"] },
    { additionalParams: { prompt: "none" } },
    { additionalData: { x: 1 } },
    { requestSignUp: true },
    { idToken: { token: "x" } },
  ])("can't be sent elsewhere, or for something else (%o)", async (more) => {
    const answer = await withApple()
      .browser()
      .post(START, {
        provider: "apple",
        callbackURL: "/?apple=sign-in",
        ...more,
      })
    expect([400, 403]).toContain(answer.status)
    expect(await answer.json()).toEqual({
      code: expect.stringMatching(/^[A-Z_]+$/),
      message: expect.stringMatching(/./),
    })
    expect(answer.headers.getSetCookie()).toEqual([])
  })

  test("that didn't start can't come back", async () => {
    const on = withApple()
    const [ann, ben] = [on.browser(), on.browser()]
    // Somebody sends Ben a link that would sign him in as Ann.
    const anns = apple.onPage(await leave(ann), newPerson())
    const mismatch = "/?apple=sign-in&error=state_mismatch"
    expect(await comeBack(ben, anns)).toBe(mismatch)
    // Not either while Ben is on the way himself.
    await leave(ben)
    expect(await comeBack(ben, anns)).toBe(mismatch)
    expect(await ben.user()).toBeNull()
    expect(apple.asked).toEqual([])
    // Ann herself can.
    expect(await comeBack(ann, anns)).toBe("/?apple=sign-in")
  })

  test("comes back once, with a state that there is", async () => {
    const browser = withApple().browser()
    const form = apple.onPage(await leave(browser), newPerson())
    expect(await comeBack(browser, { code: form.code })).toBe(
      "/?apple=sign-in&error=state_not_found"
    )
    expect(await comeBack(browser, { ...form, state: "made-up" })).toBe(
      "/?apple=sign-in&error=state_mismatch"
    )
    expect(await comeBack(browser, form)).toBe("/?apple=sign-in")
    expect(await comeBack(browser, form)).toBe(
      "/?apple=sign-in&error=state_mismatch"
    )
    // Anybody can do that. It isn't worth a line in the log.
    expect(written()).toEqual([])
  })

  test("may take 10 minutes at Apple", async () => {
    const browser = withApple().browser()
    const early = await leave(browser)
    vi.setSystemTime(start + 10 * 60_000 - 1000)
    expect(await comeBack(browser, apple.onPage(early, newPerson()))).toBe(
      "/?apple=sign-in"
    )
    const late = await leave(browser)
    vi.setSystemTime(Date.now() + 10 * 60_000 + 1000)
    expect(await comeBack(browser, apple.onPage(late, newPerson()))).toBe(
      "/?apple=sign-in&error=state_mismatch"
    )
  })

  test("that cancelled is told where it was", async () => {
    const browser = withApple().browser()
    const state = new URL(
      await leave(browser, "/?apple=delete")
    ).searchParams.get("state")!
    const form = { state, error: "user_cancelled_authorize" }
    expect(await comeBack(browser, form)).toBe(
      "/?apple=delete&error=user_cancelled_authorize"
    )
    expect(await browser.user()).toBeNull()
    expect(written()).toEqual([])
  })

  test.each<[string, Record<string, unknown>]>([
    ["for the iOS app", { aud: IOS }],
    ["from somebody else than Apple", { iss: "https://evil.example" }],
    ["that has run out", { exp: start / 1000 - 60 }],
    ["with another nonce", { nonce: "another" }],
    ["without a nonce", { nonce: undefined }],
    ["about nobody", { sub: undefined }],
  ])("isn't signed in by a token %s", async (_, claims) => {
    const browser = withApple().browser()
    const form = apple.onPage(await leave(browser), newPerson(), claims)
    expect(await comeBack(browser, form)).toBe(
      "/?apple=sign-in&error=unable_to_get_user_info"
    )
    expect(await browser.user()).toBeNull()
  })

  test("gets back to the app when anything fails, and the log says what", async () => {
    const { DB, failOn, mend } = breakable()
    const browser = withApple({ DB }).browser()
    const line = (what: string) => `GET ${RETURN} failed: ${what}`

    const wrongCode = apple.onPage(await leave(browser), newPerson())
    expect(await comeBack(browser, { ...wrongCode, code: "x" })).toBe(
      "/?apple=sign-in&error=invalid_code"
    )
    expect(written()).toEqual([line("invalid_code")])

    const noKeys = apple.onPage(await leave(browser), newPerson())
    apple.says["/auth/keys"] = () => new Response("", { status: 503 })
    expect(await comeBack(browser, noKeys)).toBe("/?apple=sign-in&error=failed")
    expect(written().slice(1)).toEqual([
      "Apple: /auth/keys answered 503",
      line("AppleError"),
    ])
    delete apple.says["/auth/keys"]

    const person = newPerson()
    const broken = apple.onPage(await leave(browser), person)
    failOn('insert into "account"', new Error(`${person.email}`))
    expect(await comeBack(browser, broken)).toMatch(
      /^\/\?apple=sign-in&error=\w+$/
    )
    mend()

    // Words that aren't Apple's.
    for (const error of ["Call 0123456", "ann@mail.example"]) {
      const state = new URL(await leave(browser)).searchParams.get("state")!
      await comeBack(browser, { state, error })
      expect(written().at(-1)).toBe(line("another error"))
    }
    expect(written().join()).not.toMatch(/@|\d{6}|Call/)
  })

  test("can come back only so often", async () => {
    const browser = withApple().browser()
    let last: Response | undefined
    for (let i = 0; i < 101; i++) last = await browser.get(`${RETURN}?state=x`)
    expect(last!.headers.get("location")).toBe("/?apple=sign-in&error=failed")
  })

  test("can start only so often", async () => {
    const browser = withApple().browser()
    for (let i = 0; i < 20; i++) await leave(browser)
    const answer = await browser.post(START, {
      provider: "apple",
      callbackURL: "/?apple=sign-in",
    })
    expect(answer.status).toBe(429)
    expect(answer.headers.get("x-retry-after")).toBe("600")
    // Nothing else counts by that limit.
    for (let i = 0; i < 25; i++)
      expect((await browser.get("/api/auth/get-session")).status).toBe(200)
  })
})

describe("the origin", () => {
  test("of Apple is let through for its form, and for nothing else", async () => {
    const on = withApple()
    const browser = await signIn(on)
    const headers = { origin: APPLE }
    for (const path of [
      START,
      FROM_APP,
      `${RETURN}/`,
      `${RETURN}/x`,
      "/api/auth/callback/google",
      "/api/auth/callback%2Fapple",
      "/api/auth/sign-out",
      "/api/auth/delete-user",
      "/api/auth/email-otp/send-verification-otp",
      "/api/v1/goals/sync",
    ])
      expect((await browser.post(path, {}, headers)).status, path).toBe(403)
    for (const method of ["PUT", "DELETE", "PATCH"])
      expect(
        (await browser.send(method, RETURN, null, headers)).status,
        method
      ).toBe(403)
    expect(await browser.user()).not.toBeNull()
  })

  test("doesn't matter for the form, because it does nothing", async () => {
    const on = withApple()
    const browser = await signIn(on)
    const before = await count("verification")
    const answer = await browser.post(RETURN, undefined, {
      origin: "https://evil.example",
    })
    expect(answer.status).toBe(303)
    expect(answer.headers.get("location")).toBe(`${RETURN}?`)
    expect(answer.headers.getSetCookie()).toEqual([])
    expect(await count("verification")).toBe(before)
    expect(await browser.user()).not.toBeNull()
  })

  test("of the form can't change where it leads", async () => {
    const browser = withApple().browser()
    const answer = await sendForm(browser, {
      state: "a&callbackURL=https://evil.example",
      callbackURL: "https://evil.example",
      location: "https://evil.example",
    })
    const place = new URL(answer.headers.get("location")!, APP)
    expect(place.origin + place.pathname).toBe(APP + RETURN)
    expect([...place.searchParams.keys()]).toEqual(["state"])
  })

  test("a form of more than 4 KB is refused", async () => {
    const answer = await sendForm(withApple().browser(), {
      state: "x".repeat(5000),
    })
    expect(answer.status).toBe(413)
  })
})

describe("the iOS app", () => {
  test("signs in with what it got from Apple, and gets a token", async () => {
    const on = withApple()
    const phone = on.phone()
    const person = newPerson()
    const answer = await phone.post(FROM_APP, await apple.forApp(person))
    expect(answer.status).toBe(200)
    expect(answer.headers.getSetCookie()).toEqual([])
    const user = (await phone.user())!
    expect(await answer.json()).toEqual({
      token: expect.any(String),
      user: { id: user.id, email: person.email },
    })
    expect(user.email).toBe(person.email)
    expect(await nameOf(user.id)).toBe("")

    // The same account as on the web.
    const browser = on.browser()
    await viaApple(apple, browser, person)
    expect(await browser.user()).toEqual(user)
    expect(written()).toEqual([])
  })

  test.each<[string, Record<string, unknown>]>([
    ["for the web app", { aud: WEB }],
    ["for another app", { aud: "example.other" }],
    ["from somebody else than Apple", { iss: "https://evil.example" }],
    ["that has run out", { exp: start / 1000 - 60 }],
    ["that never runs out", { exp: undefined }],
    ["from over an hour ago", { iat: start / 1000 - 3700 }],
    ["from the future", { iat: start / 1000 + 60 }],
    ["with another nonce", { nonce: "another" }],
    ["without a nonce", { nonce: undefined }],
    ["about nobody", { sub: undefined }],
  ])("isn't signed in by a token %s", async (_, claims) => {
    const phone = withApple().phone()
    const body = await apple.forApp(newPerson(), claims)
    expect(await codeOf(await phone.post(FROM_APP, body))).toEqual([
      401,
      "INVALID_TOKEN",
    ])
    expect(phone.session.token).toBeUndefined()
    // It never gets as far as the code.
    expect(apple.asked).toEqual(["/auth/keys"])
  })

  test("isn't signed in by a token that Apple didn't sign", async () => {
    const phone = withApple().phone()
    const person = newPerson()
    const good = await apple.forApp(person)
    const claims = { ...person, aud: IOS, nonce: await sha256(good.nonce) }
    const shared = new TextEncoder().encode("x".repeat(32))
    const [head, , signature] = good.identityToken.split(".")
    const other = await identityToken({ ...claims, sub: "victim" })
    for (const token of [
      await identityToken(claims, { key: strangersKey }),
      await identityToken(claims, { key: strangersKey, kid: "other" }),
      await identityToken(claims, { key: shared, alg: "HS256" }),
      `${head}.${other.split(".")[1]}.${signature}`,
      `${btoa('{"alg":"none"}')}.${good.identityToken.split(".")[1]}.`,
      "nonsense",
    ])
      expect(
        await codeOf(
          await phone.post(FROM_APP, { ...good, identityToken: token })
        )
      ).toEqual([401, "INVALID_TOKEN"])
    expect((await phone.post(FROM_APP, good)).status).toBe(200)
  })

  test("may have a token from a clock that is a little ahead", async () => {
    const phone = withApple().phone()
    const body = await apple.forApp(newPerson(), { iat: start / 1000 + 20 })
    expect((await phone.post(FROM_APP, body)).status).toBe(200)
  })

  test("has to know the nonce, not just what the token shows of it", async () => {
    const phone = withApple().phone()
    const body = await apple.forApp(newPerson())
    const shown = { ...body, nonce: await sha256(body.nonce) }
    expect((await phone.post(FROM_APP, shown)).status).toBe(401)
    expect((await phone.post(FROM_APP, body)).status).toBe(200)
  })

  test("can use a code once, and only its own", async () => {
    const phone = withApple().phone()
    const [ann, ben] = [newPerson(), newPerson()]
    const anns = await apple.forApp(ann)
    expect((await phone.post(FROM_APP, anns)).status).toBe(200)
    expect(await codeOf(await phone.post(FROM_APP, anns))).toEqual([
      401,
      "INVALID_TOKEN",
    ])
    // A stolen token with a code of the thief's own.
    const bens = await apple.forApp(ben)
    const { authorizationCode } = await apple.forApp(ann)
    expect(
      (await phone.post(FROM_APP, { ...bens, authorizationCode })).status
    ).toBe(401)
    expect(await accountOf(ben.sub)).toBeNull()
  })

  test.each([
    { identityToken: undefined },
    { authorizationCode: undefined },
    { authorizationCode: "" },
    { authorizationCode: "x".repeat(1025) },
    { identityToken: "" },
    { nonce: "x".repeat(257) },
    { nonce: undefined },
    { nonce: "too-short" },
    { nonce: 1 },
  ])("has to send everything (%o)", async (wrong) => {
    const phone = withApple().phone()
    const body = { ...(await apple.forApp(newPerson())), ...wrong }
    expect(await codeOf(await phone.post(FROM_APP, body))).toEqual([
      400,
      "VALIDATION_ERROR",
    ])
    expect(apple.asked).toEqual([])
  })

  // So that an app that is newer than the server can still sign in.
  test("ignores fields it doesn't know", async () => {
    const phone = withApple().phone()
    const body = { ...(await apple.forApp(newPerson())), user: { name: "Ann" } }
    expect((await phone.post(FROM_APP, body)).status).toBe(200)
    expect(await nameOf((await phone.user())!.id)).toBe("")
  })

  test("hears that Apple is to blame, and can try again", async () => {
    const phone = withApple().phone()
    const body = await apple.forApp(newPerson())
    const fail = async (path: string, answer: () => Response) => {
      apple.says[path] = answer
      const got = await phone.post(FROM_APP, body)
      delete apple.says[path]
      expect(got.status).toBe(500)
      expect(await got.json()).toEqual({ error: "server-error" })
      return written().at(-2)
    }
    const token = "/auth/token"
    const offline = () => {
      throw new Error(`no route for ${body.authorizationCode}`)
    }
    expect(await fail("/auth/keys", offline)).toBe(
      "Apple: /auth/keys didn't answer"
    )
    expect(await fail(token, offline)).toBe("Apple: /auth/token didn't answer")
    expect(
      await fail(token, () =>
        Response.json({ error: "invalid_client" }, { status: 400 })
      )
    ).toBe("Apple: /auth/token answered 400 invalid_client")
    expect(
      await fail(token, () =>
        Response.json({ error: `Who is ${body.nonce}?` }, { status: 500 })
      )
    ).toBe("Apple: /auth/token answered 500")
    expect(await fail(token, () => Response.json({ id_token: "x" }))).toBe(
      "Apple: /auth/token left out a token"
    )
    expect(
      await fail(token, () =>
        Response.json({ error: "ann@mail.example" }, { status: 400 })
      )
    ).toBe("Apple: /auth/token answered 400")
    expect(await fail(token, () => new Response(null, { status: 302 }))).toBe(
      "Apple: /auth/token answered 302"
    )
    expect(written().filter((line) => line.startsWith("POST"))).toEqual(
      Array(7).fill(`POST ${FROM_APP} failed: AppleError`)
    )
    expect(written().join()).not.toMatch(/@|code-|eyJ|\.apple/)
    expect((await phone.post(FROM_APP, body)).status).toBe(200)
  })

  test("isn't sent to a page when the database fails", async () => {
    const { DB, failOn } = breakable()
    const phone = withApple({ DB }).phone()
    failOn('from "account"')
    const answer = await phone.post(FROM_APP, await apple.forApp(newPerson()))
    expect(answer.status).toBe(500)
    expect(answer.headers.get("location")).toBeNull()
  })

  test("and a browser each have their own way", async () => {
    const on = withApple()
    const body = await apple.forApp(newPerson())
    const wrongWays = [
      await on.browser().post(FROM_APP, body),
      await on.phone().post(START, {
        provider: "apple",
        callbackURL: "/?apple=sign-in",
      }),
    ]
    for (const answer of wrongWays) {
      expect(answer.status).toBe(400)
      expect(await answer.json()).toEqual({ error: "bad-request" })
    }
  })

  test("can sign in only so often", async () => {
    const phone = withApple().phone()
    for (let i = 0; i < 20; i++) await phone.post(FROM_APP, {})
    expect((await phone.post(FROM_APP, {})).status).toBe(429)
  })
})

describe("an account", () => {
  /** Signs in with Apple, one way and the other, and gives the user or null. */
  const ways = {
    web: async (on: ReturnType<typeof server>, person = newPerson()) => {
      const browser = on.browser()
      const place = await viaApple(apple, browser, person)
      return { user: await browser.user(), said: place }
    },
    app: async (on: ReturnType<typeof server>, person = newPerson()) => {
      const phone = on.phone()
      const answer = await phone.post(FROM_APP, await apple.forApp(person))
      const { code } = await answer.json<{ code?: string }>()
      return { user: await phone.user(), said: code }
    },
  }

  for (const way of ["web", "app"] as const) {
    test(`(${way}) is joined when Apple has verified its address`, async () => {
      for (const isVerified of [true, "true"]) {
        const on = withApple()
        const email = newAddress()
        const before = await (await signIn(on, undefined, email)).user()
        const person = {
          ...newPerson(email.toUpperCase()),
          email_verified: isVerified,
        }
        expect((await ways[way](on, person)).user).toEqual(before)
        // Also after the address at Apple has changed.
        const moved = { ...person, email: newAddress() }
        expect((await ways[way](on, moved)).user).toEqual(before)
        // The code still works, for the same account.
        const byCode = await signIn(on, undefined, email)
        expect(await byCode.user()).toEqual(before)
      }
    })

    test(`(${way}) is not reached with an address that Apple hasn't verified, nor made for one`, async () => {
      const on = withApple()
      const email = newAddress()
      const owner = await signIn(on, undefined, email)
      for (const address of [email, newAddress()])
        for (const isVerified of [false, "false", undefined, 1]) {
          const users = await count(`"user"`)
          const person = {
            ...newPerson(address),
            email_verified: isVerified as boolean,
          }
          expect(await ways[way](on, person)).toEqual({
            user: null,
            said:
              way === "web"
                ? "/?apple=sign-in&error=email_not_found"
                : "EMAIL_NOT_VERIFIED",
          })
          expect(await accountOf(person.sub)).toBeNull()
          expect(await count(`"user"`)).toBe(users)
        }
      expect(await owner.user()).toMatchObject({ email })
    })

    test(`(${way}) needs an address`, async () => {
      for (const email of [undefined, "", 5 as unknown as string]) {
        const person = { ...newPerson(), email }
        expect((await ways[way](withApple(), person)).user).toBeNull()
      }
    })

    test(`(${way}) of its own is made for a hidden address`, async () => {
      const on = withApple()
      const mine = await (await signIn(on)).user()
      const hidden = newPerson(`x${Date.now()}${way}@privaterelay.appleid.com`)
      const { user } = await ways[way](on, hidden)
      expect(user).toMatchObject({ email: hidden.email })
      expect(user!.id).not.toBe(mine!.id)
    })
  }

  test("whose own address was never verified isn't joined", async () => {
    // There is no way to such an account here. If there ever is one, somebody else could have made it.
    const on = withApple()
    for (const way of ["web", "app"] as const) {
      const email = newAddress()
      await signIn(on, undefined, email)
      await env.DB.prepare(
        `UPDATE "user" SET emailVerified = 0 WHERE email = ?1`
      )
        .bind(email)
        .run()
      const person = newPerson(email)
      expect((await ways[way](on, person)).user).toBeNull()
      expect(await accountOf(person.sub)).toBeNull()
    }
  })

  test("made with Apple can be signed in to by code", async () => {
    const on = withApple()
    const person = newPerson()
    const { user } = await ways.app(on, person)
    expect(await (await signIn(on, undefined, person.email)).user()).toEqual(
      user
    )
  })

  test("of two people at Apple stays theirs", async () => {
    const on = withApple()
    const [ann, ben] = [newPerson(), newPerson()]
    const { user: anns } = await ways.web(on, ann)
    const { user: bens } = await ways.app(on, ben)
    // Ben's Apple account now has Ann's old address. His account here is still the one he had.
    const { user } = await ways.web(on, { ...ben, email: ann.email })
    expect(user).toEqual(bens)
    expect(user).not.toEqual(anns)
  })

  test("keeps one token of each app, encrypted, and nothing else of Apple", async () => {
    const on = withApple()
    const person = newPerson()
    await ways.web(on, person)
    const first = (await accountOf(person.sub))!
    expect(first).toMatchObject({ providerId: "apple", appleAppToken: null })
    await ways.app(on, person)
    const row = (await accountOf(person.sub))!
    expect(row.appleWebToken).toBe(first.appleWebToken)
    await ways.web(on, person)
    expect((await accountOf(person.sub))!.appleWebToken).not.toBe(
      first.appleWebToken
    )
    for (const token of [row.appleWebToken, row.appleAppToken])
      expect(token).toMatch(/^[0-9a-f]{80,}$/)
    expect(row).toMatchObject({
      accessToken: null,
      refreshToken: null,
      idToken: null,
      scope: null,
      password: null,
    })
    expect(JSON.stringify(row)).not.toMatch(/refresh-|access-|eyJ|@/)
    expect(await count("account WHERE accountId = ?1", person.sub)).toBe(1)
  })
})

describe("the client secret", () => {
  test("is made for each of the two client ids, and again before it runs out", async () => {
    const on = withApple()
    const phone = on.phone()
    const person = newPerson()
    const fromApp = async () =>
      expect(
        (await phone.post(FROM_APP, await apple.forApp(person))).status
      ).toBe(200)
    await fromApp()
    vi.setSystemTime(start + HOUR - 5 * 60_000 - 1000)
    await fromApp()
    expect(new Set(apple.secrets).size).toBe(1)
    vi.setSystemTime(start + HOUR - 5 * 60_000)
    await fromApp()
    expect(new Set(apple.secrets).size).toBe(2)
    // Long after the first ones have run out. The fake Apple checks each.
    vi.setSystemTime(start + 200 * 24 * HOUR)
    await fromApp()
    await viaApple(apple, on.browser(), person)
    expect(new Set(apple.secrets).size).toBe(4)
  })
})

describe("without Apple's settings", () => {
  test.each<[string, Partial<Cloudflare.Env>]>([
    ["none", { ...blank() }],
    ["no team", { APPLE_TEAM_ID: "" }],
    ["a team that is none", { APPLE_TEAM_ID: "My team" }],
    ["a team with a space before", { APPLE_TEAM_ID: " TEAM000000" }],
    ["a team with a space after", { APPLE_TEAM_ID: "TEAM000000 " }],
    ["no key id", { APPLE_KEY_ID: "" }],
    ["a key id with a space before", { APPLE_KEY_ID: " KEY0000000" }],
    ["a key id with a space after", { APPLE_KEY_ID: "KEY0000000 " }],
    ["no key", { APPLE_PRIVATE_KEY: undefined }],
    ["a key that is none", { APPLE_PRIVATE_KEY: "AuthKey_KEY0000000.p8" }],
    ["no Services ID", { APPLE_SERVICES_ID: "" }],
    ["no App ID", { APPLE_APP_ID: "" }],
    ["one id for both", { APPLE_APP_ID: WEB }],
  ])("there is only signing in by email (%s)", async (_, wrong) => {
    const on = withApple(wrong)
    const browser = on.browser()
    expect(await (await browser.get("/api/v1/config")).json()).toEqual({
      signIn: { email: true, apple: false },
    })
    const answers = [
      await browser.post(START, {
        provider: "apple",
        callbackURL: "/?apple=sign-in",
      }),
      await on.phone().post(FROM_APP, await apple.forApp(newPerson())),
      await browser.get(`${RETURN}?state=x`),
    ]
    for (const answer of answers) {
      expect(answer.status).toBe(404)
      expect(await answer.json()).toEqual({ error: "not-found" })
    }
    expect((await sendForm(browser, { state: "x" })).status).toBe(403)
    expect(await (await signIn(on)).user()).not.toBeNull()
  })

  function blank() {
    return Object.fromEntries(
      Object.keys(APPLE_SETUP).map((name) => [name, ""])
    )
  }

  test("they are of no use without accounts, or elsewhere", async () => {
    const config = async (on: ReturnType<typeof server>, origin: string) =>
      (await on.browser({ origin }).get("/api/v1/config")).json()
    const both = (isThere: boolean) => ({
      signIn: { email: isThere, apple: isThere },
    })
    const on = withApple()
    expect(await config(on, APP)).toEqual(both(true))
    expect(await config(on, "https://preview.example")).toEqual(both(false))
    expect(await config(withApple({ APP_ORIGIN: "" }), APP)).toEqual(
      both(false)
    )
    expect(await config(withApple(LOCAL), LOCAL_APP)).toEqual(both(true))
    const elsewhere = on.browser({ origin: "https://preview.example" })
    expect((await sendForm(elsewhere, {})).status).toBe(503)
  })
})
