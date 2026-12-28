import { forgetCodeRequests } from "./codes"

/**
 * Deletes an account and everything the server holds of it, in one step. The rows of its user take all others with them
 * (`on delete cascade` in migrations/), except what is kept by address: codes that nobody entered, and the record of the
 * codes that were sent.
 */
export async function deleteAccount(
  database: D1Database,
  { id, email }: { id: string; email: string }
) {
  await database.batch([
    forgetCodeRequests(database, email),
    // The name that Better Auth's plugin gives a code. In full, because an address may contain `_` and `%`.
    database
      .prepare("DELETE FROM verification WHERE identifier = ?1")
      .bind(`sign-in-otp-${email.toLowerCase()}`),
    database.prepare(`DELETE FROM "user" WHERE id = ?1`).bind(id),
  ])
}
