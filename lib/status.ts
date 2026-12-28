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
