import { DELETION_DAYS } from "../shared/limits"

const DAY = 24 * 60 * 60 * 1000

/**
 * Rows per statement, and statements of one kind per run: 100,000 rows a day of each kind, and well below the 1000 queries
 * that a run may make. What is left goes the next day.
 */
const PORTION = 1000
const PORTIONS = 100

/** ?1: older than this. ?2: how many. */
const next = (table: string, column: string) =>
  `SELECT rowid FROM ${table} WHERE ${column} < ?1 ORDER BY ${column}, rowid LIMIT ?2`

const removing = (table: string, column: string) =>
  `DELETE FROM ${table} WHERE rowid IN (${next(table, column)})`

/** Before the marks go: an account remembers the highest version it no longer has a mark for. */
const REMEMBER = `
  UPDATE goalAccount SET purged = max(purged, gone.version)
  FROM (
    SELECT userId, max(version) AS version FROM goal
    WHERE rowid IN (${next("goal", "deletedAt")}) GROUP BY userId
  ) AS gone
  WHERE goalAccount.userId = gone.userId`

/** Runs a batch again and again until its last statement finds fewer rows than a portion. */
async function inPortions(
  database: D1Database,
  statements: string[],
  before: number | string,
  portion: number,
  portions: number
) {
  for (let run = 0; run < portions; run++) {
    const results = await database.batch(
      statements.map((sql) => database.prepare(sql).bind(before, portion))
    )
    if (results.at(-1)!.meta.changes < portion) return
  }
}

/**
 * Removes what has run out by `now`: sessions, codes, what the limits count, deletion marks and the notes of applied
 * changes. Fails if any part does, after trying the others.
 */
export async function cleanUp(
  database: D1Database,
  now: number,
  portion = PORTION,
  portions = PORTIONS
) {
  const remove = (before: number | string, ...statements: string[]) =>
    inPortions(database, statements, before, portion, portions)
  // Better Auth keeps these times as ISO text, which sorts by time.
  const instant = new Date(now).toISOString()
  const deletions = now - DELETION_DAYS * DAY
  const done = await Promise.allSettled([
    remove(instant, removing("session", "expiresAt")),
    remove(instant, removing("verification", "expiresAt")),
    // No limit looks further back than a day.
    remove(now - DAY, removing("codeRequest", "sentAt")),
    remove(now - DAY, removing("rateLimit", "lastRequest")),
    remove(deletions, REMEMBER, removing("goal", "deletedAt")),
    remove(deletions, removing("appliedChange", "appliedAt")),
  ])
  if (done.some(({ status }) => status === "rejected"))
    // Without the causes: the platform logs this, and a database error may repeat what it was given.
    throw new Error("The cleanup failed")
}
