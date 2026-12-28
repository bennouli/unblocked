import { goalProblem, sameGoal, tidyGoal } from "@/shared/goal"
import { merge } from "@/shared/merge"
import type { Change, SyncAnswer } from "@/shared/protocol"

import type { Goal } from "./graph"

// What the device knows about one goal, and what becomes of that when the user edits it, when it is sent and when the
// server answers: the four rules for clients in docs/backend.md, "POST /api/v1/goals/sync". No storage and no network.

/** Saved as one value, so that a goal and what is still to be sent of it can't come apart. */
export type Entry = {
  /** The goal as the user has it. null: deleted, but the server hasn't confirmed that. */
  goal: Goal | null
  /** Only while there are changes that the server hasn't confirmed. */
  unsent?: {
    /** The goal before these changes, as the server has or had it. null: it is a new one. */
    base: Goal | null
    /** The change that is on its way, or that was and got no answer. */
    sent?: { id: string; goal: Goal | null }
    /** Why the server didn't take it, the last time. `retry`: it is worth sending again. */
    refused?: { reason: string; retry: boolean }
  }
  /** It comes from before there were accounts, and is still there too, under this id. */
  old?: string
}

/** Nothing is left to know about a goal that is deleted here, and that the server has never seen or has deleted too. */
const orNothing = (entry: Entry): Entry | undefined =>
  entry.goal || entry.unsent?.base || entry.unsent?.sent ? entry : undefined

/**
 * The user turned the goal `before` into `after`. They may not have seen the newest version of it, if another tab just
 * saved one: then both changes stay.
 */
export function edited(
  entry: Entry | undefined,
  before: Goal | null,
  after: Goal | null
): Entry | undefined {
  const held = entry?.goal ?? null
  const merged = merge(before, held, after)
  const { sent, refused, base } = entry?.unsent ?? { base: held }
  return orNothing({
    ...entry,
    goal: merged.ok ? merged.goal : after,
    unsent: {
      base,
      ...(sent && { sent }),
      // What was wrong may be gone now.
      ...(refused && { refused: { ...refused, retry: true } }),
    },
  })
}

/**
 * Adds a goal from before there were accounts, which is saved under `id`. The account normally doesn't have it; if it does,
 * a tab with an old version of the app saved it again. Then the goal gets what is new, and if that can't be merged it
 * stays where it is.
 */
export function withOld(
  entry: Entry | undefined,
  id: string,
  goal: Goal
): Entry | undefined {
  if (entry && !merge(null, entry.goal, goal).ok) return entry
  const next = edited(entry, null, goal)
  return next && { ...next, old: id }
}

/** Whether there is something to send. Not what the server would refuse again as it is. */
export const isToSend = ({ unsent }: Entry) =>
  unsent !== undefined && (unsent.refused?.retry ?? true)

/**
 * Gets the changes ready to be sent as one, with the id given. A change that had no answer goes out again as it was. A
 * goal that the server would refuse anyway isn't sent.
 */
export function sending(entry: Entry, id: string): Entry {
  const { unsent } = entry
  if (!unsent || unsent.sent) return entry
  const goal = entry.goal && tidyGoal(entry.goal)
  const reason = goal && goalProblem(goal)
  return {
    ...entry,
    goal,
    unsent: reason
      ? { base: unsent.base, refused: { reason, retry: false } }
      : { ...unsent, sent: { id, goal } },
  }
}

/** The change that is on its way, as the server wants it. */
export function changeOf(goalId: string, { unsent }: Entry): Change | null {
  if (!unsent?.sent) return null
  const { id, goal } = unsent.sent
  return { id, goalId, base: unsent.base, goal }
}

/**
 * What an answer makes of the goal. `moved`: the account has a different goal under this id, so this one goes on as a
 * new goal, under an id that is the same however often this happens.
 */
export function answered(
  entry: Entry | undefined,
  answer: SyncAnswer
): { entry: Entry | undefined; moved?: { id: string; entry: Entry } } {
  const { sent, base = null } = entry?.unsent ?? {}
  // The answer to a change that is settled already.
  if (!entry || !sent || sent.id !== answer.id) return { entry }
  const { goal, old } = entry
  const editedSince = !sameGoal(goal, sent.goal)

  if (answer.status === "ok")
    return {
      entry: editedSince
        ? // What the server made of it comes with the answer to the next change.
          orNothing({ goal, unsent: { base: sent.goal } })
        : received(undefined, answer.goal),
    }

  const kept = { goal, ...(old !== undefined && { old }) }
  if (answer.reason === "other-root")
    return {
      entry: undefined,
      ...(goal && {
        moved: { id: sent.id, entry: { ...kept, unsent: { base: null } } },
      }),
    }
  const { reason, retry } = answer
  return {
    entry: orNothing({
      ...kept,
      unsent: { base, refused: { reason, retry: retry || editedSince } },
    }),
  }
}

/** The server says what the goal is now. The answer to a change that is still to be sent will say it again. */
export function received(
  entry: Entry | undefined,
  goal: Goal | null
): Entry | undefined {
  if (entry?.unsent) return entry
  return goal ? { goal } : undefined
}
