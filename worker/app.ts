import { Hono, type Context } from "hono"
import { bodyLimit } from "hono/body-limit"
import { createMiddleware } from "hono/factory"

import { APPLE_RETURNS } from "../shared/apple"
import { MAX_REQUEST_BYTES } from "../shared/limits"
import {
  readCursor,
  readSyncRequest,
  type Config,
  type SyncResponse,
} from "../shared/protocol"
import { createAccounts, type Accounts } from "./accounts"
import { byKindOfClient, wantsToken } from "./clients"
import { errorAnswer } from "./errors"
import { readGoals, syncGoals } from "./goals"

const SIGN_OUT = "/api/auth/sign-out"
const DELETE_USER = "/api/auth/delete-user"
/** A browser starts signing in with Apple. */
const APPLE_START = "/api/auth/sign-in/social"
/** It comes back. This address is registered with Apple. */
const APPLE_RETURN = "/api/auth/callback/apple"
/** The iOS app has been to Apple itself. */
const APPLE_APP = "/api/auth/sign-in/apple"

/**
 * The routes of Better Auth that there are. It has many more, and some must not be reachable: those that use a code to set
 * a password or change an address, which no limit here covers.
 */
const AUTH_ROUTES = [
  "POST /api/auth/email-otp/send-verification-otp",
  "POST /api/auth/sign-in/email-otp",
  "GET /api/auth/get-session",
  `POST ${SIGN_OUT}`,
  `POST ${DELETE_USER}`,
]
/** Only where Apple is set up. `POST` to APPLE_RETURN isn't among them: `backFromApple` answers that. */
const APPLE_ROUTES = [
  `POST ${APPLE_START}`,
  `GET ${APPLE_RETURN}`,
  `POST ${APPLE_APP}`,
]

/** For a request to a route of Better Auth, which has no limit of its own. The largest real one has some 300 bytes. */
const MAX_AUTH_BYTES = 4 * 1024

/**
 * The path as it was sent, not as Hono decodes it: Better Auth counts requests by path, in a row for each, before it looks
 * whether there is such a route.
 */
const authRoutesOnly = ({ hasApple }: Accounts) => {
  const routes = hasApple ? [...AUTH_ROUTES, ...APPLE_ROUTES] : AUTH_ROUTES
  return createMiddleware(async (c, next) => {
    const { method, url } = c.req.raw
    return routes.includes(`${method} ${new URL(url).pathname}`)
      ? next()
      : errorAnswer("not-found")
  })
}

/** Refuses a larger body, by the size it names or as soon as it runs over. */
const noLargerThan = (maxSize: number) =>
  bodyLimit({ maxSize, onError: () => errorAnswer("request-too-large") })

/**
 * The log gets the request and the kind of error. Not the query, and from a deployed Worker not the error's words: they can
 * repeat what the request held.
 */
function serverError(c: Context, failure: string) {
  const { path, method } = c.req
  // Every path of the API that can fail is one of ours. Any other could be anything.
  const what = path.startsWith("/api/") ? path : "a page"
  console.error(`${method} ${what} failed: ${failure}`)
  return errorAnswer("server-error")
}

/**
 * Apple sends the browser back with a form, from its own page. That is the one request from another origin that is
 * answered, so this does nothing but ask the browser to come again, with a `GET`: it looks at no cookie, and anybody could
 * send a browser to that address. Only then does Better Auth check the `state` against the browser's cookie, which a form
 * from another page comes without.
 *
 * Takes along what is needed, and not the address that Apple adds the first time.
 */
async function backFromApple(c: Context) {
  const form = new URLSearchParams(await c.req.text())
  const query = new URLSearchParams()
  for (const name of ["state", "code", "error"]) {
    const value = form.get(name)
    if (value) query.set(name, value)
  }
  return c.redirect(`${APPLE_RETURN}?${query}`, 303)
}

/** What goes wrong now and then without anything being broken. The rest is worth a line in the log. */
const EXPECTED = [
  "user_cancelled_authorize",
  "state_mismatch",
  "state_not_found",
]

/** The end of the way back from Apple is a page, whatever happened: there is a person in front of it. */
async function endAtTheApp(c: Context, answer: Promise<Response>) {
  const failed = (failure: string) => {
    serverError(c, failure)
    return c.redirect(`${APPLE_RETURNS[0]}&error=failed`)
  }
  try {
    const { status, headers } = await answer
    const place = headers.get("location")
    if (!place) return failed(`Better Auth answered ${status}`)
    const error = new URLSearchParams(place.split("?")[1]).get("error")
    if (error !== null && !EXPECTED.includes(error))
      serverError(c, /^[a-z_]{1,40}$/.test(error) ? error : "another error")
    return answer
  } catch (error) {
    return failed(error instanceof Error ? error.name : "something else")
  }
}

interface SignedIn {
  Variables: { user: string }
}

/**
 * Whether the request is for this account. A client may name the one that it means with `x-account`: a browser has one
 * session for all its tabs, and somebody else can have signed in in another one. For the account that is named nobody is
 * signed in then: its goals must not end up in the other one, and the other one must not be deleted in its place.
 */
const isFor = (c: Context, user: string) =>
  (c.req.header("x-account") ?? user) === user

