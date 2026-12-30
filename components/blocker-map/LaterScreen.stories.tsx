import preview from "@/.storybook/preview"

import { NOW } from "./fixtures"
import { LaterScreen } from "./LaterScreen"
import { inPage } from "./page-decorator"

const meta = preview.meta({
  component: LaterScreen,
  decorators: [inPage],
  parameters: { layout: "fullscreen" },
  args: { id: "export", text: "Export the time tracker", draft: "", now: NOW },
})

export const Default = meta.story()

export const TimeEntered = meta.story({ args: { draft: "2026-01-05T09:30" } })
