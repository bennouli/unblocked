import type { ComponentType } from "react"
import { expect, mocked, waitFor, within } from "storybook/test"

import preview from "@/.storybook/preview"
import {
  loadAccounts,
  loadEntries,
  loadEntry,
  loadOldGoals,
  saveAccounts,
  saveEntry,
} from "@/lib/goal-storage"
import { syncNow } from "@/lib/goal-store"

import { BlockerMap } from "./BlockerMap"
import {
  doneGoal,
  everyStateGoal,
  newGoal,
  readyGoal,
  waitingGoal,
} from "./fixtures"
import { ANN, saveInAnotherTab, savedGoals, seedGoals } from "./story-goals"
import { CODE, goalsOnServer, setOnline } from "./story-server"

// The whole app with its real store and sync; only the storage and the network are mocked. A story with a play function is an integration test
// (`pnpm test:integration`), and the screenshot tests capture the state it ends in.
const meta = preview.meta({
  component: BlockerMap,
  // A docs page shows all stories at once, and these share one store and one keyboard focus.
  tags: ["!autodocs"],
  parameters: { layout: "fullscreen" },
  // The app waits a moment before it syncs. The screenshot is of what comes after.
  afterEach: () => syncNow(),
})

type Canvas = ReturnType<typeof within>

const heading = (canvas: Canvas) => canvas.getByRole("heading", { level: 1 })

// These wait: the store loads the goals just after the first render, when a play function may have started already.
const button = (canvas: Canvas, name: string | RegExp) =>
  canvas.findByRole("button", { name })

/** A button in the list row with this text. The map shows the same texts, but not in a list. */
const rowButton = (canvas: Canvas, text: string, name: string) =>
  waitFor(() => {
    // A step can be in two lists, with other buttons.
    const [found] = canvas
      .getAllByRole("listitem")
      .filter((item: HTMLElement) => item.textContent?.includes(text))
      .flatMap((item: HTMLElement) =>
        within(item).queryAllByRole("button", { name })
      )
    if (!found) throw new Error(`No row with “${text}” and “${name}”`)
    return found
  })

/** Room to scroll on every screen, and only the app scrolls: the browser would too, when content above goes away. */
const roomToScroll = (Story: ComponentType) => (
  <div className="pb-[100vh] [overflow-anchor:none]">
    <Story />
  </div>
)

/** The line that tells whether changes are saved is always there. A note about the last change is a second one. */
const expectNoNote = (canvas: Canvas) =>
  expect(canvas.getAllByRole("status")).toHaveLength(1)

export const FirstVisit = meta.story()

export const SavedGoals = meta.story({
  beforeEach: () =>
    seedGoals({
      invoice: everyStateGoal(Date.now()),
      passport: { ...doneGoal(), at: 0 },
    }),
})

export const AddGoal = meta.story({
  play: async ({ canvas, userEvent }) => {
    await userEvent.type(
      await canvas.findByLabelText("Your goal"),
      "Move house{Enter}"
    )

    await expect(heading(canvas)).toHaveTextContent(
      "What's stopping you from “Move house”?"
    )
    // Ready for the first blocker without reaching for the mouse.
    await expect(canvas.getByLabelText("What is stopping you")).toHaveFocus()
  },
})

/** A goal without an answer asks again when you come back, also after you got stuck on it. */
export const NewGoalAsksAgain = meta.story({
  play: async ({ canvas, userEvent }) => {
    const question = "What's stopping you from “Move house”?"
    await userEvent.type(
      await canvas.findByLabelText("Your goal"),
      "Move house{Enter}"
    )
    await userEvent.click(await button(canvas, "All goals"))
    await userEvent.click(await rowButton(canvas, "Move house", "Open"))
    await expect(heading(canvas)).toHaveTextContent(question)
    await expect(
      canvas.getByLabelText("What is stopping you")
    ).not.toHaveFocus()

    await userEvent.click(await button(canvas, "Nothing. I could do it today"))
    await userEvent.click(await button(canvas, "Do this one"))
    await userEvent.click(await button(canvas, "Something is in the way"))
    await userEvent.click(await button(canvas, "All goals"))
    await userEvent.click(await rowButton(canvas, "Move house", "Open"))
    await expect(heading(canvas)).toHaveTextContent(question)
    await expect(
      canvas.getByText(/something was in the way 1×/)
    ).toBeInTheDocument()
  },
})

