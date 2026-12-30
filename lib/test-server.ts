// The server's part of the sync, in memory, with the real merge and the real check of requests. For the simulation of
// several devices and for the stories. Not part of the app. worker/goals.ts is the real one.
import { merge } from "@/shared/merge"
import {
  cursorText,
  readCursor,
  readSyncRequest,
  refusal,
  type Change,
  type GoalsPage,
  type SyncAnswer,
} from "@/shared/protocol"

import type { Goal } from "./graph"

export type TestAccount = ReturnType<typeof createTestAccount>

/** One account's goals. */
export function createTestAccount(pageSize = 50) {
  let counter = 0
  let purged = 0
  const goals = new Map<string, { version: number; goal: Goal | null }>()
  const applied = new Set<string>()

  function answer(change: Change): SyncAnswer {
    const { id, goalId, base, goal } = change
    const stored = goals.get(goalId)
    const now = stored?.goal ?? null
    if (applied.has(id))
      return {
        id,
        status: "ok",
        version: stored?.version ?? counter,
        goal: now,
      }
    const merged = merge(base, now, goal)
    if (!merged.ok) return refusal(id, merged.reason)
    applied.add(id)
    goals.set(goalId, { version: ++counter, goal: merged.goal })
    return { id, status: "ok", version: counter, goal: merged.goal }
  }

  return {
    /** The goals as they are now. */
    goals: () =>
      Object.fromEntries(
        [...goals].flatMap(([id, { goal }]) => (goal ? [[id, goal]] : []))
      ) as Record<string, Goal>,

    /** Another device made a goal of this, or deleted it. */
    save(id: string, goal: Goal | null) {
      goals.set(id, { version: ++counter, goal })
    },

    /** Forgets which goals were deleted, as the daily cleanup does with those from long ago. */
    purge() {
      for (const [id, { version, goal }] of goals)
        if (!goal) {
          goals.delete(id)
          purged = Math.max(purged, version)
        }
    },

    sync(changes: Change[]): SyncAnswer[] {
      const read = readSyncRequest(JSON.parse(JSON.stringify({ changes })))
      if (!read) throw new Error("The server would answer: bad-request")
      return structuredClone(
        read.map((x) => (x.ok ? answer(x.change) : refusal(x.id, x.reason)))
      )
    },

    /** null: the cursor is expired. */
    read(since?: string): GoalsPage | null {
      const from = readCursor(since === undefined ? {} : { since })
      if (!from) throw new Error("The server would answer: bad-request")
      const known = from.version === 0 ? purged : from.purged
      if (from.version > counter || known < purged) return null
      const changed = [...goals]
        .map(([id, x]) => ({ id, ...x }))
        .filter(({ version }) => version > from.version)
        .sort((a, b) => a.version - b.version)
      const page = changed.slice(0, pageSize)
      const more = page.length < changed.length
      return structuredClone({
        goals: page,
        cursor: more
          ? cursorText({ version: page.at(-1)!.version, purged: known })
          : `${counter}`,
        more,
      })
    },
  }
}
