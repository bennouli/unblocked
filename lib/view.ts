import { liveSteps, stepState, type Goal } from "./graph"

// Where the user is, and that they stay there when a goal changes under them: another device or tab did that. Pure, like
// lib/graph.ts.

export type View = {
  /** a screen that isn't about goals */
  page: "account" | "delete" | "sign-in" | null
  /** open goal */
  cur: string | null
  /** step being asked about */
  focus: string | null
  /** step being renamed */
  rename: string | null
  /** step being given a time */
  later: string | null
  /**
   * The step that is the only thing on screen, or null for none, if a change from elsewhere would say something else.
   * undefined: the goal says it (`doing`).
   */
  only: string | null | undefined
  /** asking for a smaller first action */
  shrink: boolean
  /** the next text field should take focus, because the user was typing */
  typing: boolean
  draft: string
  note: string
}

export const HOME: View = {
  page: null,
  cur: null,
  focus: null,
  rename: null,
  later: null,
  only: undefined,
  shrink: false,
  typing: false,
  draft: "",
  note: "",
}

/** The step that hides everything else, if there is one. */
export function onlyStep(goal: Goal, { only }: Pick<View, "only">) {
  if (only === null) return null
  const live = liveSteps(goal)
  return [only, goal.doing].find((x) => x && live.includes(x)) ?? null
}

/** The step to ask about: the chosen one, or the next one that has no answer yet. */
export const askedStep = (goal: Goal, focus: string | null, now: number) =>
  focus && goal.nodes[focus]
    ? focus
    : liveSteps(goal).find((x) => stepState(goal, x, now) === "ask")

/** The step whose time is being picked. */
export const postponedStep = (goal: Goal, { later }: Pick<View, "later">) =>
  later && goal.nodes[later] && !goal.nodes[later].d ? later : null

/**
 * The open goal changed from `before` to `after` elsewhere. The user stays at the step they see, with what they typed. Only
 * if that step is gone they get to what the goal is at now, and what they typed about it goes too.
 */
export function stayInPlace(
  view: View,
  before: Goal,
  after: Goal,
  now: number
): View {
  const only = onlyStep(before, view)
  const onlyStays = only === null || liveSteps(after).includes(only)
  const next = { ...view, only: onlyStays ? only : undefined }

  if (postponedStep(before, view))
    return postponedStep(after, view)
      ? next
      : { ...next, later: null, draft: "" }
  if (only !== null)
    return onlyStays ? next : { ...next, shrink: false, draft: "" }

  const asked = askedStep(before, view.focus, now)
  if (!asked) return next
  return after.nodes[asked]
    ? { ...next, focus: asked }
    : { ...next, focus: null, rename: null, draft: "" }
}
