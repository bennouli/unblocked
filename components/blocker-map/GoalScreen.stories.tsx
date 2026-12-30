import preview from "@/.storybook/preview"

import {
  doneGoal,
  everyStateGoal,
  NOW,
  readyGoal,
  waitingGoal,
} from "./fixtures"
import { GoalScreen } from "./GoalScreen"
import { inPage } from "./page-decorator"

const meta = preview.meta({
  component: GoalScreen,
  decorators: [inPage],
  parameters: { layout: "fullscreen" },
  args: {
    goal: everyStateGoal(),
    focus: null,
    renaming: null,
    typing: false,
    draft: "",
    now: NOW,
  },
})

/** Asks about the next step without an answer, above the ready and the waiting steps. */
export const Asking = meta.story()

export const PickOne = meta.story({ args: { goal: readyGoal() } })

export const NothingRightNow = meta.story({ args: { goal: waitingGoal() } })

export const GoalDone = meta.story({ args: { goal: doneGoal() } })

export const GotStuck = meta.story({
  args: { goal: readyGoal({ stuck: { blocker: 2, start: 1 } }) },
})
