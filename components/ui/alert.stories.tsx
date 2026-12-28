import { CircleAlertIcon } from "lucide-react"

import preview from "@/.storybook/preview"

import { Alert, AlertAction, AlertDescription, AlertTitle } from "./alert"
import { Button } from "./button"

const meta = preview.meta({
  component: Alert,
  parameters: { layout: "padded" },
  args: { children: "Done: Export the time tracker." },
})

export const Default = meta.story()

export const Destructive = meta.story({
  args: {
    variant: "destructive",
    children: (
      <>
        <CircleAlertIcon />
        <AlertTitle>Not saved</AlertTitle>
        <AlertDescription>Your next change tries again.</AlertDescription>
      </>
    ),
  },
})

export const WithAction = meta.story({
  args: {
    children: (
      <>
        <AlertTitle>Done: Export the time tracker.</AlertTitle>
        <AlertAction>
          <Button variant="link" size="sm">
            Undo
          </Button>
        </AlertAction>
      </>
    ),
  },
})
