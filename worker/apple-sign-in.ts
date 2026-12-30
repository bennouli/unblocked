import type { BetterAuthPlugin } from "better-auth"
import {
  APIError,
  createAuthEndpoint,
  createAuthMiddleware,
} from "better-auth/api"
import { setSessionCookie } from "better-auth/cookies"
import { symmetricEncrypt } from "better-auth/crypto"
import {
  createAuthorizationURL,
  handleOAuthUserInfo,
  type OAuthProvider,
} from "better-auth/oauth2"

import { appleSignInSchema, appleStartSchema } from "../shared/protocol"
import { subjectOf, type Apple } from "./apple"
import { hex } from "./keyed-hash"

// Signing in with Apple as a plugin of Better Auth: docs/backend.md, "Apple". Better Auth has an Apple provider of its own.
// It isn't used, because it needs a client secret that somebody makes by hand twice a year, keeps the identity token and
// the user's name, takes any nonce that a stolen token shows, and leaves the iOS app without a token to revoke.
//
// Also loaded in Node, by scripts/auth-schema.ts.

/** How often one network address may start or finish signing in with Apple. `window` is in seconds. */
const LIMIT = { max: 20, window: 10 * 60 }

const NAME = "apple"

/** What the account row keeps: the token to revoke, encrypted, for each of the two client ids. */
const TOKEN_COLUMNS = {
  appleWebToken: { type: "string", required: false, returned: false },
  appleAppToken: { type: "string", required: false, returned: false },
} as const

const sha256 = async (text: string) =>
  hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)))

export function appleSignIn(apple: Apple, secret: string) {
  const encrypt = (data: string) => symmetricEncrypt({ key: secret, data })

  /** The redirect flow of a browser. Better Auth makes and checks the `state` and the nonce around it. */
  const provider: OAuthProvider<{ sub: string }> = {
    id: NAME,
    name: "Apple",
    requiresIdTokenNonce: true,
    accountSubject: ({ profile }) => profile.sub,
    createAuthorizationURL: ({ state, redirectURI, idTokenNonce }) =>
      createAuthorizationURL({
        id: NAME,
        options: { clientId: apple.servicesId },
        authorizationEndpoint: "https://appleid.apple.com/auth/authorize",
        redirectURI,
        state,
        nonce: idTokenNonce,
        responseType: "code",
        // Apple insists on a form for anything with a scope. Nobody's name is asked for.
        responseMode: "form_post",
        scopes: ["email"],
      }),
    // The tokens travel in `raw`: Better Auth stores those that have a place of their own, and only one is needed.
    validateAuthorizationCode: async ({ code, redirectURI }) => {
      const raw = await apple.exchange(apple.servicesId, code, redirectURI)
      return raw && { raw }
    },
    getUserInfo: async ({ raw, expectedIdTokenNonce }) => {
      const { identityToken } = raw as { identityToken: string }
      const user = await apple.verify(
        identityToken,
        apple.servicesId,
        expectedIdTokenNonce!
      )
      return (
        user && {
          // Without a verified address Better Auth stops here, before it looks for an account.
          user: { name: "", email: user.email, emailVerified: true },
          data: { sub: user.sub },
        }
      )
    },
    options: {
      getAccountFields: async ({ raw }) => ({
        appleWebToken: await encrypt(
          (raw as { refreshToken: string }).refreshToken
        ),
      }),
    },
  }

  return {
    id: "apple-sign-in",
    schema: { account: { fields: TOKEN_COLUMNS } },
    init: (context) => ({
      context: { socialProviders: [...context.socialProviders, provider] },
    }),
    rateLimit: [
      {
        pathMatcher: (path) =>
          path === "/sign-in/social" || path === "/sign-in/apple",
        ...LIMIT,
      },
    ],
    hooks: {
      before: [
        {
          matcher: ({ path }) => path === "/sign-in/social",
          // Better Auth takes much more here: other places to go back to, scopes, tokens.
          handler: createAuthMiddleware(async (ctx) => {
            const read = appleStartSchema.safeParse(ctx.body)
            if (!read.success)
              throw new APIError("BAD_REQUEST", {
                code: "VALIDATION_ERROR",
                message: "Invalid body",
              })
            const { callbackURL } = read.data
            return {
              context: {
                body: {
                  ...read.data,
                  errorCallbackURL: callbackURL,
                  disableRedirect: true,
                },
              },
            }
          }),
        },
      ],
    },
    endpoints: {
      /** The iOS app has been to Apple itself. The answer is the same as for an email code. */
      signInApple: createAuthEndpoint(
        "/sign-in/apple",
        { method: "POST", body: appleSignInSchema },
        async (ctx) => {
          const { identityToken, authorizationCode, nonce } = ctx.body
          const refuse = () => {
            throw new APIError("UNAUTHORIZED", {
              code: "INVALID_TOKEN",
              message: "Invalid token",
            })
          }
          // Only the hash of the nonce is in the token, so a stolen token doesn't tell what to send with it.
          const user =
            (await apple.verify(
              identityToken,
              apple.appId,
              await sha256(nonce)
            )) ?? refuse()
          if (!user.email)
            throw new APIError("FORBIDDEN", {
              code: "EMAIL_NOT_VERIFIED",
              message: "Email not verified",
            })
          // The code works once, so the same request can't sign in twice. And it is the only way to a token to revoke.
          const tokens =
            (await apple.exchange(apple.appId, authorizationCode)) ?? refuse()
          if (subjectOf(tokens.identityToken) !== user.sub) refuse()

          const { data, error } = await handleOAuthUserInfo(ctx, {
            // Better Auth takes `id` out again: it is Apple's, not the user's here.
            userInfo: {
              id: user.sub,
              name: "",
              email: user.email,
              emailVerified: true,
            },
            account: { providerId: NAME, accountId: user.sub },
            accountFields: {
              appleAppToken: await encrypt(tokens.refreshToken),
            },
          })
          if (!data) throw new Error(error)
          await setSessionCookie(ctx, data)
          const { id, email } = data.user
          return ctx.json({ token: data.session.token, user: { id, email } })
        }
      ),
    },
  } satisfies BetterAuthPlugin
}
