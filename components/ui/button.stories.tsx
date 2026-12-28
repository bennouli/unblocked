import { ArrowRightIcon } from "lucide-react"

import preview from "@/.storybook/preview"

import { Button } from "./button"

const VARIANTS = [
  "default",
  "outline",
  "secondary",
  "ghost",
  "destructive",
  "link",
] as const
const SIZES = ["default", "xs", "sm", "lg"] as const
const ICON_SIZES = ["icon", "icon-xs", "icon-sm", "icon-lg"] as const

const meta = preview.meta({
  component: Button,
  args: { children: "Do this one" },
})

export const Default = meta.story()

export const Variants = meta.story({
  render: (args) => (
    <div className="flex flex-wrap gap-2">
      {VARIANTS.map((variant) => (
        <Button key={variant} {...args} variant={variant}>
          {variant}
        </Button>
      ))}
    </div>
  ),
})

export const Sizes = meta.story({
  render: (args) => (
    <div className="flex flex-wrap items-center gap-2">
      {SIZES.map((size) => (
        <Button key={size} {...args} size={size}>
          {size}
        </Button>
      ))}
      {ICON_SIZES.map((size) => (
        <Button key={size} {...args} size={size} aria-label={size}>
          <ArrowRightIcon />
        </Button>
      ))}
    </div>
  ),
})

/** A label that doesn't fit on one line wraps. */
export const LongLabel = meta.story({
  args: {
    children:
      "Nothing is in the way of this one, and still I just can't start on it today",
  },
  render: (args) => (
    <div className="flex max-w-[340px] flex-wrap gap-2">
      <Button {...args} />
    </div>
  ),
})

export const Disabled = meta.story({ args: { disabled: true } })
