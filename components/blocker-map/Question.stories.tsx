import preview from "@/.storybook/preview"

import { everyStateGoal, NOW, newGoal } from "./fixtures"
import { inPage } from "./page-decorator"
import { Question } from "./Question"

const meta = preview.meta({
  component: Question,
  decorators: [inPage],
  parameters: { layout: "fullscreen" },
  args: {
    goal: everyStateGoal(),
    id: "draft",
    draft: "",
    renaming: false,
    typing: false,
    now: NOW,
  },
})

/** Other steps on the map can be picked as a blocker. */
export const NoBlockers = meta.story()

/** The goal itself, with nothing else on the map to pick. */
export const NewGoal = meta.story({
  args: { goal: newGoal(), id: "invoice" },
})

export const WithBlockers = meta.story({ args: { id: "hours" } })

export const Waiting = meta.story({ args: { id: "login" } })

export const Done = meta.story({ args: { id: "address" } })

export const Renaming = meta.story({
  args: { renaming: true, draft: "Write a 3-line honest email draft" },
})
