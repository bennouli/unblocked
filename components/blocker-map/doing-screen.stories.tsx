import preview from "@/.storybook/preview"

import { DoingScreen, SmallerScreen } from "./doing-screen"
import { readyGoal } from "./fixtures"
import { inPage } from "./page-decorator"

const meta = preview.meta({
  component: DoingScreen,
  subcomponents: { SmallerScreen },
  decorators: [inPage],
  parameters: { layout: "fullscreen" },
  args: { goal: readyGoal(), id: "export" },
})

export const Doing = meta.story()

/** The goal itself is the step, so there is nothing it gets you closer to. */
export const DoingTheGoal = meta.story({ args: { id: "invoice" } })

export const Smaller = meta.story({
  render: (args) => <SmallerScreen {...args} draft="" />,
})
