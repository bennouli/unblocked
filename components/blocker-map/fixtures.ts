import type { Goal, Step } from "@/lib/graph"

/** "Now" for stories that take the time as a prop, and the clock of the screenshot tests. */
export const NOW = Date.parse("2026-01-01T12:00:00Z")

const HOUR = 3_600_000

const step = (t: string, n: string[] = [], rest: Partial<Step> = {}): Step => ({
  t,
  n,
  a: true,
  d: false,
  ...rest,
})

const goal = (nodes: Record<string, Step>, rest: Partial<Goal> = {}): Goal => ({
  root: "invoice",
  doing: null,
  stuck: { blocker: 0, start: 0 },
  at: NOW,
  nodes,
  ...rest,
})

/** Just added: the first question has no answer yet. */
export const newGoal = () =>
  goal({ invoice: step("Send the overdue invoice", [], { a: false }) })

/** Every question is answered, and two steps are ready. */
export const readyGoal = (rest: Partial<Goal> = {}) =>
  goal(
    {
      invoice: step("Send the overdue invoice", ["hours", "fear"]),
      hours: step("I don't know my hours", ["export"]),
      fear: step("Scared of what the client says", ["draft"]),
      export: step("Export the time tracker"),
      draft: step("Write a 3-line honest email draft"),
    },
    rest
  )

/** One step in each state, and "Export the time tracker" blocks two others. */
export const everyStateGoal = (now = NOW) =>
  goal({
    invoice: step("Send the overdue invoice", ["hours", "fear", "address"]),
    hours: step("I don't know my hours", ["login", "export"]),
    fear: step("Scared of what the client says", ["export", "draft"]),
    address: step("Find the billing address", [], { d: true }),
    login: step("Get the login from Sam", [], { w: now + 22 * HOUR }),
    export: step("Export the time tracker"),
    draft: step("Write a 3-line honest email draft", [], { a: false }),
  })

/** The only open step waits for its time. */
export const waitingGoal = (now = NOW) =>
  goal({
    invoice: step("Book the dentist", ["call"]),
    call: step("Call when they open", [], { w: now + 22 * HOUR }),
  })

export const doneGoal = () =>
  goal({ invoice: step("Renew the passport", [], { d: true }) })