export const EmptyGoalIgnored = meta.story({
  play: async ({ canvas, userEvent }) => {
    await userEvent.type(await canvas.findByLabelText("Your goal"), "   ")
    await userEvent.click(await button(canvas, "Start"))

    await expect(heading(canvas)).toHaveTextContent(
      "What do you want to get done?"
    )
    await expect(savedGoals()).toEqual({})
  },
})

export const AddBlockers = meta.story({
  beforeEach: () => seedGoals({ invoice: newGoal() }, "invoice"),
  play: async ({ canvas, userEvent }) => {
    const input = await canvas.findByLabelText("What is stopping you")
    await userEvent.type(input, "Find my hours")
    await userEvent.click(await button(canvas, "Add"))
    await expect(input).toHaveValue("")
    await userEvent.type(input, "Find the address{Enter}")

    const added = canvas.getByRole("list", { name: "In the way so far" })
    await expect(
      within(added)
        .getAllByRole("listitem")
        .map((item) => item.firstChild?.textContent)
    ).toEqual(["Find my hours", "Find the address"])
  },
})

/** From the last question to a list of steps to pick from. */
export const AnswerEverything = meta.story({
  beforeEach: () => {
    const goal = readyGoal()
    goal.nodes.fear.a = false
    goal.nodes.draft.a = false
    seedGoals({ invoice: goal }, "invoice")
  },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await button(canvas, "That's everything"))
    await expect(heading(canvas)).toHaveTextContent(
      "“Write a 3-line honest email draft”"
    )
    await userEvent.click(await button(canvas, "Nothing. I could do it today"))

    await expect(heading(canvas)).toHaveTextContent("Pick one and do only that")
    await expect(canvas.getAllByRole("listitem")).toHaveLength(2)
  },
})

export const RemoveBlocker = meta.story({
  beforeEach: () => seedGoals({ invoice: readyGoal() }, "invoice"),
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await button(canvas, /^Send the overdue invoice/))
    await userEvent.click(
      await rowButton(canvas, "I don't know my hours", "Remove")
    )

    await expect(
      canvas.queryByText("I don't know my hours")
    ).not.toBeInTheDocument()
    await expect(
      await rowButton(canvas, "Scared of what the client says", "Remove")
    ).toBeInTheDocument()
    // What only blocked the removed step goes with it.
    await expect(
      canvas.queryByText("Export the time tracker")
    ).not.toBeInTheDocument()
  },
})

export const LinkStepOnTheMap = meta.story({
  beforeEach: () => seedGoals({ invoice: readyGoal() }, "invoice"),
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await button(canvas, /^Scared of what the client says/)
    )
    await userEvent.selectOptions(
      canvas.getByLabelText("Use something already on the map"),
      "Export the time tracker"
    )

    const added = within(
      await canvas.findByRole("list", { name: "In the way so far" })
    )
    await expect(added.getByText("Export the time tracker")).toBeInTheDocument()
    await expect(
      await button(canvas, /^Scared of what the client says/)
    ).toHaveTextContent("Blocked by 2")
  },
})

export const SameNameUsesTheSameStep = meta.story({
  beforeEach: () => seedGoals({ invoice: readyGoal() }, "invoice"),
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await button(canvas, /^Scared of what the client says/)
    )
    await userEvent.type(
      canvas.getByLabelText("What is stopping you"),
      "export the TIME tracker{Enter}"
    )

    await expect(
      canvas.getAllByRole("button", { name: /^Export the time tracker/i })
    ).toHaveLength(1)
    await expect(
      await button(canvas, /^Scared of what the client says/)
    ).toHaveTextContent("Blocked by 2")
    // It keeps its own answer.
    await expect(
      await rowButton(canvas, "Export the time tracker", "Do this one")
    ).toBeInTheDocument()
  },
})

