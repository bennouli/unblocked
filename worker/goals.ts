import type { Goal } from "../lib/graph"
import { goalBytes } from "../shared/goal"
import {
  MAX_ACCOUNT_BYTES,
  MAX_CHANGES_A_DAY,
  MAX_GOALS,
  PAGE_BYTES,
  PAGE_GOALS,
} from "../shared/limits"
import { merge } from "../shared/merge"
import {
  cursorText,
  refusal,
  type Change,
  type Cursor,
  type GoalsPage,
  type readSyncRequest,
  type SyncAnswer,
} from "../shared/protocol"
import { hex } from "./keyed-hash"

// Every statement here has the user of the session as ?1, and asks for no row without it.

const DAY = 24 * 60 * 60 * 1000

const goalOf = (json: string | null) =>
  JSON.parse(json ?? "null") as Goal | null

// ---- writing

/**
 * How often a change is tried while others keep changing the goal. Each time takes 4 queries, and a request with
 * MAX_CHANGES may not run more than 1000.
 */
const ATTEMPTS = 4

/** Makes sure that the account has a counter, and gives the number of changes it has made today. */
const BEGIN = `
  INSERT INTO goalAccount (userId, day) VALUES (?1, ?2)
  ON CONFLICT (userId) DO UPDATE SET
    changes = CASE WHEN day < excluded.day THEN 0 ELSE changes END,
    day = max(day, excluded.day)
  RETURNING changes`

/** What a change needs to know: the account's totals, the goal, and whether the change was applied before. */
const READ = `
  SELECT a.goals, a.bytes, g.version, g.bytes AS goalBytes, g.json,
    c.content AS appliedContent, c.version AS appliedVersion
  FROM goalAccount a
  LEFT JOIN goal g ON g.userId = a.userId AND g.id = ?2
  LEFT JOIN appliedChange c ON c.userId = a.userId AND c.id = ?3
  WHERE a.userId = ?1`

interface Found {
  goals: number
  bytes: number
  version: number | null
  goalBytes: number | null
  json: string | null
  appliedContent: string | null
  appliedVersion: number | null
}

/**
 * Notes the change as applied, with the account's next version. Only if the goal is still at the version that was read,
 * there is room, and the change has not been applied by another request meanwhile. The next two statements do nothing
 * without this note: it is the only one with a version above the counter, until COUNT raises that.
 */
const NOTE = `
  INSERT INTO appliedChange (userId, id, content, version, appliedAt)
  SELECT a.userId, ?2, ?4, a.counter + 1, ?5
  FROM goalAccount a LEFT JOIN goal g ON g.userId = a.userId AND g.id = ?3
  WHERE a.userId = ?1 AND g.version IS ?6 AND a.goals <= ?7 AND a.bytes <= ?8
  ON CONFLICT DO NOTHING
  RETURNING version`

const WRITE = `
  INSERT INTO goal (userId, id, version, bytes, deletedAt, json)
  SELECT c.userId, ?3, c.version, ?4, ?5, ?6
  FROM appliedChange c JOIN goalAccount a ON a.userId = c.userId
  WHERE c.userId = ?1 AND c.id = ?2 AND c.version > a.counter
  ON CONFLICT (userId, id) DO UPDATE SET
    version = excluded.version, bytes = excluded.bytes, deletedAt = excluded.deletedAt, json = excluded.json`

const COUNT = `
  UPDATE goalAccount SET
    counter = counter + 1, goals = goals + ?3, bytes = bytes + ?4, changes = changes + 1
  WHERE userId = ?1 AND EXISTS (
    SELECT 1 FROM appliedChange WHERE userId = ?1 AND id = ?2 AND version > goalAccount.counter)`

/** A change as a hash, to tell whether it is the same one that comes again. A client may order the steps differently. */
async function contentOf({ goalId, base, goal }: Change) {
  const text = JSON.stringify([goalId, base, goal], (_, value) =>
    value === null || typeof value !== "object" || Array.isArray(value)
      ? value
      : Object.fromEntries(
          Object.keys(value)
            .sort()
            .map((key) => [key, value[key]])
        )
  )
  const bytes = new TextEncoder().encode(text)
  return hex(await crypto.subtle.digest("SHA-256", bytes))
}

/** The most that an account may have before `more` is added. Taking away is always possible. */
const roomFor = (more: number, limit: number) =>
  more > 0 ? limit - more : Number.MAX_SAFE_INTEGER

