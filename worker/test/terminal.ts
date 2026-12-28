import { vi } from "vitest"

const METHODS = ["debug", "log", "info", "warn", "error"] as const

/** Everything of a logged value that a reader of the log could see. */
function asText(part: unknown) {
  if (typeof part === "string") return part
  if (part instanceof Error)
    return `${part.stack} ${JSON.stringify(part)} ${String(part.cause)}`
  return JSON.stringify(part) ?? String(part)
}

/** Catches the log until the end of the test. Gives a function that reads the lines so far. */
export function terminal() {
  const spies = METHODS.map((method) =>
    vi.spyOn(console, method).mockImplementation(() => {})
  )
  return () =>
    spies.flatMap((spy) =>
      spy.mock.calls.map((parts) => parts.map(asText).join(" "))
    )
}
