import { expect, test } from "vitest"

import {
  APPLE_SETUP,
  fakeApple,
  FROM_APP,
  leave,
  newPerson,
} from "./test/apple"
import { checkAnswer, operations } from "./test/contract"
import { newAddress, server } from "./test/server"

// The clients of the tests check every answer against docs/openapi.json. This is about the document covering the API, and
// about that check.

const GOAL = {
  root: "g",
  nodes: { g: { t: "Hi", n: [], a: false, d: false } },
  doing: null,
  stuck: { blocker: 0, start: 0 },
  at: 1,
}

test("every route in docs/openapi.json is there and does what it says", async () => {
  const apple = fakeApple()
  const on = server(APPLE_SETUP)
  const seen: string[] = []
  const done = async (route: string, answer: Response | Promise<Response>) => {
    expect((await answer).status, route).toBe(200)
    seen.push(route)
  }

  const phone = on.phone()
  const email = newAddress()
  await done("GET /api/v1/config", phone.get("/api/v1/config"))
  await done(
    "POST /api/auth/email-otp/send-verification-otp",
    phone.askForCode(email)
  )
  await done(
    "POST /api/auth/sign-in/email-otp",
    phone.enterCode(email, await on.codeFor(email))
  )
  await done("GET /api/auth/get-session", phone.get("/api/auth/get-session"))
  await done(
    "POST /api/v1/goals/sync",
    phone.post("/api/v1/goals/sync", {
      changes: [
        { id: "c1", goalId: "a", base: null, goal: GOAL },
        { id: "c2", goalId: "b", base: null, goal: null },
        { id: "c3", goalId: "c", base: null, goal: {} },
      ],
    })
  )
  await done("GET /api/v1/goals", phone.goals())
  await done("POST /api/auth/delete-user", phone.deleteAccount())
  await done(
    `POST ${FROM_APP}`,
    phone.post(FROM_APP, await apple.forApp(newPerson()))
  )
  await done("POST /api/auth/sign-out", phone.signOut())
  // Throws if it isn't answered with 200.
  await leave(on.browser())
  seen.push("POST /api/auth/sign-in/social")

  expect(seen.sort()).toEqual([...operations].sort())
})

test("an answer that the document doesn't allow is noticed", async () => {
  const check = (
    asked: string,
    answer: Response,
    { headers = {}, body }: { headers?: HeadersInit; body?: unknown } = {}
  ) => {
    const [method, path] = asked.split(" ")
    return checkAnswer(
      {
        method,
        path,
        headers: new Headers(headers),
        body: JSON.stringify(body),
      },
      answer
    )
  }
  const config = { signIn: { email: true, apple: true } }
  const signedIn = { token: "t", user: { id: "u", email: "e" } }
  const sync = "POST /api/v1/goals/sync"
  const enter = "POST /api/auth/sign-in/email-otp"
  const body = { email: "a@mail.example", otp: "1" }
  const withToken = { headers: { "set-auth-token": "t" } }
  const phone = { headers: { "x-session": "token" }, body }

  await check("GET /api/v1/config", Response.json(config))
  await check(enter, Response.json(signedIn), { body })
  await check(enter, Response.json(signedIn, withToken), phone)
  await check("GET /api/other", new Response("x", { status: 418 }))

  const wrong = [
    check("GET /api/v1/config", Response.json({ signIn: { email: true } })),
    check("GET /api/v1/config", Response.json(config, { status: 401 })),
    check("GET /api/v1/config", Response.json(config, withToken)),
    check(sync, Response.json({ code: "X" }, { status: 400 })),
    check(sync, Response.json({ answers: [{ id: "a", status: "ok" }] })),
    check(sync, Response.json({ answers: [] }), { body: { changes: [{}] } }),
    check(enter, Response.json(signedIn, withToken), { body }),
    check(enter, Response.json(signedIn), phone),
  ]
  for (const one of wrong)
    await expect(one).rejects.toThrow("isn't as in docs/openapi.json")
})
