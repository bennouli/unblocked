import { BASE_ERROR_CODES, type BetterAuthOptions } from "better-auth"
import { APIError, createAuthMiddleware, getIP } from "better-auth/api"
import { bearer, emailOTP } from "better-auth/plugins"
import * as z from "zod"

import { APPLE_RETURNS } from "../shared/apple"
import type { Apple } from "./apple"
import { appleSignIn } from "./apple-sign-in"
import { CODE_LIMITS } from "./code-limits"
import { keyedHash } from "./keyed-hash"

// Also loaded in Node, by scripts/auth-schema.ts: nothing imported here may need the Workers runtime or its types.

const DAY = 24 * 60 * 60

/** What differs between the Worker, a developer's machine and the script that writes the migration. */
export interface AuthSetup {
  secret: string
  database: NonNullable<BetterAuthOptions["database"]>
  /** The address of the app. */
  origin: string
  isOurs(origin: string): boolean
  sendSignInCode(mail: { email: string; code: string }): Promise<void>
  /** Counts a code that is about to be sent, or says no. */
  mayBeSentACode(asked: {
    email: string
    networkAddress: string
  }): Promise<boolean>
  deleteAccount(account: { id: string; email: string }): Promise<void>
  /** null: nobody can sign in with Apple. */
  apple: Apple | null
  /** Keeps the Worker alive for work that goes on after the answer has left. */
  inBackground(work: Promise<unknown>): void
}

/** How long somebody may take at Apple, in seconds. Better Auth's note of the `state` lasts as long. */
const TIME_AT_APPLE = 10 * 60

/** Sign-in with a six-digit code or with Apple. A new address gets its account with its first sign-in. */
export function authOptions(setup: AuthSetup) {
  return {
    secret: setup.secret,
    database: setup.database,
    // Its protocol also decides whether the cookie is `Secure`.
    baseURL: setup.origin,
    // A developer's machine is opened on several addresses. worker/clients.ts has checked this already, for more requests.
    trustedOrigins: (request) => {
      const origin = request?.headers.get("origin")
      return origin && setup.isOurs(origin) ? [origin] : []
    },
    // 90 days from the last use, written once a day. `freshAge` is for deleting the account and counts from signing in.
    session: { expiresIn: 90 * DAY, updateAge: DAY, freshAge: DAY },
    user: {
      deleteUser: {
        enabled: true,
        // Better Auth deletes a user in several statements, which D1 can't make one step. So this does it first, and
        // Better Auth finds nothing left and ends the cookie.
        beforeDelete: setup.deleteAccount,
      },
    },
    databaseHooks: {
      session: {
        create: {
          // Nothing here uses them, so they aren't kept.
          before: async (session) => ({
            data: { ...session, ipAddress: "", userAgent: "" },
          }),
        },
      },
    },
    // By hand, because the default goes by NODE_ENV, which a Worker doesn't have. In the database, because the instances of
    // a Worker share no memory.
    rateLimit: { enabled: true, storage: "database" },
    // The Worker answers and logs unexpected errors itself (worker/app.ts). An error's words can repeat an address or a
    // code, and Better Auth would log them.
    onAPIError: {
      throw: true,
      // Back from Apple without a `state` that says where to.
      errorURL: APPLE_RETURNS[0],
    },
    logger: { disabled: true },
    hooks: {
      // After Better Auth's own limit per network address, and before it makes a code. A new code replaces the last one
      // and its count of wrong guesses, so a request that is refused must not get that far.
      before: createAuthMiddleware(async (ctx) => {
        if (ctx.path !== "/email-otp/send-verification-otp") return
        const { type, email } = (ctx.body ?? {}) as Record<string, unknown>
        // The plugin also makes codes for other uses, that nobody could enter here.
        if (type !== "sign-in")
          throw new APIError("BAD_REQUEST", {
            code: "VALIDATION_ERROR",
            message: '[body.type] Invalid option: expected "sign-in"',
          })
        // The plugin checks this only after the code has been counted, and has no limit on the length.
        if (!z.email().max(254).safeParse(email).success)
          throw APIError.from("BAD_REQUEST", BASE_ERROR_CODES.INVALID_EMAIL)
        const networkAddress =
          getIP(ctx.headers ?? new Headers(), ctx.context.options) ?? "none"
        const asked = { email: email as string, networkAddress }
        if (!(await setup.mayBeSentACode(asked)))
          throw new APIError("TOO_MANY_REQUESTS", {
            message: "Too many requests. Please try again later.",
          })
      }),
    },
    advanced: {
      // Written out, because the default is off where NODE_ENV says that these are tests.
      disableOriginCheck: false,
      // Binds a way to Apple and back to one browser. The default is half of what the note lasts.
      cookies: { state: { attributes: { maxAge: TIME_AT_APPLE } } },
      // Set by Cloudflare. One connection can have all IPv6 addresses that share 48 bits, so those count as one.
      ipAddress: {
        ipAddressHeaders: ["cf-connecting-ip"],
        ipv6Subnet: 48,
      },
      // For sending the mail. If the answer waited for it, its time would tell whether one was sent.
      backgroundTasks: { handler: setup.inBackground },
      // Better Auth would check the tables once and keep the verdict: an instance that started before the migrations were
      // applied would go on failing. worker/migrations.test.ts checks them instead.
      database: { validateSchema: false },
    },
    plugins: [
      emailOTP({
        otpLength: 6,
        expiresIn: CODE_LIMITS.validMinutes * 60,
        allowedAttempts: CODE_LIMITS.wrongGuesses,
        storeOTP: {
          hash: (code) => keyedHash(setup.secret, "sign-in-code", code),
        },
        rateLimit: CODE_LIMITS.perNetworkAddress,
        sendVerificationOTP: ({ email, otp }) =>
          setup.sendSignInCode({ email, code: otp }),
      }),
      // Sessions as tokens, for the iOS app; worker/clients.ts decides who gets one. Without `requireSignature` the bare
      // token would do as well, which is in the database and in answers that page scripts can read.
      bearer({ requireSignature: true }),
      ...(setup.apple ? [appleSignIn(setup.apple, setup.secret)] : []),
    ],
  } satisfies BetterAuthOptions
}
