import preview from "@/.storybook/preview"

import { everyStateGoal, NOW, newGoal } from "./fixtures"
import { inPage } from "./page-decorator"
import { StepMap } from "./StepMap"

const meta = preview.meta({
  component: StepMap,
  decorators: [inPage],
  parameters: { layout: "fullscreen" },
  args: { graph: everyStateGoal(), now: NOW },
})

/** Blocked, done, waiting, ready and not asked yet. One step blocks two others. */
export const EveryState = meta.story()

/** With `onPick` the steps are buttons, and the current one has an outline. */
export const CurrentStep = meta.story({
  args: { current: "draft", onPick: () => {} },
})

export const OneStep = meta.story({ args: { graph: newGoal() } })

export const LongText = meta.story({
  args: {
    graph: {
      root: "a",
      nodes: {
        a: {
          t: "Send the overdue invoice for the website, the logo and the two extra rounds of changes",
          n: ["b"],
          a: true,
          d: false,
        },
        b: {
          t: "Donaudampfschifffahrtsgesellschaftskapitän",
          n: [],
          a: true,
          d: false,
        },
      },
    },
  },
})
