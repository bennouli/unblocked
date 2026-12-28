import type { Ended } from "./sync-run"

// When the sync runs: once at a time across all tabs, a moment after a change, and again later when it failed.

const LOCK = "unblocked:sync"

/** After a change, so that several in a row go together. */
export const PAUSE = 1000
/** After a run that failed: this long, then twice as long every time. */
export const FIRST_WAIT = 5000
export const LONGEST_WAIT = 5 * 60 * 1000

/** Waits until no other tab holds the lock. A page that isn't on https or localhost has no locks. */
const inTurn = <T>(run: () => Promise<T>): Promise<T> =>
  navigator.locks ? (navigator.locks.request(LOCK, run) as Promise<T>) : run()

export function createSchedule(run: () => Promise<Ended>, turn = inTurn) {
  let timer: ReturnType<typeof setTimeout> | undefined
  let wait = FIRST_WAIT
  let last: Promise<void> = Promise.resolve()
  /** The run that was asked for and hasn't begun: it is for everybody who asks until then. */
  let next: Promise<void> | null = null

  function after(ms: number) {
    clearTimeout(timer)
    timer = setTimeout(now, ms)
  }

  /** Runs as soon as no other run is going on, and is done when that run is. */
  function now(): Promise<void> {
    clearTimeout(timer)
    next ??= last = last.then(() =>
      turn(async () => {
        next = null
        const ended = await run().catch((error): Ended => {
          console.error("Syncing failed:", error)
          return "retry"
        })
        if (ended === "retry") {
          after(wait)
          wait = Math.min(wait * 2, LONGEST_WAIT)
        } else wait = FIRST_WAIT
      })
    )
    return next
  }

  return {
    now,
    /** There is something new to send. */
    soon: () => after(PAUSE),
    /** The network or the user is back: what failed before may work again. */
    again() {
      wait = FIRST_WAIT
      return now()
    },
    stop: () => clearTimeout(timer),
  }
}
