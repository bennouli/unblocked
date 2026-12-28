import { afterEach, beforeEach, expect, test, vi } from "vitest"

import type { Ended } from "./sync-run"
import {
  createSchedule,
  FIRST_WAIT,
  LONGEST_WAIT,
  PAUSE,
} from "./sync-schedule"

beforeEach(() => void vi.useFakeTimers())
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

/** Runs that end when the test says so, and how many have begun. */
function scheduled() {
  let runs = 0
  let end: (ended: Ended) => void = () => {}
  let fail: (error: Error) => void = () => {}
  const schedule = createSchedule(
    () => {
      runs++
      return new Promise((resolve, reject) => {
        end = resolve
        fail = reject
      })
    },
    (run) => run()
  )
  const settle = () => vi.advanceTimersByTimeAsync(0)
  return {
    ...schedule,
    runs: async () => {
      await settle()
      return runs
    },
    end: async (ended: Ended) => {
      end(ended)
      await settle()
    },
    fail: async () => {
      fail(new Error("a mistake"))
      await settle()
    },
  }
}

test("changes in a row go together, a moment after the last one", async () => {
  const { soon, runs } = scheduled()
  soon()
  await vi.advanceTimersByTimeAsync(PAUSE - 1)
  soon()
  await vi.advanceTimersByTimeAsync(PAUSE - 1)
  expect(await runs()).toBe(0)
  await vi.advanceTimersByTimeAsync(1)
  expect(await runs()).toBe(1)
})

test("one run at a time, and one more for everybody who asked during it", async () => {
  const { now, runs, end } = scheduled()
  const done: string[] = []
  void now().then(() => done.push("first"))
  expect(await runs()).toBe(1)
  void now().then(() => done.push("second"))
  void now().then(() => done.push("third"))
  expect(await runs()).toBe(1)
  await end("done")
  expect(done).toEqual(["first"])
  expect(await runs()).toBe(2)
  await end("done")
  expect(done).toEqual(["first", "second", "third"])
  await vi.advanceTimersByTimeAsync(LONGEST_WAIT * 2)
  expect(await runs()).toBe(2)
})

test("what failed is tried again after longer and longer waits, until it works", async () => {
  const { now, runs, end, soon } = scheduled()
  void now()
  let count = 1
  for (let wait = FIRST_WAIT; wait < LONGEST_WAIT * 4; wait *= 2) {
    expect(await runs()).toBe(count)
    await end("retry")
    const real = Math.min(wait, LONGEST_WAIT)
    await vi.advanceTimersByTimeAsync(real - 1)
    expect(await runs()).toBe(count)
    await vi.advanceTimersByTimeAsync(1)
    expect(await runs()).toBe(++count)
  }
  await end("done")
  soon()
  await vi.advanceTimersByTimeAsync(PAUSE)
  await end("retry")
  await vi.advanceTimersByTimeAsync(FIRST_WAIT)
  expect(await runs()).toBe(count + 2)
})

test("when the network is back there is no waiting, and the waits start over", async () => {
  const { again, runs, end } = scheduled()
  void again()
  expect(await runs()).toBe(1)
  await end("retry")
  await vi.advanceTimersByTimeAsync(FIRST_WAIT)
  await end("retry")
  void again()
  expect(await runs()).toBe(3)
  await end("retry")
  await vi.advanceTimersByTimeAsync(FIRST_WAIT)
  expect(await runs()).toBe(4)
})

test("a mistake in a run doesn't stop the next ones", async () => {
  const error = vi.spyOn(console, "error").mockImplementation(() => {})
  const { now, runs, fail } = scheduled()
  void now()
  expect(await runs()).toBe(1)
  await fail()
  expect(error).toHaveBeenCalledOnce()
  await vi.advanceTimersByTimeAsync(FIRST_WAIT)
  expect(await runs()).toBe(2)
})

test("a run that is asked for takes the place of the one that was planned", async () => {
  const { now, soon, runs, end } = scheduled()
  soon()
  void now()
  await runs()
  await end("done")
  await vi.advanceTimersByTimeAsync(PAUSE)
  expect(await runs()).toBe(1)
})

test("nothing runs once it is stopped", async () => {
  const { soon, stop, runs } = scheduled()
  soon()
  stop()
  await vi.advanceTimersByTimeAsync(PAUSE)
  expect(await runs()).toBe(0)
})

test("all tabs take turns, if the browser can do that", async () => {
  const run = vi.fn(async (): Promise<Ended> => "done")
  const turns: string[] = []
  vi.stubGlobal("navigator", {
    locks: {
      request: async (name: string, run: () => Promise<unknown>) => {
        turns.push(name)
        await run()
      },
    },
  })
  await createSchedule(run).now()
  expect(run).toHaveBeenCalledOnce()
  expect(turns).toHaveLength(1)

  vi.stubGlobal("navigator", {})
  await createSchedule(run).now()
  expect(run).toHaveBeenCalledTimes(2)
})
