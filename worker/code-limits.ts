/** A network address is an IPv4 address, or all IPv6 addresses that share their first 48 bits (worker/auth-options.ts). */
export const CODE_LIMITS = {
  /** A code is void this long after it was sent. The mail says so. */
  validMinutes: 5,
  /** A code is void after this many wrong guesses. */
  wrongGuesses: 3,
  /** One network address may ask for a code this often, and enter one as often. `window` is in seconds. */
  perNetworkAddress: { max: 5, window: 10 * 60 },
  /**
   * One email address is sent this many, whoever asks. This is what stops someone with many network addresses from
   * guessing the codes of an account without end.
   */
  perEmailAddress: { anHour: 5, aDay: 20 },
  /** How many are sent in a day beside that: for one network address, and to everybody together. */
  aDay: { perNetworkAddress: 20, overall: 100 },
} as const
