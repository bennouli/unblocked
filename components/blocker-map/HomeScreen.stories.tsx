import preview from "@/.storybook/preview"

import {
  doneGoal,
  everyStateGoal,
  NOW,
  newGoal,
  readyGoal,
  waitingGoal,
} from "./fixtures"
import { HomeScreen } from "./HomeScreen"
import { inPage } from "./page-decorator"

/** A goal with nothing in its way. */
const oneStep = (t: string) => {
  const goal = doneGoal()
  Object.assign(goal.nodes.invoice, { t, d: false })
  return goal
}

const meta = preview.meta({
  component: HomeScreen,
  decorators: [inPage],
  parameters: { layout: "fullscreen" },
  args: { goals: {}, loaded: true, draft: "", now: NOW },
})

export const Empty = meta.story()

/** Before the saved goals are read, there is no example yet. */
export const Loading = meta.story({ args: { loaded: false } })

/** One goal that the server doesn't take, and one that it will take soon. */
export const OnlyOnThisDevice = meta.story({
  args: {
    goals: {
      large: everyStateGoal(),
      busy: { ...doneGoal(), at: 0 },
    },
    refused: { large: "too-large", busy: "busy" },
  },
})

/** The last changed goal is first. */
export const WithGoals = meta.story({
  args: {
    goals: {
      done: { ...doneGoal(), at: NOW - 3 },
      new: { ...newGoal(), at: NOW - 2 },
      waiting: { ...waitingGoal(), at: NOW - 1 },
      ready: everyStateGoal(),
    },
  },
})

/**
 * The started step is first, although its goal is not. "Call when they open" had to wait until now. The passport has
 * nothing in its way, so the goal itself is the step.
 */
export const ReadySteps = meta.story({
  args: {
    goals: {
      ready: { ...readyGoal({ doing: "draft" }), at: NOW - 3 },
      dentist: { ...waitingGoal(NOW - 22 * 3_600_000), at: NOW - 2 },
      passport: { ...oneStep("Renew the passport"), at: NOW - 1 },
      new: newGoal(),
    },
  },
})

const LONG =
  "Ask everybody who was at the meeting in November whether they still have the notes, and put them together"
const LONG_WORD = "Donaudampfschifffahrtsgesellschaftskapitänswitwenrente"

const longGoal = () => {
  const goal = readyGoal({ doing: "export" })
  goal.nodes.invoice.t = `${LONG} for the ${LONG_WORD}`
  goal.nodes.export.t = LONG
  goal.nodes.draft.t = LONG_WORD
  return goal
}

export const LongTexts = meta.story({
  args: {
    goals: {
      words: longGoal(),
      word: { ...oneStep(LONG_WORD), at: NOW - 2 },
    },
  },
})
