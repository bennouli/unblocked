import type { AppleReturnAddress } from "@/shared/apple"
import type { Change } from "@/shared/protocol"

import {
  readAnswers,
  readConfig,
  readErrorCode,
  readPage,
  readUser,
} from "./answers"
import type { AppleReturn } from "./address-bar"
import type { Account } from "./goal-storage"
import type { NotSynced, Reply, SyncServer } from "./sync-run"

// Everything that the app asks the server, over the network: docs/backend.md, "Accounts" and "Goals". The session is in a
// cookie that the browser sends by itself and that no script can see.

/** A request without an answer may not hold up the sync of every tab. */
const PATIENCE = 30_000

type Answer = {
  status: number
  body: unknown
  /** For how many seconds not to ask again, if the server says so. */
  retryAfter?: number
}

/** Asks, and gets an answer if there is one with JSON in it. */
async function ask(
  path: string,
  init: RequestInit = {}
): Promise<Answer | null> {
  try {
    const response = await fetch(path, {
      ...init,
      cache: "no-store",
      signal: AbortSignal.timeout(PATIENCE),
    })
    return {
      status: response.status,
      body: await response.json(),
      retryAfter: Number(response.headers.get("x-retry-after")) || undefined,
    }
  } catch {
    return null
  }
}

const post = (path: string, body: unknown, headers?: Record<string, string>) =>
  ask(path, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  })

// ---- signing in and out

type TooMany = "too-many" | "too-many-codes"

/** Why something about the account didn't work. The texts are in components/blocker-map/texts.ts. */
export type Problem =
  | { why: "no-answer" | "failed" | "unavailable" }
  | { why: "not-an-address" | "wrong-code" | "expired-code" | "used-up-code" }
  /** Codes have limits of their own. "too-many": anything else, such as starting at Apple. */
  | { why: TooMany; seconds?: number }
  /** For deleting the account: the sign-in is older than 24 hours, or over. */
  | { why: "sign-in-too-old" | "not-signed-in" }

const PROBLEMS: Record<string, Exclude<Problem["why"], TooMany>> = {
  INVALID_EMAIL: "not-an-address",
  INVALID_OTP: "wrong-code",
  OTP_EXPIRED: "expired-code",
  TOO_MANY_ATTEMPTS: "used-up-code",
  SESSION_EXPIRED: "sign-in-too-old",
  UNAUTHORIZED: "not-signed-in",
  "not-signed-in": "not-signed-in",
  unavailable: "unavailable",
}

function problemOf(
  answer: Answer | null,
  tooMany: TooMany = "too-many"
): Problem | null {
  if (!answer) return { why: "no-answer" }
  const { status, body, retryAfter } = answer
  if (status === 200) return null
  if (status === 429) return { why: tooMany, seconds: retryAfter }
  return { why: PROBLEMS[readErrorCode(body) ?? ""] ?? "failed" }
}

/** How one can sign in here. null: no answer. */
export async function waysToSignIn() {
  const answer = await ask("/api/v1/config")
  return readConfig(answer?.body)?.signIn ?? null
}

/** Has a code sent. The answer is the same whether or not the address has an account. */
export const askForCode = async (email: string) =>
  problemOf(
    await post("/api/auth/email-otp/send-verification-otp", {
      email,
      type: "sign-in",
    }),
    "too-many-codes"
  )

type SignedIn = { ok: true; user: Account } | { ok: false; problem: Problem }

/** Signs in, to a new account if the address has none. */
export async function enterCode(email: string, otp: string): Promise<SignedIn> {
  const answer = await post("/api/auth/sign-in/email-otp", { email, otp })
  const problem = problemOf(answer, "too-many-codes")
  if (problem) return { ok: false, problem }
  const user = readUser(answer?.body)
  return user
    ? { ok: true, user }
    : { ok: false, problem: { why: "no-answer" } }
}

/** The address of the page at Apple where the user can sign in. The browser comes back to this one. */
export async function startWithApple(
  to: AppleReturn["to"]
): Promise<{ ok: true; address: string } | { ok: false; problem: Problem }> {
  const callbackURL: AppleReturnAddress = `/?apple=${to}`
  const answer = await post("/api/auth/sign-in/social", {
    provider: "apple",
    callbackURL,
  })
  const problem = problemOf(answer)
  if (problem) return { ok: false, problem }
  const { url } = (answer?.body ?? {}) as { url?: unknown }
  return typeof url === "string" && url.startsWith("https://appleid.apple.com/")
    ? { ok: true, address: url }
    : { ok: false, problem: { why: "no-answer" } }
}

/** Who is signed in, which the page doesn't know when it is just back from Apple. */
export async function whoIsSignedIn(): Promise<SignedIn> {
  const answer = await ask("/api/auth/get-session")
  const problem = problemOf(answer)
  if (problem) return { ok: false, problem }
  const user = readUser(answer?.body)
  if (user) return { ok: true, user }
  const why = answer?.body === null ? "not-signed-in" : "no-answer"
  return { ok: false, problem: { why } }
}

export const endSession = async () =>
  problemOf(await post("/api/auth/sign-out", {}))

export const deleteAccount = async (account: string) =>
  problemOf(await post("/api/auth/delete-user", {}, forAccount(account)))

// ---- goals

/**
 * Names the account that the request is for. The cookie alone could be somebody else's by now, who signed in in another
 * tab: goals would mix, or the wrong account would be deleted. The server refuses that.
 */
const forAccount = (account: string) => ({ "x-account": account })

function replyOf<T>(
  answer: Answer | null,
  read: (body: unknown) => T | null
): Reply<T> {
  if (!answer) return { ok: false, why: "no-answer" }
  if (answer.status !== 200) {
    const code = readErrorCode(answer.body)
    const why: NotSynced =
      code === "not-signed-in" || code === "cursor-expired"
        ? code
        : code
          ? "failed"
          : "no-answer"
    return { ok: false, why }
  }
  const value = read(answer.body)
  return value === null ? { ok: false, why: "no-answer" } : { ok: true, value }
}

export const syncGoals: SyncServer["syncGoals"] = async (
  account: string,
  changes: Change[]
) =>
  replyOf(
    await post("/api/v1/goals/sync", { changes }, forAccount(account)),
    readAnswers
  )

export const readGoals: SyncServer["readGoals"] = async (
  account: string,
  since?: string
) =>
  replyOf(
    await ask(
      `/api/v1/goals${since === undefined ? "" : `?${new URLSearchParams({ since })}`}`,
      { headers: forAccount(account) }
    ),
    readPage
  )