/** Adding what is already in the way changes nothing, so there is nothing to undo or save. */
export const SameBlockerTwice = meta.story({
  beforeEach: () => seedGoals({ invoice: readyGoal() }, "invoice"),
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await button(canvas, /^Send the overdue invoice/))
    mocked(saveEntry).mockClear()
    const input = canvas.getByLabelText("What is stopping you")
    await userEvent.type(input, "i don't know my HOURS{Enter}")

    const added = canvas.getByRole("list", { name: "In the way so far" })
    await expect(within(added).getAllByRole("listitem")).toHaveLength(2)
    await expect(input).toHaveValue("")
    await expect(
      canvas.queryByRole("button", { name: "Undo" })
    ).not.toBeInTheDocument()
    await expect(saveEntry).not.toHaveBeenCalled()
  },
})

/** A done step doesn't come back when it turns out to be needed again. It gets a new one. */
export const SameNameAsDoneStep = meta.story({
  beforeEach: () =>
    seedGoals({ invoice: everyStateGoal(Date.now()) }, "invoice"),
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await button(canvas, /^Send the overdue invoice/))
    await userEvent.type(
      canvas.getByLabelText("What is stopping you"),
      "Find the billing address{Enter}"
    )

    await expect(
      await rowButton(canvas, "Find the billing address", "Remove")
    ).toBeInTheDocument()
    await expect(
      canvas.getByRole("button", { name: "Find the billing address Done" })
    ).toBeInTheDocument()
  },
})

export const RenameStep = meta.story({
  beforeEach: () => seedGoals({ invoice: readyGoal() }, "invoice"),
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await button(canvas, /^Export the time tracker/))
    await userEvent.click(await button(canvas, "Rename"))
    const input = canvas.getByLabelText("New text")
    await expect(input).toHaveValue("Export the time tracker")
    // The old text is selected, so typing replaces it.
    await userEvent.keyboard("Add up my hours{Enter}")

    await expect(heading(canvas)).toHaveTextContent("“Add up my hours”")
    await expect(await button(canvas, /^Add up my hours/)).toBeInTheDocument()
    // You were typing, so you can type on.
    await expect(canvas.getByLabelText("What is stopping you")).toHaveFocus()
  },
})

export const DeleteStep = meta.story({
  beforeEach: () => seedGoals({ invoice: readyGoal() }, "invoice"),
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await button(canvas, /^Export the time tracker/))
    await userEvent.click(await button(canvas, "Delete"))

    await expect(
      canvas.queryByText("Export the time tracker")
    ).not.toBeInTheDocument()
    await expect(
      await rowButton(canvas, "I don't know my hours", "Do this one")
    ).toBeInTheDocument()
  },
})

export const UndoDeletedGoal = meta.story({
  beforeEach: () => seedGoals({ invoice: newGoal() }, "invoice"),
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await button(canvas, "Delete goal"))
    await expect(heading(canvas)).toHaveTextContent(
      "What do you want to get done?"
    )
    await expect(savedGoals()).toEqual({})
    await userEvent.click(await button(canvas, "Undo"))

    await expect(heading(canvas)).toHaveTextContent(
      "“Send the overdue invoice”"
    )
    await expect(Object.keys(savedGoals())).toEqual(["invoice"])
    await expectNoNote(canvas)
    // Focus would open the keyboard of a phone.
    const input = canvas.getByLabelText("What is stopping you")
    await expect(input).toHaveValue("")
    await expect(input).not.toHaveFocus()
  },
})

/** Starting a step from the home screen is one change: Undo leads back there, with the goal as it was. */
export const StartFromHome = meta.story({
  decorators: [roomToScroll],
  beforeEach: () => {
    seedGoals({ invoice: readyGoal(), passport: { ...doneGoal(), at: 0 } })
    return () => window.scrollTo(0, 0)
  },
  play: async ({ canvas, userEvent }) => {
    // The name says which goal it is for, because not everybody sees the row.
    const name =
      "Do this one: Export the time tracker, for Send the overdue invoice"
    const start = await button(canvas, name)
    window.scrollTo(0, 100)
    await expect(window.scrollY).toBe(100)
    await userEvent.click(start)
    await expect(heading(canvas)).toHaveTextContent("Export the time tracker")
    // The list can be long, so the step would be out of sight.
    await expect(window.scrollY).toBe(0)
    await expect(await button(canvas, "Put it back")).toBeInTheDocument()
    await expect(savedGoals().invoice.doing).toBe("export")

    await userEvent.click(await button(canvas, "Undo"))
    await expect(heading(canvas)).toHaveTextContent(
      "What do you want to get done?"
    )
    await expect(await button(canvas, name)).toBeInTheDocument()
    await expect(savedGoals().invoice).toEqual(readyGoal())
    await expect(
      canvas.queryByRole("button", { name: "Undo" })
    ).not.toBeInTheDocument()
  },
})

