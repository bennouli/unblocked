import { betterAuth } from "better-auth"
import { waitUntil } from "cloudflare:workers"

import { appleConfigOf, createApple } from "./apple"
import { appleTokensOf, revokeTokens } from "./apple-tokens"
import { authOptions } from "./auth-options"
import { noteCodeRequest } from "./codes"
import { deleteAccount } from "./delete-account"
import { keyedHash } from "./keyed-hash"
import { sendSignInCode } from "./mail"
import { siteOf } from "./site"

export type Accounts = NonNullable<ReturnType<typeof createAccounts>>

/**
 * Sign-in and the database behind it, or null when anything they need is missing. Better Auth would make do: it would sign
 * sessions with a secret from its documentation, and keep users in memory.
 */
export function createAccounts(env: Partial<Cloudflare.Env>) {
  const { BETTER_AUTH_SECRET: secret, DB: database, GOALS_LIMIT: limit } = env
  const site = siteOf(env)
  if (!secret || !database || !limit || !site) return null

  const appleConfig = appleConfigOf(env)
  const apple = appleConfig && createApple(appleConfig)

  const auth = betterAuth(
    authOptions({
      secret,
      database,
      origin: site.origin,
      isOurs: site.isOurs,
      sendSignInCode: (mail) => sendSignInCode(site.codes, mail),
      mayBeSentACode: async ({ email, networkAddress }) => {
        const network = await keyedHash(
          secret,
          "network-address",
          networkAddress
        )
        return noteCodeRequest(database, { email, network }, Date.now())
      },
      deleteAccount: async (account) => {
        const tokens = await appleTokensOf(database, account.id)
        await deleteAccount(database, account)
        // Only now, and without waiting: whatever Apple does, the account goes. And one that couldn't be deleted keeps its
        // way to sign in.
        waitUntil(revokeTokens(apple, secret, tokens))
      },
      apple,
      inBackground: waitUntil,
    })
  )
  return { auth, database, limit, site, hasApple: apple !== null }
}
