import preview from "@/.storybook/preview"

import { Input } from "./input"

const meta = preview.meta({
  component: Input,
  parameters: { layout: "padded" },
  args: { "aria-label": "Your goal", placeholder: "One goal you are stuck on" },
})

export const Empty = meta.story()

export const Filled = meta.story({
  args: { defaultValue: "Send the overdue invoice" },
})

export const DateAndTime = meta.story({
  args: { type: "datetime-local", defaultValue: "2026-01-02T10:00" },
})

export const Invalid = meta.story({
  args: { "aria-invalid": true, defaultValue: "Send the overdue invoice" },
})

export const Disabled = meta.story({
  args: { disabled: true, defaultValue: "Send the overdue invoice" },
})
