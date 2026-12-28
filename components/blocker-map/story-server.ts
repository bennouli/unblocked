import { createTestAccount, type TestAccount } from "@/lib/test-server"
import { ERROR_STATUS, type ErrorCode } from "@/shared/protocol"

// Stands in for the network in stories: every request to /api ends here, and none gets out. The answers are those of
// docs/backend.md. There is one browser, and whoever signs in gets an account of their own.

/** The code that every mail has. */
export const CODE = "123456"

/** Where a user signs in with Apple. */
export const APPLE_PAGE = "https://appleid.apple.com/auth/authorize"

type Said = { status: number; body: unknown; headers?: Record<string, string> }

let accounts = new Map<string, TestAccount>()
let session: string | null = null
let isOnline = true
let said: Record<string, Said> = {}

/** The goals of an account on the server. The id of an account is its address up to the @. */
export function goalsOnServer(id: string) {
  const account = accounts.get(id) ?? createTestAccount()
  accounts.set(id, account)
  return account
}

/** From now on the network is there or not. The app hears of it when it is back. */
export function setOnline(online: boolean) {
  isOnline = online
  if (online) window.dispatchEvent(new Event("online"))
}

/** Whose session the browser has. */
export const setSession = (id: string | null) => void (session = id)

/** The server answers a path like this from now on. */
export function serverSays(
  path: string,
  status: number,
  body: unknown = {},
  headers?: Said["headers"]
) {
  said[path] = { status, body, headers }
}

/** The server also has signing in with Apple. */
export const seedApple = () =>
  serverSays("/api/v1/config", 200, { signIn: { email: true, apple: true } })

const error = (code: ErrorCode): Said => ({
  status: ERROR_STATUS[code],
  body: { error: code },
})
const ok = (body: unknown): Said => ({ status: 200, body })

const ROUTES: Record<string, (body: never, url: URL) => Said> = {
  "/api/v1/config": () => ok({ signIn: { email: true, apple: false } }),
  "/api/auth/email-otp/send-verification-otp": () => ok({ success: true }),
  "/api/auth/sign-in/email-otp": (body: { email: string; otp: string }) => {
    if (body.otp !== CODE) return { status: 400, body: { code: "INVALID_OTP" } }
    const [id] = body.email.split("@")
    session = id
    return ok({ user: { id, email: body.email } })
  },
  "/api/auth/sign-in/social": (body: { callbackURL: string }) =>
    ok({ url: `${APPLE_PAGE}?for=${body.callbackURL}`, redirect: false }),
  "/api/auth/get-session": () =>
    ok(session && { user: { id: session, email: `${session}@mail.example` } }),
  "/api/auth/sign-out": () => {
    session = null
    return ok({ success: true })
  },
  "/api/auth/delete-user": () => {
    accounts.delete(session!)
    session = null
    return ok({ success: true })
  },
  "/api/v1/goals/sync": (body: { changes: never }) =>
    ok({ answers: goalsOnServer(session!).sync(body.changes) }),
  "/api/v1/goals": (_, url) => {
    const since = url.searchParams.get("since") ?? undefined
    const page = goalsOnServer(session!).read(since)
    return page ? ok(page) : error("cursor-expired")
  },
}

function answerTo(url: URL, init: RequestInit): Said {
  const { pathname } = url
  if (said[pathname]) return said[pathname]
  const account = new Headers(init.headers).get("x-account")
  if (/\/(goals|delete-user)/.test(pathname) && account !== session)
    return error("not-signed-in")
  const body = JSON.parse((init.body as string | undefined) ?? "null") as never
  return ROUTES[pathname]?.(body, url) ?? error("not-found")
}

const { fetch: realFetch } = globalThis

/** Starts over: online, with nobody signed in and no goals. */
export function resetServer() {
  accounts = new Map()
  session = null
  isOnline = true
  said = {}
  // Storybook's own requests go through.
  window.fetch = async (input, init = {}) => {
    const url = new URL(
      input instanceof Request ? input.url : input,
      location.href
    )
    if (!url.pathname.startsWith("/api/")) return realFetch(input, init)
    if (!isOnline) throw new TypeError("Failed to fetch")
    const { status, body, headers } = answerTo(url, init)
    return Response.json(body, { status, headers })
  }
}
