import { useLayoutEffect, useId, useRef, type ComponentProps } from "react"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"

/** One labelled field with its button, and what was wrong the last time. */
export function FieldForm({
  label,
  problem,
  button,
  destructive,
  onSend,
  ...input
}: {
  label: string
  problem?: string
  button: string
  /** Sending it deletes something. */
  destructive?: boolean
  onSend: () => void
} & Pick<
  ComponentProps<typeof Input>,
  | "type"
  | "inputMode"
  | "autoComplete"
  | "autoFocus"
  | "placeholder"
  | "value"
  | "onChange"
>) {
  const id = useId()
  const field = useRef<HTMLInputElement>(null)

  // Ready to be corrected, also after a click on the button.
  useLayoutEffect(() => {
    if (!problem) return
    field.current?.focus()
    field.current?.select()
  }, [problem])

  return (
    <form
      noValidate
      className="max-w-[680px]"
      onSubmit={(e) => {
        e.preventDefault()
        onSend()
      }}
    >
      <label htmlFor={id} className="mb-1.5 block font-bold">
        {label}
      </label>
      <div className="flex flex-wrap gap-2">
        <Input
          ref={field}
          id={id}
          className="w-auto grow basis-52"
          aria-describedby={problem && `${id}-problem`}
          {...input}
        />
        <Button type="submit" variant={destructive ? "destructive" : "default"}>
          {button}
        </Button>
      </div>
      <p id={`${id}-problem`} role="alert" className="mt-2">
        {problem}
      </p>
    </form>
  )
}
