import { symmetricDecrypt } from "better-auth/crypto"

import type { Apple } from "./apple"

// The tokens that worker/apple-sign-in.ts left in an account, when it is deleted: docs/backend.md, "Apple".

/** What Apple has to be told when an account goes. Read before the account is deleted, used after. */
export async function appleTokensOf(database: D1Database, user: string) {
  const { results } = await database
    .prepare(
      "SELECT appleWebToken, appleAppToken FROM account WHERE userId = ?1"
    )
    .bind(user)
    .all<{ appleWebToken: string | null; appleAppToken: string | null }>()
  return results
}

/** Revokes the tokens, each with the client id that it was made for. Never fails: the account is gone already. */
export async function revokeTokens(
  apple: Apple | null,
  secret: string,
  accounts: Awaited<ReturnType<typeof appleTokensOf>>
) {
  const revoke = async (
    clientId: "servicesId" | "appId",
    kept: string | null
  ) => {
    if (!kept) return
    if (!apple)
      return console.error("Apple: not set up, so a token stays valid")
    const token = await symmetricDecrypt({ key: secret, data: kept }).catch(
      () => null
    )
    if (token === null)
      // Encrypted with a secret that was replaced since.
      return console.error("Apple: a token can't be read, so it stays valid")
    await apple.revoke(apple[clientId], token)
  }
  await Promise.all(
    accounts.flatMap(({ appleWebToken, appleAppToken }) => [
      revoke("servicesId", appleWebToken),
      revoke("appId", appleAppToken),
    ])
  )
}
