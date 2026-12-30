// The web app's way back from Apple: docs/backend.md, "Apple". Free of zod, because the app reads this too.

/**
 * Where a browser may come back to, and what it was there for: to sign in, or to delete the account, which needs a recent
 * sign-in. Nothing else is accepted, so nobody can send a user elsewhere. If it didn't work, `error` is added.
 */
export const APPLE_RETURNS = ["/?apple=sign-in", "/?apple=delete"] as const
export type AppleReturnAddress = (typeof APPLE_RETURNS)[number]