/** Going on with a started step changes nothing, so there is nothing to undo or save. */
export const GoOnFromHome = meta.story({
  beforeEach: () => {
    const passport = doneGoal()
    passport.nodes.invoice.d = false
    seedGoals({
      invoice: readyGoal(),
      passport: { ...passport, doing: "invoice", at: 0 },
    })
  },
  play: async ({ canvas, userEvent }) => {
    const goOn = await button(canvas, "Go on: Renew the passport")
    mocked(saveEntry).mockClear()
    await userEvent.click(goOn)

    await expect(heading(canvas)).toHaveTextContent("Renew the passport")
    await expect(await button(canvas, "Put it back")).toBeInTheDocument()
    await expect(
      canvas.queryByRole("button", { name: "Undo" })
    ).not.toBeInTheDocument()
    await expect(saveEntry).not.toHaveBeenCalled()
  },
})

/** Another tab finished the step, and this one hasn't heard of it when the user starts it. */
export const StartWhatIsDoneElsewhere = meta.story({
  beforeEach: () => seedGoals({ invoice: readyGoal() }),
  play: async ({ canvas, userEvent }) => {
    const start = await button(canvas, /^Do this one: Export/)
    await syncNow()
    const goal = readyGoal()
    goal.nodes.export.d = true
    goalsOnServer(ANN.id).save("invoice", goal)
    mocked(loadEntry).mockReturnValueOnce({ goal })
    await userEvent.click(start)

    await expect(heading(canvas)).toHaveTextContent("Pick one and do only that")
    await expect(
      await rowButton(canvas, "I don't know my hours", "Do this one")
    ).toBeInTheDocument()
    await expect(savedGoals().invoice.nodes.export.d).toBe(true)
  },
})

export const FinishStep = meta.story({
  beforeEach: () => seedGoals({ invoice: readyGoal() }, "invoice"),
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await rowButton(canvas, "Export the time tracker", "Do this one")
    )
    await expect(heading(canvas)).toHaveTextContent("Export the time tracker")
    // Everything else is hidden.
    await expect(
      canvas.queryByText("Write a 3-line honest email draft")
    ).not.toBeInTheDocument()
    await userEvent.click(await button(canvas, "Done"))

    await expect(
      canvas.getByText(
        "Done: Export the time tracker. Now unblocked: I don't know my hours."
      )
    ).toBeInTheDocument()
  },
})

/** The note tells what the last change did, and goes away with the next one. */
export const NoteAboutTheLastChange = meta.story({
  beforeEach: () => {
    const goal = readyGoal({ doing: "export" })
    goal.nodes.fear.n = ["export"]
    seedGoals({ invoice: goal }, "invoice")
  },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await button(canvas, "Done"))
    await expect(
      canvas.getByText(
        "Done: Export the time tracker. Now unblocked: I don't know my hours, Scared of what the client says."
      )
    ).toBeInTheDocument()

    await userEvent.click(await button(canvas, /^I don't know my hours/))
    await expectNoNote(canvas)
    await userEvent.click(await button(canvas, "Already done"))
    await expect(
      canvas.getByText("Done: I don't know my hours.")
    ).toBeInTheDocument()

    await userEvent.click(
      await rowButton(canvas, "Scared of what the client says", "Do this one")
    )
    await expectNoNote(canvas)
    await userEvent.click(await button(canvas, "Done"))
    await userEvent.click(await button(canvas, "All goals"))
    await expectNoNote(canvas)
  },
})

/** An answer about a step you picked leads on to the rest. */
export const AnswerPickedStep = meta.story({
  beforeEach: () => seedGoals({ invoice: readyGoal() }, "invoice"),
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await button(canvas, /^Send the overdue invoice/))
    await userEvent.click(await button(canvas, "That's everything"))

    await expect(heading(canvas)).toHaveTextContent("Pick one and do only that")
  },
})

