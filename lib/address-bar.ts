import { APPLE_RETURNS } from "@/shared/apple"

// The page's own address, and leaving for another: only signing in with Apple needs either. The stories mock this module.

/** The user is back from Apple. */
export type AppleReturn = {
  /** What they went there for. */
  to: "sign-in" | "delete"
  /** Why it didn't work, in the words of Better Auth or Apple. Never to be shown: anybody can write an address. */
  error: string | null
}

export function readAppleReturn(search: string): AppleReturn | null {
  const query = new URLSearchParams(search)
  const to = query.get("apple")
  return APPLE_RETURNS.some((address) => address === `/?apple=${to}`)
    ? { to: to as AppleReturn["to"], error: query.get("error") }
    : null
}

/** Whether the user is just back from Apple. Says so once: a reload is an ordinary visit. */
export function takeAppleReturn() {
  const back = readAppleReturn(location.search)
  if (back) history.replaceState(history.state, "", location.pathname)
  return back
}

export const goTo = (address: string) => location.assign(address)
