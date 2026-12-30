import { expect, test } from "vitest"

import {
  MAX_ACCOUNT_BYTES,
  MAX_CHANGES,
  MAX_GOAL_BYTES,
  MAX_GOALS,
  MAX_REQUEST_BYTES,
  PAGE_BYTES,
  PAGE_GOALS,
} from "./limits"

const MB = 1_000_000

test("the limits fit together, and into D1 and a Worker", () => {
  // One change always fits: two goals, three times as long when every letter is escaped, and some room for the rest.
  expect(MAX_REQUEST_BYTES).toBeGreaterThan(2 * 3 * MAX_GOAL_BYTES + 10_000)
  // A D1 row.
  expect(MAX_GOAL_BYTES).toBeLessThan(2 * MB)
  // What a request or an answer can hold at once, of a Worker's 128 MB.
  expect(MAX_REQUEST_BYTES).toBeLessThan(10 * MB)
  expect(MAX_CHANGES * MAX_GOAL_BYTES).toBeLessThan(20 * MB)
  expect(PAGE_GOALS * MAX_GOAL_BYTES).toBeLessThan(20 * MB)
  // A page of ordinary goals isn't cut short, and an account of ordinary goals isn't full before MAX_GOALS.
  expect(PAGE_BYTES / PAGE_GOALS).toBeGreaterThan(20_000)
  expect(MAX_ACCOUNT_BYTES / MAX_GOALS).toBeGreaterThan(20_000)
})
