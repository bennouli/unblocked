import {
  enter,
  forget,
  leave,
  sessionEnded,
  syncNow,
  unsentOf,
} from "./goal-store"
import { goTo, type AppleReturn } from "./address-bar"
import type { CurrentAccount } from "./goal-storage"
import {
  deleteAccount,
  enterCode,
  startWithApple,
  type Problem,
} from "./server"

// What the user can do with the account. Each says what went wrong, or null.

export async function signIn(
  email: string,
  code: string
): Promise<Problem | null> {
  const answer = await enterCode(email, code)
  if (!answer.ok) return answer.problem
  enter(answer.user)
  return null
}

/** Leaves the page for Apple's. lib/goal-store.ts goes on when the user is back. */
export async function goToApple(
  to: AppleReturn["to"]
): Promise<Problem | null> {
  const start = await startWithApple(to)
  if (!start.ok) return start.problem
  goTo(start.address)
  return null
}

/**
 * Signs out: ends the session at the server, then removes the goals from the device. Without an answer from the server
 * nothing changes, because only the server can end the session: no script can remove its cookie.
 *
 * `unsent`: so many goals have changes that would be lost. Nothing has changed then, and `anyway` goes ahead.
 */
export async function signOut(
  at: CurrentAccount,
  anyway: boolean
): Promise<Problem | { unsent: number } | null> {
  if (!anyway && unsentOf(at)) {
    // Often it is only the last change, which was about to be sent.
    await syncNow()
    const unsent = unsentOf(at)
    if (unsent) return { unsent }
  }
  return leave(at)
}

/** Deletes the account with everything in it, on the server and then on this device. */
export async function removeAccount(
  at: CurrentAccount
): Promise<Problem | null> {
  const problem = await deleteAccount(at.id)
  if (problem?.why === "not-signed-in") sessionEnded(at)
  if (!problem) forget(at, "Your account and your goals are deleted.")
  return problem
}

/** Deletes the account when its sign-in was too old for that, with a new code. */
export async function removeAccountWithCode(
  at: CurrentAccount,
  code: string
): Promise<Problem | null> {
  const answer = await enterCode(at.email, code)
  if (!answer.ok) return answer.problem
  if (answer.user.id === at.id) return removeAccount(at)
  // It was deleted on another device, and the code has just made a new one with the same address. That one stays.
  enter(answer.user)
  return null
}
