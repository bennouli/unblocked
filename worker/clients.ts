import { createMiddleware } from "hono/factory"

import { errorAnswer } from "./errors"
import type { Site } from "./site"

// The two kinds of clients: docs/backend.md, "Accounts". A browser has its session in a cookie that no script can read.
// Another client, such as the iOS app, has it as a token.

/** Where Better Auth's `bearer` plugin puts the token: on every answer that sets the session cookie. */
const TOKEN = "set-auth-token"

/** A client that sends a token, or `x-session: token` to get one. */
export const wantsToken = (headers: Headers) =>
  headers.has("authorization") || headers.get("x-session") === "token"

const READS = ["GET", "HEAD", "OPTIONS"]

/** Tells the two kinds apart, and gives each only what is meant for it. */
export const byKindOfClient = ({ isOurs }: Site) =>
  createMiddleware(async (c, next) => {
    const { method, headers } = c.req.raw
    const origin = headers.get("origin")
    const token = wantsToken(headers)

    // A browser names the page that makes a request, on every one that may change something, and sends its cookies along
    // whatever page that is.
    if (!READS.includes(method)) {
      const allowed =
        origin === null ? token || !headers.has("cookie") : isOurs(origin)
      if (!allowed) return errorAnswer("bad-origin")
    }

    // Nothing looks at the cookies of a token client. So a script on our own page can't trade its cookie for a token
    // either: not every request of a page has an `Origin`.
    if (token) {
      const others = new Headers(headers)
      others.delete("cookie")
      c.req.raw = new Request(c.req.raw, { headers: others })
    }

    await next()

    if (token) c.header("set-cookie", undefined)
    if (!token || origin !== null) c.header(TOKEN, undefined)
    c.header("access-control-expose-headers", undefined)
  })