/** The step you got stuck on comes before older questions. */
export const PutBackAndGetStuck = meta.story({
  beforeEach: () => {
    const goal = readyGoal({ doing: "export" })
    goal.nodes.hours.a = false
    seedGoals({ invoice: goal }, "invoice")
  },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await button(canvas, "Put it back"))
    await expect(heading(canvas)).toHaveTextContent("“I don't know my hours”")

    await userEvent.click(
      await rowButton(canvas, "Export the time tracker", "Do this one")
    )
    await userEvent.click(await button(canvas, "Something is in the way"))
    await expect(heading(canvas)).toHaveTextContent("“Export the time tracker”")
  },
})

/** The map is below the question and the lists, so on a phone the new question would be out of sight. */
export const PickedStepIsInSight = meta.story({
  decorators: [roomToScroll],
  beforeEach: () => {
    seedGoals({ invoice: readyGoal() }, "invoice")
    return () => window.scrollTo(0, 0)
  },
  play: async ({ canvas, userEvent }) => {
    const step = await button(canvas, /^Export the time tracker/)
    window.scrollTo(0, 100)
    await expect(window.scrollY).toBe(100)
    await userEvent.click(step)
    await expect(window.scrollY).toBe(0)
  },
})

export const UndoFinishedStep = meta.story({
  beforeEach: () =>
    seedGoals({ invoice: readyGoal({ doing: "export" }) }, "invoice"),
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await button(canvas, "Done"))
    await userEvent.click(await button(canvas, "Undo"))

    await expect(heading(canvas)).toHaveTextContent("Export the time tracker")
    await expect(canvas.queryByText(/^Done: /)).not.toBeInTheDocument()
    await expect(
      canvas.queryByRole("button", { name: "Undo" })
    ).not.toBeInTheDocument()
  },
})

export const ReopenDoneStep = meta.story({
  beforeEach: () =>
    seedGoals({ invoice: everyStateGoal(Date.now()) }, "invoice"),
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await button(canvas, /^Find the billing address/))
    await userEvent.click(await button(canvas, "Not done after all"))

    await expect(
      await rowButton(canvas, "Find the billing address", "Do this one")
    ).toBeInTheDocument()
    // The next question without an answer.
    await expect(heading(canvas)).toHaveTextContent(
      "“Write a 3-line honest email draft”"
    )
  },
})

/** Stuck without a reason: a smaller step takes the place of the one you can't start. */
export const StartSmaller = meta.story({
  beforeEach: () =>
    seedGoals({ invoice: readyGoal({ doing: "export" }) }, "invoice"),
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await button(canvas, /I just can't start/))
    await userEvent.type(
      canvas.getByLabelText("The smallest first action"),
      "Open the time tracker{Enter}"
    )
    await expect(heading(canvas)).toHaveTextContent("Open the time tracker")
    // It needs no answer: it is small enough to start.
    await userEvent.click(await button(canvas, "Put it back"))
    await userEvent.click(
      await rowButton(canvas, "Open the time tracker", "Do this one")
    )
    await userEvent.click(await button(canvas, "Done"))

    // The step it was for is next.
    await expect(
      await rowButton(canvas, "Export the time tracker", "Do this one")
    ).toBeInTheDocument()
    await expect(
      canvas.getByText(/you just couldn't start 1×/)
    ).toBeInTheDocument()
  },
})

export const SomethingInTheWay = meta.story({
  beforeEach: () =>
    seedGoals({ invoice: readyGoal({ doing: "export" }) }, "invoice"),
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await button(canvas, "Something is in the way"))

    await expect(heading(canvas)).toHaveTextContent(
      "What's stopping you from “Export the time tracker”?"
    )
    await expect(
      canvas.getByText(/something was in the way 1×/)
    ).toBeInTheDocument()
    await expect(
      canvas.getByLabelText("What is stopping you")
    ).not.toHaveFocus()
  },
})