async function applyChange(
  database: D1Database,
  user: string,
  change: Change,
  now: number
): Promise<SyncAnswer> {
  const { id, goalId } = change
  const content = await contentOf(change)
  const ok = (version: number, goal: Goal | null): SyncAnswer => ({
    id,
    status: "ok",
    version,
    goal,
  })

  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    // Nothing is found if the account was deleted a moment ago. The request then fails here.
    const found = (await database
      .prepare(READ)
      .bind(user, goalId, id)
      .first<Found>())!
    const stored = goalOf(found.json)
    if (found.appliedVersion !== null)
      return found.appliedContent === content
        ? // The goal has no version any more if it was deleted long ago.
          ok(found.version ?? found.appliedVersion, stored)
        : refusal(id, "invalid")

    const merged = merge(change.base, stored, change.goal)
    if (!merged.ok) return refusal(id, merged.reason)
    const { goal } = merged

    const bytes = goal ? goalBytes(goal) : 0
    const moreGoals = Number(goal !== null) - Number(stored !== null)
    const moreBytes = bytes - (found.goalBytes ?? 0)
    const mostGoals = roomFor(moreGoals, MAX_GOALS)
    const mostBytes = roomFor(moreBytes, MAX_ACCOUNT_BYTES)
    if (found.goals > mostGoals || found.bytes > mostBytes)
      return refusal(id, "account-full")

    // One transaction. Also when the goal stays as it is: if the change came again later, unknown, it would undo what
    // another device did since.
    const [noted] = await database.batch<{ version: number }>([
      database
        .prepare(NOTE)
        .bind(
          user,
          id,
          goalId,
          content,
          now,
          found.version,
          mostGoals,
          mostBytes
        ),
      database
        .prepare(WRITE)
        .bind(
          user,
          id,
          goalId,
          bytes,
          goal ? null : now,
          goal && JSON.stringify(goal)
        ),
      database.prepare(COUNT).bind(user, id, moreGoals, moreBytes),
    ])
    if (noted.results.length) return ok(noted.results[0].version, goal)
  }
  return refusal(id, "busy")
}

type ReadChanges = NonNullable<ReturnType<typeof readSyncRequest>>

/** Applies changes in order, each on its own. null: that could be more than the account may make in a day. */
export async function syncGoals(
  database: D1Database,
  user: string,
  changes: ReadChanges,
  now: number
): Promise<SyncAnswer[] | null> {
  const today = await database
    .prepare(BEGIN)
    .bind(user, Math.floor(now / DAY))
    .first<number>("changes")
  if (today! + changes.length > MAX_CHANGES_A_DAY) return null

  const answers: SyncAnswer[] = []
  for (const read of changes)
    answers.push(
      read.ok
        ? await applyChange(database, user, read.change, now)
        : refusal(read.id, read.reason)
    )
  return answers
}

// ---- reading

/** The goals of one page. How long it gets is decided by the sizes alone, without reading a goal that is not on it. */
const PAGE = `
  SELECT id, version, json FROM goal
  WHERE userId = ?1 AND version > ?2 AND version <= (
    SELECT max(version) FROM (
      SELECT version, sum(bytes) OVER (ORDER BY version) - bytes AS before FROM (
        SELECT version, bytes FROM goal WHERE userId = ?1 AND version > ?2 ORDER BY version LIMIT ?3))
    WHERE before <= ?4)
  ORDER BY version`

const ACCOUNT = `
  SELECT counter, purged, (SELECT max(version) FROM goal WHERE userId = ?1) AS last
  FROM goalAccount WHERE userId = ?1`

/**
 * What changed since the cursor. null: the cursor is expired, or the account never gave it out.
 *
 * Both queries are one transaction, and every write takes the next version. So a goal that changes while a client reads
 * page after page moves to a later page, and the cursor at the end is never ahead of what the client has seen.
 */
export async function readGoals(
  database: D1Database,
  user: string,
  since: Cursor
): Promise<GoalsPage | null> {
  const [page, accounts] = await database.batch([
    database.prepare(PAGE).bind(user, since.version, PAGE_GOALS, PAGE_BYTES),
    database.prepare(ACCOUNT).bind(user),
  ])
  const goals = page.results as { id: string; version: number; json: string }[]
  const [account] = accounts.results as {
    counter: number
    purged: number
    last: number | null
  }[]
  const { counter, purged, last } = account ?? { counter: 0, purged: 0 }

  // Who starts has no goal that was deleted earlier, so nothing purged until now is missing.
  const known = since.version === 0 ? purged : since.purged
  if (since.version > counter || known < purged) return null

  const end = goals.at(-1)?.version ?? last
  const more = end !== last
  return {
    goals: goals.map(({ json, ...goal }) => ({ ...goal, goal: goalOf(json) })),
    cursor: more ? cursorText({ version: end!, purged: known }) : `${counter}`,
    more,
  }
}
