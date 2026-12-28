import type { ReactNode } from "react"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { setView } from "@/lib/goal-store"
import { cn } from "@/lib/utils"

export const Title = ({
  className,
  children,
}: {
  className?: string
  children: ReactNode
}) => (
  // It can take the focus when a screen comes up in place of another (BlockerMap).
  <h1
    tabIndex={-1}
    className={cn(
      "outline-none mt-7 mb-4 text-[clamp(28px,5vw,42px)] leading-[1.1] font-bold text-balance wrap-anywhere",
      className
    )}
  >
    {children}
  </h1>
)

export const Subtitle = ({ children }: { children: ReactNode }) => (
  <h2 className="mt-9 mb-2 text-[19px] font-bold">{children}</h2>
)

export const Text = ({
  dim,
  className,
  role,
  children,
}: {
  dim?: boolean
  className?: string
  role?: "alert" | "status"
  children: ReactNode
}) => (
  <p
    role={role}
    className={cn(
      "my-2 max-w-[62ch] wrap-anywhere",
      dim && "text-muted-foreground",
      className
    )}
  >
    {children}
  </p>
)

export const Row = ({ children }: { children: ReactNode }) => (
  <div className="my-3.5 flex flex-wrap gap-2">{children}</div>
)

export const List = ({
  label,
  children,
}: {
  label?: string
  children: ReactNode
}) => (
  <ul aria-label={label} className="my-3 max-w-[680px]">
    {children}
  </ul>
)

export const ListRow = ({
  text,
  children,
}: {
  text: ReactNode
  children: ReactNode
}) => (
  <li className="flex items-center justify-between gap-2 border-b py-1.5">
    <span className="min-w-0 wrap-anywhere">{text}</span>
    {children}
  </li>
)

/** One text field and its button. Ignores empty answers. */
export function AskForm({
  label,
  placeholder,
  button,
  draft,
  autoFocus,
  select,
  onAnswer,
}: {
  label: string
  placeholder?: string
  button: string
  draft: string
  autoFocus?: boolean
  select?: boolean
  onAnswer: (text: string) => void
}) {
  return (
    <form
      className="flex max-w-[680px] gap-2"
      onSubmit={(e) => {
        e.preventDefault()
        const text = draft.trim()
        if (text) onAnswer(text)
      }}
    >
      <Input
        aria-label={label}
        placeholder={placeholder}
        value={draft}
        onChange={(e) => setView({ draft: e.target.value })}
        autoComplete="off"
        maxLength={200}
        autoFocus={autoFocus}
        onFocus={select ? (e) => e.target.select() : undefined}
      />
      <Button type="submit">{button}</Button>
    </form>
  )
}
