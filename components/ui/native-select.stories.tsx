import preview from "@/.storybook/preview"

import { NativeSelect, NativeSelectOption } from "./native-select"

const meta = preview.meta({
  component: NativeSelect,
  args: {
    "aria-label": "Use something already on the map",
    children: (
      <>
        <NativeSelectOption value="">Already on the map…</NativeSelectOption>
        <NativeSelectOption value="export">
          Export the time tracker
        </NativeSelectOption>
      </>
    ),
  },
})

export const Default = meta.story()

export const Small = meta.story({ args: { size: "sm" } })

export const Invalid = meta.story({ args: { "aria-invalid": true } })

export const Disabled = meta.story({ args: { disabled: true } })
