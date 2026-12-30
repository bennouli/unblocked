import type { Problem } from "@/lib/server"
import { MAX_GOALS, MAX_STEPS } from "@/shared/limits"

/** What to tell somebody when something about their account didn't work. */
export function problemText(problem: Problem) {
  switch (problem.why) {
    case "no-answer":
      return "No connection. Try again when you're online."
    case "failed":
      return "That didn't work. Try again in a moment."
    case "unavailable":
      return "Signing in isn't possible here right now."
    case "not-an-address":
      return "That doesn't look like an email address."
    case "wrong-code":
      return "That code doesn't work. Check the mail, or get a new one."
    case "expired-code":
      return "That code has run out. Get a new one."
    case "used-up-code":
      return "Too many wrong tries for this code. Get a new one."
    case "too-many":
    case "too-many-codes": {
      const what = problem.why === "too-many-codes" ? "a lot of codes" : "a lot"
      const minutes = Math.ceil((problem.seconds ?? 0) / 60)
      const next = !minutes
        ? "Take a break and go on later."
        : `You can go on in ${minutes === 1 ? "a minute" : `${minutes} minutes`}.`
      return `That was ${what} in a short time. ${next}`
    }
    case "sign-in-too-old":
    case "not-signed-in":
      return "Your sign-in has ended. Sign in again first."
  }
}

/**
 * Why a goal is only on this device and what the user can do about it. undefined: nothing, it is only a matter of time.
 * The reasons are in shared/protocol.ts.
 */
export function refusalText(reason: string | undefined) {
  switch (reason) {
    case undefined:
    case "busy":
      return undefined
    case "too-large":
      return `This goal is only on this device: it is too big for your account. Delete some of its steps, there may be ${MAX_STEPS}.`
    case "merge-too-large":
      return "This goal is only on this device: with what you added on another one it is too big. Delete some steps you don't need."
    case "account-full":
      return `This goal is only on this device: your account is full. Delete a goal you don't need, there may be ${MAX_GOALS}.`
    default:
      return "This goal is only on this device: your account can't take it as it is."
  }
}

/** `1 goal`, `2 goals`. */
export const goalCount = (n: number) => `${n} goal${n === 1 ? "" : "s"}`