export const PostponeStep = meta.story({
  beforeEach: () =>
    seedGoals({ invoice: readyGoal({ doing: "export" }) }, "invoice"),
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await button(canvas, "Not now, pick a time"))
    const [inAnHour] = canvas.getAllByRole("button", { name: /\d:\d\d/ })
    const time = inAnHour.textContent
    await userEvent.click(inAnHour)

    await expect(
      canvas.getByText(`Back on ${time}: Export the time tracker.`)
    ).toBeInTheDocument()
    await expect(
      await rowButton(canvas, "Export the time tracker", "Do it now")
    ).toBeInTheDocument()
  },
})

/** Back from the time to the question, without the time that was typed. */
export const NoTimeAfterAll = meta.story({
  beforeEach: () => seedGoals({ invoice: readyGoal() }, "invoice"),
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await button(canvas, /^Export the time tracker/))
    await userEvent.click(await button(canvas, "Not now, pick a time"))
    await userEvent.type(
      canvas.getByLabelText("Date and time"),
      "2099-01-05T09:30"
    )
    await userEvent.click(await button(canvas, "Back"))

    await expect(heading(canvas)).toHaveTextContent("“Export the time tracker”")
    await expect(canvas.getByLabelText("What is stopping you")).toHaveValue("")
  },
})

export const ClearTime = meta.story({
  beforeEach: () =>
    seedGoals({ invoice: everyStateGoal(Date.now()) }, "invoice"),
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await button(canvas, /^Get the login from Sam/))
    await userEvent.click(await button(canvas, "Clear the time"))

    await expect(
      await rowButton(canvas, "Get the login from Sam", "Do this one")
    ).toBeInTheDocument()
  },
})

export const PastTimeRefused = meta.story({
  beforeEach: () =>
    seedGoals({ invoice: readyGoal({ doing: "export" }) }, "invoice"),
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await button(canvas, "Not now, pick a time"))
    const input = canvas.getByLabelText<HTMLInputElement>("Date and time")
    await userEvent.type(input, "2020-01-01T09:00")
    await userEvent.click(await button(canvas, "Set time"))

    await expect(input.validationMessage).toBe("Pick a time in the future.")
    await expect(heading(canvas)).toHaveTextContent("When will you try again?")
    await expect(savedGoals().invoice.nodes.export.w).toBeUndefined()
  },
})

/** The store looks at the clock every 15 seconds. This shortens that, and returns what puts everything back. */
function hurryClock() {
  // Plain replacements, not spyOn: Storybook reports every call of a spy, and reads the clock to do so.
  const { setInterval } = window
  const { now } = Date
  window.setInterval = ((handler: TimerHandler, ms = 0) =>
    setInterval(handler, Math.min(ms, 50))) as typeof window.setInterval
  return () => {
    window.setInterval = setInterval
    Date.now = now
  }
}

function skipDay() {
  const { now } = Date
  Date.now = () => now() + 24 * 3_600_000
}

export const WaitingStepComesBack = meta.story({
  beforeEach: () => {
    seedGoals({ dentist: waitingGoal(Date.now()) }, "dentist")
    return hurryClock()
  },
  play: async ({ canvas }) => {
    await canvas.findByRole("heading", { name: "Nothing to do right now" })
    skipDay()

    await waitFor(() =>
      expect(heading(canvas)).toHaveTextContent("Pick one and do only that")
    )
  },
})

export const WaitingStepComesBackAtHome = meta.story({
  beforeEach: () => {
    seedGoals({ dentist: waitingGoal(Date.now()) })
    return hurryClock()
  },
  play: async ({ canvas }) => {
    await canvas.findByText("Book the dentist")
    await expect(canvas.queryByText("What you can do now")).toBeNull()
    skipDay()

    await expect(
      await button(
        canvas,
        "Do this one: Call when they open, for Book the dentist"
      )
    ).toBeInTheDocument()
  },
})

export const SaveFails = meta.story({
  beforeEach: () => {
    seedGoals({ invoice: readyGoal({ doing: "export" }) }, "invoice")
    setOnline(false)
    mocked(saveEntry).mockImplementation(() => {
      throw new Error("QuotaExceededError")
    })
  },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await button(canvas, "Done"))

    await expect(
      canvas.getByText("Not saved. Your next change tries again.")
    ).toBeInTheDocument()
    // The change itself is not lost.
    await expect(canvas.getByText(/^Done: Export/)).toBeInTheDocument()
  },
})

