import { describe, expect, test } from "vitest"

import { MAX_STEPS } from "@/shared/limits"

import {
  answered,
  changeOf,
  edited,
  isToSend,
  received,
  sending,
  withOld,
  type Entry,
} from "./goal-entry"
import type { Goal } from "./graph"

/** A goal with these steps in its way. */
const goal = (...steps: string[]): Goal => ({
  root: "goal",
  nodes: Object.fromEntries(
    ["goal", ...steps].map((id) => [
      id,
      { t: id, n: id === "goal" ? steps : [], a: true, d: false },
    ])
  ),
  doing: null,
  stuck: { blocker: 0, start: 0 },
  at: 0,
})
const otherGoal = (): Goal => ({
  ...goal(),
  root: "other",
  nodes: { other: { t: "Another", n: [], a: true, d: false } },
})
const tooLarge = goal(...Array.from({ length: MAX_STEPS }, (_, i) => `s${i}`))

/** On its way as `c1`: "a" was added to a goal without steps. */
const onItsWay: Entry = {
  goal: goal("a"),
  unsent: { base: goal(), sent: { id: "c1", goal: goal("a") } },
}
const ok = (now: Goal | null, id = "c1") =>
  ({ id, status: "ok", version: 2, goal: now }) as const
const refused = (reason: string, retry: boolean) =>
  ({ id: "c1", status: "refused", reason, retry }) as const

describe("an edit", () => {
  test("starts from the goal as the server has it, however many follow", () => {
    const one = edited({ goal: goal() }, goal(), goal("a"))
    expect(one).toEqual({ goal: goal("a"), unsent: { base: goal() } })
    expect(edited(one, goal("a"), goal("a", "b"))).toEqual({
      goal: goal("a", "b"),
      unsent: { base: goal() },
    })
  })

  test("of a new goal starts from nothing", () => {
    expect(edited(undefined, null, goal())).toEqual({
      goal: goal(),
      unsent: { base: null },
    })
  })

  test("leaves the change that is on its way as it is", () => {
    expect(edited(onItsWay, goal("a"), null)).toEqual({
      goal: null,
      unsent: onItsWay.unsent,
    })
  })

  test("is added to what another tab saved and this one hasn't shown yet", () => {
    const theirs = edited({ goal: goal() }, goal(), goal("a"))
    const both = edited(theirs, goal(), goal("b"))
    expect(both!.unsent).toEqual({ base: goal() })
    expect(Object.keys(both!.goal!.nodes).sort()).toEqual(["a", "b", "goal"])
  })

  test("wins when both together are over a limit", () => {
    const half = (name: string) =>
      goal(...Array.from({ length: 150 }, (_, i) => `${name}${i}`))
    expect(edited({ goal: half("a") }, goal(), half("b"))!.goal).toEqual(
      half("b")
    )
  })

  test("deletes a goal that the server never had without a trace", () => {
    const made = edited(undefined, null, goal())
    expect(edited(made, goal(), null)).toBeUndefined()
  })

  test("of a goal that was refused makes it worth sending again, and keeps the reason until then", () => {
    const entry: Entry = {
      goal: goal("a"),
      unsent: {
        base: goal(),
        refused: { reason: "too-large", retry: false },
      },
    }
    expect(isToSend(entry)).toBe(false)
    const again = edited(entry, goal("a"), goal())!
    expect(again.unsent).toEqual({
      base: goal(),
      refused: { reason: "too-large", retry: true },
    })
    expect(isToSend(again)).toBe(true)
  })
})

describe("sending", () => {
  test("a goal without changes sends nothing", () => {
    const entry = { goal: goal() }
    expect(isToSend(entry)).toBe(false)
    expect(sending(entry, "c1")).toBe(entry)
    expect(changeOf("g", entry)).toBeNull()
  })

  test("sends what changed since the server had it", () => {
    const entry: Entry = { goal: goal("a"), unsent: { base: goal() } }
    expect(isToSend(entry)).toBe(true)
    const sent = sending(entry, "c1")
    expect(sent).toEqual(onItsWay)
    expect(changeOf("g", sent)).toEqual({
      id: "c1",
      goalId: "g",
      base: goal(),
      goal: goal("a"),
    })
  })

  test("without an answer, sends the same again under the same id, whatever was edited since", () => {
    const later = edited(onItsWay, goal("a"), goal("a", "b"))!
    expect(isToSend(later)).toBe(true)
    expect(changeOf("g", sending(later, "c2"))).toEqual(changeOf("g", onItsWay))
  })

  test("cleans the goal up first and keeps the result", () => {
    const untidy = { ...goal("a"), doing: "gone" }
    const entry = { goal: untidy, unsent: { base: null } }
    expect(sending(entry, "c1")).toEqual({
      goal: goal("a"),
      unsent: { base: null, sent: { id: "c1", goal: goal("a") } },
    })
  })

  test("sends a deletion", () => {
    const entry = { goal: null, unsent: { base: goal() } }
    expect(changeOf("g", sending(entry, "c1"))).toMatchObject({
      base: goal(),
      goal: null,
    })
  })

  test("doesn't send what the server would refuse", () => {
    const entry = { goal: tooLarge, unsent: { base: goal() }, old: "x" }
    const kept = sending(entry, "c1")
    expect(kept).toEqual({
      ...entry,
      unsent: {
        base: goal(),
        refused: { reason: "too-large", retry: false },
      },
    })
    expect(isToSend(kept)).toBe(false)
  })
})

