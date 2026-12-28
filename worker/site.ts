import * as z from "zod"

import type { CodeDelivery } from "./mail"

/** Where the Worker serves accounts, and how its sign-in codes travel. */
export interface Site {
  local: boolean
  codes: CodeDelivery
  /** Its address, for Better Auth. */
  origin: string
  /** Whether an origin is the app's own: that of the page that makes a request, or that the request is made to. */
  isOurs(origin: string): boolean
}

const PART = "(?:25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)"

/** Over plain http, a host that only a developer's machine or its own network has. */
const LOCAL_ORIGIN = new RegExp(
  `^http://(?:${[
    // Every machine resolves these to itself.
    "(?:[a-z0-9-]+\\.)*localhost",
    `127(?:\\.${PART}){3}`,
    "\\[::1\\]",
    // The private networks.
    `10(?:\\.${PART}){3}`,
    `172\\.(?:1[6-9]|2\\d|3[01])(?:\\.${PART}){2}`,
    `192\\.168(?:\\.${PART}){2}`,
  ].join("|")})(?::\\d+)?$`
)

/** An https origin as a browser writes it, so that comparing texts is enough. */
const isPublicOrigin = (text: string) =>
  text.startsWith("https://") && URL.parse(text)?.origin === text

/** Shorter ones are too easy to guess. The example in .dev.vars.example is, on purpose. */
const SHORTEST_SECRET = 32

/**
 * null: something is missing, so there are no accounts.
 *
 * LOCAL_SIGN_IN makes the Worker a developer's own: codes go to the terminal. On a deployed Worker it can't do that. A
 * Worker at Cloudflare is always reached under a public host, and a local one has accounts only for requests to local
 * hosts (`isOurs`, in worker/app.ts). So there it switches accounts off.
 */
export function siteOf(env: Partial<Cloudflare.Env>): Site | null {
  if (env.LOCAL_SIGN_IN)
    return {
      local: true,
      codes: { to: "terminal" },
      origin: "http://localhost:3000",
      isOurs: (origin) => LOCAL_ORIGIN.test(origin),
    }

  const { APP_ORIGIN, MAIL_FROM, EMAIL, BETTER_AUTH_SECRET } = env
  if (
    !EMAIL ||
    !APP_ORIGIN ||
    !isPublicOrigin(APP_ORIGIN) ||
    !z.email().safeParse(MAIL_FROM).success ||
    (BETTER_AUTH_SECRET?.length ?? 0) < SHORTEST_SECRET
  )
    return null
  return {
    local: false,
    codes: { to: "mailbox", through: EMAIL, from: MAIL_FROM! },
    origin: APP_ORIGIN,
    isOurs: (origin) => origin === APP_ORIGIN,
  }
}
