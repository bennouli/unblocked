// How much the server accepts. Both sides use these, so that a client can say so before it sends anything.
// The numbers of D1 and Workers are from Cloudflare's limits pages, December 2026.

/** Longest id. `newId()` makes up to 8 characters, a UUID has 36. */
export const MAX_ID_LENGTH = 64

/**
 * Longest text of a step, in Unicode code points: `[...text].length` in JavaScript, `unicodeScalars.count` in
 * Swift, `length(text)` in SQLite and `maxLength` in JSON Schema all count the same. JavaScript's `length` and
 * Swift's `count` don't. The app's inputs stop at 200 UTF-16 units, which is never more than 200 of these.
 */
export const MAX_TEXT_LENGTH = 1000

/** Longest description of a step, in Unicode code points, counted like MAX_TEXT_LENGTH. Some pages of text. */
export const MAX_DESCRIPTION_LENGTH = 5000

/**
 * Tasks per step. Each has a text of up to MAX_TEXT_LENGTH. MAX_GOAL_BYTES still holds for the goal as a whole, so a
 * goal can't have this many long tasks on every step.
 */
export const MAX_TASKS = 50

/** Longest name of a project, in Unicode code points, counted like MAX_TEXT_LENGTH. */
export const MAX_PROJECT_NAME_LENGTH = 100

/** Steps per goal. The app opens and draws a goal of this size quickly, however its steps are linked. */
export const MAX_STEPS = 1000

/** Links per step. */
export const MAX_LINKS = 200

/**
 * Bytes per goal, as the UTF-8 JSON that the server stores (`goalBytes`): 256 KiB, some 1000 steps with a sentence
 * each. A D1 row or bound value holds 2 MB. An SQL statement holds only 100 KB, so a goal has to be a bound value.
 */
export const MAX_GOAL_BYTES = 256 * 1024

/**
 * Changes per request. A request may run 1000 queries on the Workers Free plan, which leaves 20 for each change.
 */
export const MAX_CHANGES = 50

/**
 * Bytes per sync request: 2 MiB. One change holds at most two goals, so 512 KiB, or three times that from a client
 * that escapes every letter beyond ASCII. So any single change fits; a client with more to send splits it up.
 * A Worker has 128 MB of memory.
 */
export const MAX_REQUEST_BYTES = 2 * 1024 * 1024

/**
 * Changes per account and UTC day. Every one leaves a row for DELETION_DAYS, and so does every deleted goal, which no
 * other limit counts. Someone who edits all day makes some hundreds.
 */
export const MAX_CHANGES_A_DAY = 5000

/** Goals per account, deleted ones not counted. */
export const MAX_GOALS = 1000

/** Bytes per account, all its goals together: 20 MiB. A D1 database holds 10 GB, or 500 MB on the Free plan. */
export const MAX_ACCOUNT_BYTES = 20 * 1024 * 1024

/** Goals per page of `GET /api/v1/goals`. At their largest they take 12.5 MiB of a Worker's 128 MB. */
export const PAGE_GOALS = 50

/** A page ends with the goal that takes it past this many bytes: 1 MiB. So it always holds at least one goal. */
export const PAGE_BYTES = 1024 * 1024

/**
 * How long the server remembers that a goal was deleted, and which changes it applied. An older cursor gets
 * `cursor-expired`; an older change that is sent again is applied again.
 */
export const DELETION_DAYS = 90

/** Latest time JavaScript has a date for, in ms. */
export const MAX_TIME = 8_640_000_000_000_000

/** Highest value of a `stuck` counter. */
export const MAX_STUCK = 1_000_000

/** Highest version: 15 digits, which a JavaScript number holds exactly. */
export const MAX_VERSION = 999_999_999_999_999
