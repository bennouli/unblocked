import preview from "@/.storybook/preview"

import { doneGoal, everyStateGoal, NOW, newGoal, waitingGoal } from "./fixtures"
import { HomeScreen } from "./HomeScreen"
import { inPage } from "./page-decorator"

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
