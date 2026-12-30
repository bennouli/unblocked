/** The line that tells whether changes are saved. "Saved" is only for what the server has. */
export function statusText(now: {
  /** The browser lets the app read its storage. */
  isReadable: boolean
  isSignedIn: boolean
  /** Some goals are changed and neither the server nor the device has them. */
  hasUnsaved: boolean
  /** Some goals are changed and the server doesn't have them. */
  hasUnsent: boolean
  /** All goals of the account were received once. */
  isComplete: boolean
}) {
  if (!now.isSignedIn)
    return now.isReadable ? "" : "Nothing is saved in this view."
  if (now.hasUnsaved) return "Not saved. Your next change tries again."
  if (now.hasUnsent) return "Saved on this device"
  return now.isComplete ? "Saved" : "Loading your goals…"
}

/** What to say when somebody is back from Apple and it didn't work. The reasons are Apple's, Better Auth's or our own. */
export function appleText(to: "sign-in" | "delete", why: string) {
  const text = () => {
    switch (why) {
      case "user_cancelled_authorize":
        return "You didn't sign in with Apple. You can try again, or use your email address."
      case "email_not_found":
        return "Apple didn't share an email address that it has checked. Use your email address here instead."
      case "state_mismatch":
        return "That took too long, or it began in another browser. Try again."
      case "no-answer":
        return "No connection. Try again when you're online."
      default:
        return "Signing in with Apple didn't work. Try again in a moment, or use your email address."
    }
  }
  return to === "delete" ? `Nothing was deleted. ${text()}` : text()
}