/** A change to one goal also saves the other one, which failed before. */
export const FailedSaveIsRetried = meta.story({
  beforeEach: () => {
    seedGoals({ invoice: newGoal(), passport: doneGoal() }, "invoice")
    setOnline(false)
    mocked(saveEntry).mockImplementationOnce(() => {
      throw new Error("QuotaExceededError")
    })
  },
  play: async ({ canvas, userEvent }) => {
    const answer = await button(canvas, "Nothing. I could do it today")
    // The sync at the start would try to save it again too.
    await syncNow()
    await userEvent.click(answer)
    await expect(savedGoals().invoice.nodes.invoice.a).toBe(false)
    await userEvent.click(await button(canvas, "All goals"))
    await userEvent.type(
      await canvas.findByLabelText("Your goal"),
      "Move house{Enter}"
    )

    await expect(canvas.getByText("Saved on this device")).toBeInTheDocument()
    await expect(savedGoals().invoice.nodes.invoice.a).toBe(true)
    await expect(Object.keys(savedGoals())).toHaveLength(3)
  },
})

/** Without storage one can sign in and work as long as the page is open. The server keeps the goals. */
export const StorageBlocked = meta.story({
  beforeEach: () => {
    for (const access of [
      loadAccounts,
      saveAccounts,
      loadEntries,
      loadEntry,
      loadOldGoals,
      saveEntry,
    ])
      mocked(access).mockImplementation(() => {
        throw new Error("SecurityError")
      })
  },
  play: async ({ canvas, userEvent }) => {
    await expect(
      await canvas.findByText("Nothing is saved in this view.")
    ).toBeInTheDocument()
    await userEvent.type(
      canvas.getByLabelText("Email address"),
      "ann@mail.example{Enter}"
    )
    await userEvent.type(
      await canvas.findByLabelText("Six-digit code"),
      `${CODE}{Enter}`
    )
    setOnline(false)
    await userEvent.type(
      await canvas.findByLabelText("Your goal"),
      "Move house{Enter}"
    )
    await expect(heading(canvas)).toHaveTextContent("“Move house”")
    await expect(
      canvas.getByText("Not saved. Your next change tries again.")
    ).toBeInTheDocument()

    setOnline(true)
    await expect(await canvas.findByText("Saved")).toBeInTheDocument()
  },
})

export const ChangedInAnotherTab = meta.story({
  beforeEach: () => seedGoals({ invoice: readyGoal() }),
  play: async ({ canvas }) => {
    await canvas.findAllByText("Send the overdue invoice")
    saveInAnotherTab({ invoice: readyGoal(), passport: doneGoal() })

    await waitFor(() =>
      expect(canvas.getByText("Renew the passport")).toBeInTheDocument()
    )
  },
})

/** What this tab could not save yet is not lost when another tab saves. */
export const UnsavedChangesStay = meta.story({
  beforeEach: () => {
    seedGoals({ invoice: newGoal(), passport: doneGoal() }, "invoice")
    setOnline(false)
    mocked(saveEntry).mockImplementation(() => {
      throw new Error("QuotaExceededError")
    })
  },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await button(canvas, "Nothing. I could do it today"))
    await userEvent.click(await button(canvas, "All goals"))
    await userEvent.click(await rowButton(canvas, "Renew the passport", "Done"))
    await userEvent.click(await button(canvas, /^Renew the passport/))
    await userEvent.click(await button(canvas, "Not done after all"))
    await userEvent.click(await button(canvas, /^Renew the passport/))
    await userEvent.click(await button(canvas, "Delete goal"))
    saveInAnotherTab({
      invoice: newGoal(),
      passport: doneGoal(),
      dentist: waitingGoal(Date.now()),
    })

    await expect(
      await canvas.findByText("Book the dentist")
    ).toBeInTheDocument()
    await expect(
      await rowButton(canvas, "Send the overdue invoice", "Open (1 ready)")
    ).toBeInTheDocument()
    await expect(
      canvas.queryByText("Renew the passport")
    ).not.toBeInTheDocument()
    await expect(
      canvas.getByText("Not saved. Your next change tries again.")
    ).toBeInTheDocument()
  },
})
