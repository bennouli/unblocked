import { useRef } from "react"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { setTime, setView } from "@/lib/goal-store"
import { formatWhen } from "@/lib/graph"

import { Row, Text, Title } from "./parts"

const MINUTE = 60_000

export function LaterScreen({
  id,
  text,
  draft,
  now,
}: {
  id: string
  text: string
  draft: string
  now: number
}) {
  const input = useRef<HTMLInputElement>(null)
  const inAnHour = Math.ceil((now + 60 * MINUTE) / (5 * MINUTE)) * 5 * MINUTE
  const tomorrow = new Date(now)
  tomorrow.setDate(tomorrow.getDate() + 1)
  tomorrow.setHours(10, 0, 0, 0)

  return (
    <>
      <Title>When will you try again?</Title>
      <Text>{text}</Text>
      <Row>
        {[inAnHour, tomorrow.getTime()].map((ms) => (
          <Button key={ms} variant="outline" onClick={() => setTime(id, ms)}>
            {formatWhen(ms)}
          </Button>
        ))}
      </Row>
      <form
        className="flex max-w-[680px] flex-wrap gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          const ms = new Date(draft).getTime()
          if (ms > Date.now()) return setTime(id, ms)
          input.current?.setCustomValidity("Pick a time in the future.")
          input.current?.reportValidity()
        }}
      >
        {/* As wide as its value, so that the button moves down when both don't fit. */}
        <Input
          ref={input}
          className="w-auto grow"
          type="datetime-local"
          aria-label="Date and time"
          required
          value={draft}
          onChange={(e) => {
            e.target.setCustomValidity("")
            setView({ draft: e.target.value })
          }}
        />
        <Button type="submit">Set time</Button>
      </form>
      <Row>
        <Button
          variant="link"
          onClick={() => setView({ later: null, draft: "" })}
        >
          Back
        </Button>
      </Row>
    </>
  )
}