/** Lets only a signed-in user through. This is a use of the session, which may extend it; the answer has to say so. */
const signedIn = ({ auth }: Accounts) =>
  createMiddleware<SignedIn>(async (c, next) => {
    const { headers, response: session } = await auth.api.getSession({
      headers: c.req.raw.headers,
      returnHeaders: true,
    })
    if (!session) return errorAnswer("not-signed-in")
    c.set("user", session.user.id)
    if (isFor(c, session.user.id)) await next()
    else c.res = errorAnswer("not-signed-in")
    // Whatever the answer is. worker/clients.ts takes away what is not for this client.
    headers.forEach((value, name) => c.res.headers.append(name, value))
  })

const notTooOften = ({ limit }: Accounts) =>
  createMiddleware<SignedIn>(async (c, next) =>
    (await limit.limit({ key: c.var.user })).success
      ? next()
      : errorAnswer("too-many-requests")
  )

function addAccountRoutes(app: Hono, accounts: Accounts) {
  const { auth, database } = accounts

  app.all(
    "/api/auth/*",
    authRoutesOnly(accounts),
    noLargerThan(MAX_AUTH_BYTES),
    async (c) => {
      const session = () =>
        auth.api.getSession({
          headers: c.req.raw.headers,
          query: { disableRefresh: true },
        })
      if (c.req.path === DELETE_USER) {
        const current = await session()
        if (current && !isFor(c, current.user.id))
          return errorAnswer("not-signed-in")
      }
      if (c.req.path === APPLE_RETURN)
        return endAtTheApp(c, auth.handler(c.req.raw))
      // Each kind of client has its own way. The other one's would leave it with nothing.
      const isApp = wantsToken(c.req.raw.headers)
      if (c.req.path === (isApp ? APPLE_START : APPLE_APP))
        return errorAnswer("bad-request")
      const answer = await auth.handler(c.req.raw)
      // It also sends browsers to a page that says so. None of these requests is a browser going somewhere.
      if (answer.status >= 500 || answer.headers.has("location"))
        return serverError(c, `Better Auth answered ${answer.status}`)
      // Better Auth says so also when it could not delete the session, which then would go on.
      if (answer.ok && c.req.path === SIGN_OUT && (await session()))
        return serverError(c, "the session is still there")
      return answer
    }
  )

  const forOneAccount = [signedIn(accounts), notTooOften(accounts)] as const

  app.get("/api/v1/goals", ...forOneAccount, async (c) => {
    const since = readCursor(c.req.query())
    if (!since) return errorAnswer("bad-request")
    const page = await readGoals(database, c.var.user, since)
    return page ? c.json(page) : errorAnswer("cursor-expired")
  })

  app.post(
    "/api/v1/goals/sync",
    ...forOneAccount,
    noLargerThan(MAX_REQUEST_BYTES),
    async (c) => {
      const body = await c.req.json<unknown>().catch(() => null)
      const changes = readSyncRequest(body)
      if (!changes) return errorAnswer("bad-request")
      const now = Date.now()
      const answers = await syncGoals(database, c.var.user, changes, now)
      return answers
        ? c.json({ answers } satisfies SyncResponse)
        : errorAnswer("too-many-requests")
    }
  )
}

/** The server: everything under /api. A path that is a file in out/ never gets here. */
export function createApp(
  env: Partial<Cloudflare.Env> & Pick<Cloudflare.Env, "ASSETS">
) {
  const accounts = createAccounts(env)
  // Not under any other address that Cloudflare gives the Worker, such as that of a preview.
  const hasAccounts = (c: Context) =>
    accounts !== null && accounts.site.isOurs(new URL(c.req.raw.url).origin)
  const app = new Hono()

  // Nothing may keep an answer of the API. The same goes for the 404 page: public/_headers would let a browser keep it
  // for a year in place of a script that is missing while a new version is being deployed.
  app.use(async (c, next) => {
    await next()
    c.header("cache-control", "no-store")
  })

  app.get("/api/health", (c) => c.json({ ok: true }))
  app.get("/api/v1/config", (c) =>
    c.json({
      signIn: {
        email: hasAccounts(c),
        apple: hasAccounts(c) && accounts!.hasApple,
      },
    } satisfies Config)
  )

  const needsAccounts = createMiddleware(async (c, next) =>
    hasAccounts(c) ? next() : errorAnswer("unavailable")
  )
  app.use("/api/auth/*", needsAccounts)
  app.use("/api/v1/goals/*", needsAccounts)
  if (accounts) {
    // Before the check of the origin, and the only one that is.
    if (accounts.hasApple)
      app.post(APPLE_RETURN, noLargerThan(MAX_AUTH_BYTES), backFromApple)
    app.use("/api/*", byKindOfClient(accounts.site))
    addAccountRoutes(app, accounts)
  }

  app.all("/api/*", () => errorAnswer("not-found"))
  // Not a file either, so this is the exported 404 page.
  app.all("*", (c) => env.ASSETS.fetch(c.req.raw))

  // On a developer's machine the log is their terminal, and the error's words say what to fix.
  app.onError((error, c) =>
    serverError(
      c,
      accounts?.site.local ? `${error.name}: ${error.message}` : error.name
    )
  )

  return app
}
