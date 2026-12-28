import { CODE_LIMITS } from "./code-limits"

// The record of the sign-in codes that were sent.

const HOUR = 60 * 60 * 1000
const DAY = 24 * HOUR

/**
 * Notes that a code is about to be sent and says yes, or notes nothing and says no when that would be one too many.
 * `network` is a keyed hash. Counting and noting are one statement, so of two requests at once only one can get the last
 * place.
 */
export async function noteCodeRequest(
  database: D1Database,
  { email: address, network }: { email: string; network: string },
  now: number
) {
  // As Better Auth compares addresses.
  const email = address.toLowerCase()
  const { perEmailAddress, aDay } = CODE_LIMITS
  const noted = await database
    .prepare(
      `INSERT INTO codeRequest (email, sentAt, network)
       SELECT ?1, ?2, ?3
       WHERE (SELECT count(*) FROM codeRequest WHERE email = ?1 AND sentAt > ?2 - ?4) < ?6
         AND (SELECT count(*) FROM codeRequest WHERE email = ?1 AND sentAt > ?2 - ?5) < ?7
         AND (SELECT count(*) FROM codeRequest WHERE network = ?3 AND sentAt > ?2 - ?5) < ?8
         AND (SELECT count(*) FROM codeRequest WHERE sentAt > ?2 - ?5) < ?9
       RETURNING sentAt`
    )
    .bind(
      email,
      now,
      network,
      HOUR,
      DAY,
      perEmailAddress.anHour,
      perEmailAddress.aDay,
      aDay.perNetworkAddress,
      aDay.overall
    )
    .first()
  return noted !== null
}

/**
 * Takes an address out of the record of sent codes, for when its account is deleted: the record knows addresses, not
 * accounts. That a code was sent stays until the cleanup, because the limits for everybody count it.
 */
export const forgetCodeRequests = (database: D1Database, address: string) =>
  database
    .prepare("UPDATE codeRequest SET email = '' WHERE email = ?1")
    .bind(address.toLowerCase())
