import { env } from "cloudflare:workers"
import { vi } from "vitest"

import type { Change, SyncResponse } from "../../shared/protocol"
import { createApp } from "../app"
import { checkAnswer } from "./contract"
import { terminal } from "./terminal"

/** Where the tests' Worker is deployed: APP_ORIGIN in vitest.server.config.mts. */
export const APP = "https://app.example"

/** What `pnpm start` sets, and where a browser sees such a Worker. */
export const LOCAL = { LOCAL_SIGN_IN: "yes" }
export const LOCAL_APP = "http://localhost:8787"

export type Server = ReturnType<typeof server>
export type Client = ReturnType<typeof createClient>

/**
 * The Worker as deployed, with a mailbox in place of the mail service. The limit on requests per minute goes by the real
 * clock, so it lets everything through unless a test brings its own.
 */
export function server(bindings: Partial<Cloudflare.Env> = {}) {
  const mailbox: EmailMessageBuilder[] = []
  const EMAIL = {
    send: async (message: EmailMessageBuilder) => {
      mailbox.push(message)
      return { messageId: "test" }
    },
  } as SendEmail
  const GOALS_LIMIT = { limit: async () => ({ success: true }) }
  const bound = { ...env, EMAIL, GOALS_LIMIT, ...bindings }
  const app = createApp(bound)
  const written = bound.LOCAL_SIGN_IN ? terminal() : () => []
  const lastWordTo = (email: string) =>
    mailbox.findLast(({ to }) => to === email)?.text ??
    written().findLast((line) => line.includes(email))

  return {
    /** A browser with the app open. */
    browser: (options: Options = {}) => createClient(app, "browser", options),
    /** A client that keeps its session as a token, like the iOS app. */
    phone: (options: Options = {}) => createClient(app, "phone", options),
    fetch: (path: string, init?: RequestInit) =>
      app.fetch(new Request(new URL(path, APP), init)),
    mailbox,
    /** The last code sent to an address. It leaves after the answer, so this waits for it. */
    codeFor: (email: string) =>
      vi.waitFor(() => {
        const word = lastWordTo(email)?.replace(email, "") ?? ""
        const code = /(?<!\d)\d{6}(?!\d)/.exec(word)?.[0]
        if (!code) throw new Error(`No code for ${email} yet`)
        return code
      }),
  }
}

interface Options {
  /** The address of the app. */
  origin?: string
  /** The network address. Each client has its own, unless a test says otherwise. */
  address?: string
}

let clients = 0

/** 198.18.0.0/15 is set aside for tests. */
const nextAddress = () => {
  const n = ++clients
  return `198.${18 + (n >> 16)}.${(n >> 8) & 255}.${n & 255}`
}

/** One client's side of the conversation. It keeps the cookies or the token that it gets, and sends them. */
function createClient(
  app: ReturnType<typeof createApp>,
  kind: "browser" | "phone",
  { origin = APP, address = nextAddress() }: Options
) {
  const cookies = new Map<string, { text: string; until: number }>()
  const session: { token?: string } = {}

  const send = async (
    method: string,
    path: string,
    body?: BodyInit | null,
    extra: Record<string, string | null> = {}
  ) => {
    const headers = new Headers({ "cf-connecting-ip": address })
    if (body != null) headers.set("content-type", "application/json")
    if (kind === "browser") {
      if (method !== "GET") headers.set("origin", origin)
      const held = [...cookies.values()].filter((x) => Date.now() < x.until)
      if (held.length)
        headers.set("cookie", held.map(({ text }) => text).join("; "))
    } else {
      headers.set("x-session", "token")
      if (session.token) headers.set("authorization", `Bearer ${session.token}`)
    }
    for (const [name, value] of Object.entries(extra))
      if (value === null) headers.delete(name)
      else headers.set(name, value)

    const answer = await app.fetch(
      new Request(origin + path, { method, headers, body })
    )
    await checkAnswer({ method, path, headers, body }, answer)

    if (kind === "browser")
      for (const cookie of answer.headers.getSetCookie()) {
        const seconds = Number(/;\s*max-age=(\d+)/i.exec(cookie)?.[1])
        cookies.set(cookie.slice(0, cookie.indexOf("=")), {
          text: cookie.split(";")[0],
          until: Date.now() + seconds * 1000,
        })
      }
    else session.token = answer.headers.get("set-auth-token") ?? session.token
    return answer
  }

  const get = (path: string, extra?: Record<string, string | null>) =>
    send("GET", path, undefined, extra)
  const post = (
    path: string,
    body?: unknown,
    extra?: Record<string, string | null>
  ) => send("POST", path, JSON.stringify(body), extra)

  return {
    send,
    get,
    post,
    session,
    /** The session cookie as it is sent, or undefined. */
    cookie: () => [...cookies.values()].find((x) => Date.now() < x.until)?.text,
    askForCode: (email: unknown) =>
      post("/api/auth/email-otp/send-verification-otp", {
        email,
        type: "sign-in",
      }),
    enterCode: (email: string, otp: string) =>
      post("/api/auth/sign-in/email-otp", { email, otp }),
    signOut: () => post("/api/auth/sign-out", {}),
    deleteAccount: () => post("/api/auth/delete-user", {}),
    /** The user that the client is signed in as, or null. */
    user: async () => {
      const answer = await get("/api/auth/get-session")
      return (
        (await answer.json<{ user: { id: string; email: string } } | null>())
          ?.user ?? null
      )
    },
    /** Syncs, and expects to be answered. */
    sync: async (...changes: Change[]) => {
      const answer = await post("/api/v1/goals/sync", { changes })
      if (!answer.ok)
        throw new Error(
          `Syncing failed: ${answer.status} ${await answer.text()}`
        )
      return (await answer.json<SyncResponse>()).answers
    },
    goals: (since?: string) =>
      get(`/api/v1/goals${since === undefined ? "" : `?since=${since}`}`),
  }
}

let addresses = 0

/** An email address that no other test has used. */
export const newAddress = () => `someone-${++addresses}@mail.example`

/** Signs a client in as its user would. Without an address, to a new account. */
export async function signIn(
  on: Server,
  client: Client = on.browser(),
  email = newAddress()
) {
  const asked = await client.askForCode(email)
  if (!asked.ok) throw new Error(`Asking for a code failed: ${asked.status}`)
  const entered = await client.enterCode(email, await on.codeFor(email))
  if (!entered.ok) throw new Error(`Signing in failed: ${entered.status}`)
  return client
}