describe("the answer", () => {
  test("brings the goal as it is now", () => {
    expect(answered(onItsWay, ok(goal("a", "theirs")))).toEqual({
      entry: { goal: goal("a", "theirs") },
    })
    expect(answered(onItsWay, ok(null))).toEqual({ entry: undefined })
  })

  test("leaves a goal alone that was edited meanwhile: its next change starts from the one sent", () => {
    const later = edited(onItsWay, goal("a"), goal("a", "b"))
    expect(answered(later, ok(goal("a", "theirs")))).toEqual({
      entry: { goal: goal("a", "b"), unsent: { base: goal("a") } },
    })
  })

  test("to a deletion can bring the goal back", () => {
    const entry = {
      goal: null,
      unsent: { base: goal(), sent: { id: "c1", goal: null } },
    }
    expect(answered(entry, ok(goal("theirs")))).toEqual({
      entry: { goal: goal("theirs") },
    })
  })

  test("settles a goal that was deleted, brought back and deleted again", () => {
    const deletion: Entry = {
      goal: goal(),
      unsent: { base: goal(), sent: { id: "c1", goal: null } },
    }
    const { entry } = answered(deletion, ok(null))
    expect(entry).toEqual({ goal: goal(), unsent: { base: null } })
    expect(edited(entry, goal(), null)).toBeUndefined()
  })

  test("to another change says nothing about this one", () => {
    expect(answered(onItsWay, ok(goal(), "c0"))).toEqual({ entry: onItsWay })
    expect(answered({ goal: goal() }, ok(null))).toEqual({
      entry: { goal: goal() },
    })
    expect(answered(undefined, ok(goal()))).toEqual({ entry: undefined })
  })

  test("that refuses it keeps the goal and what it started from", () => {
    const { entry } = answered(onItsWay, refused("account-full", true))
    expect(entry).toEqual({
      goal: goal("a"),
      unsent: {
        base: goal(),
        refused: { reason: "account-full", retry: true },
      },
    })
    expect(isToSend(entry!)).toBe(true)
  })

  test("that refuses it for good means what was sent, not what was edited since", () => {
    const never = refused("invalid", false)
    expect(isToSend(answered(onItsWay, never).entry!)).toBe(false)
    const later = edited(onItsWay, goal("a"), goal("a", "b"))
    expect(isToSend(answered(later, never).entry!)).toBe(true)
  })

  test("that refuses a new goal which was deleted meanwhile settles it", () => {
    const entry = {
      goal: null,
      unsent: { base: null, sent: { id: "c1", goal: goal() } },
    }
    expect(answered(entry, refused("account-full", true)).entry).toBeUndefined()
  })
})

describe("another goal under the same id", () => {
  const answer = refused("other-root", false)

  test("makes this one a new goal, with every edit, always under the same new id", () => {
    const later = edited(onItsWay, goal("a"), goal("a", "b"))
    expect(answered({ ...later!, old: "x" }, answer)).toEqual({
      entry: undefined,
      moved: {
        id: "c1",
        entry: { goal: goal("a", "b"), unsent: { base: null }, old: "x" },
      },
    })
  })

  test("leaves nothing of a goal that was deleted meanwhile", () => {
    const gone = edited(onItsWay, goal("a"), null)
    expect(answered(gone, answer)).toEqual({ entry: undefined })
  })
})

describe("what the server says without being asked about a change", () => {
  test("is what the goal is now", () => {
    expect(received(undefined, goal())).toEqual({ goal: goal() })
    expect(received({ goal: goal() }, goal("a"))).toEqual({ goal: goal("a") })
    expect(received({ goal: goal() }, null)).toBeUndefined()
  })

  test("waits as long as there is an unsent change", () => {
    const unsent = { goal: goal("a"), unsent: { base: goal() } }
    expect(received(unsent, null)).toBe(unsent)
    expect(received(onItsWay, goal())).toBe(onItsWay)
  })
})

describe("a goal from before there were accounts", () => {
  test("is a new one that also is in its old place, until the server has it", () => {
    const entry = withOld(undefined, "x", goal())
    expect(entry).toEqual({ goal: goal(), unsent: { base: null }, old: "x" })
    const sent = sending(entry!, "c1")
    expect(sent.old).toBe("x")
    expect(answered(sent, refused("account-full", true)).entry!.old).toBe("x")
    expect(answered(sent, ok(goal())).entry).toEqual({ goal: goal() })
    const later = edited(sent, goal(), goal("a"))
    expect(later!.old).toBe("x")
    expect(answered(later, ok(goal())).entry).not.toHaveProperty("old")
  })

  test("adds what is new to a goal that the account has already", () => {
    const { goal: both, ...rest } = withOld(
      { goal: goal("a") },
      "x",
      goal("b")
    )!
    expect(Object.keys(both!.nodes).sort()).toEqual(["a", "b", "goal"])
    expect(rest).toEqual({ unsent: { base: goal("a") }, old: "x" })
  })

  test("stays where it is when it is another goal than the account has", () => {
    const entry = { goal: goal() }
    expect(withOld(entry, "x", otherGoal())).toBe(entry)
  })
})
