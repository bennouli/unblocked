import { expect, waitFor, type within } from "storybook/test"

import preview from "@/.storybook/preview"
import { openGoal, syncNow } from "@/lib/goal-store"
import type { Goal } from "@/lib/graph"

import { BlockerMap } from "./BlockerMap"
import { newGoal, readyGoal } from "./fixtures"
import {
  ANN,
  saveInAnotherTab,
  savedGoals,
  seedGoals,
  seedUnsent,
} from "./story-goals"
import { goalsOnServer, setOnline } from "./story-server"

// Goals that change on another device while the app is open. The whole app with its real store and sync; only the storage
// and the network are mocked.
const meta = preview.meta({
  component: BlockerMap,
  tags: ["!autodocs"],
  parameters: { layout: "fullscreen" },
  afterEach: () => syncNow(),
})

type Canvas = ReturnType<typeof within>

const heading = (canvas: Canvas) => canvas.getByRole("heading", { level: 1 })
const button = (canvas: Canvas, name: string | RegExp) =>
  canvas.findByRole("button", { name })

/** Another device changes the invoice goal, or deletes it, and this one hears of it. */
function elsewhere(change: ((goal: Goal) => void) | null) {
  const server = goalsOnServer(ANN.id)
  const goal = structuredClone(server.goals().invoice)
  change?.(goal)
  server.save("invoice", change && goal)
  // As when the user comes back to the app.
  document.dispatchEvent(new Event("visibilitychange"))
}

const addStep = (goal: Goal) => {
  goal.nodes.new = { t: "Ask Sam", n: [], a: false, d: false }
  goal.nodes.invoice.n.unshift("new")
}

/** The question, the text that is half typed and the keyboard stay. Undo would undo the other device's work, so it goes. */
export const ChangedWhileTyping = meta.story({
  beforeEach: () => seedGoals({ invoice: newGoal() }, "invoice"),
  play: async ({ canvas, userEvent }) => {
    const input = await canvas.findByLabelText("What is stopping you")
    await userEvent.type(input, "Find my hours{Enter}")
    await expect(await button(canvas, "Undo")).toBeInTheDocument()
    await syncNow()
    // What the server says about this device's own change is no news.
    await expect(await button(canvas, "Undo")).toBeInTheDocument()

    await userEvent.type(input, "Find the addr")
    elsewhere(addStep)
    await expect(await canvas.findAllByText("Ask Sam")).not.toHaveLength(0)
    await expect(heading(canvas)).toHaveTextContent(
      "What else is stopping you from “Send the overdue invoice”?"
    )
    await expect(input).toHaveValue("Find the addr")
    await expect(input).toHaveFocus()
    await expect(canvas.queryByRole("button", { name: "Undo" })).toBeNull()
  },
})

/** Another device started a step. This one goes on with its question, and shows the step when the goal is opened anew. */
export const StartedElsewhere = meta.story({
  beforeEach: () => {
    const goal = readyGoal()
    goal.nodes.hours.a = false
    seedGoals({ invoice: goal }, "invoice")
  },
  play: async ({ canvas, userEvent }) => {
    const question = "“I don't know my hours”"
    await waitFor(() => expect(heading(canvas)).toHaveTextContent(question))
    elsewhere((goal) => (goal.doing = "draft"))
    await waitFor(() => expect(savedGoals().invoice.doing).toBe("draft"))
    await expect(heading(canvas)).toHaveTextContent(question)
    await userEvent.type(
      canvas.getByLabelText("What is stopping you"),
      "Ask Sam{Enter}"
    )
    await expect(heading(canvas)).toHaveTextContent(question)

    await userEvent.click(await button(canvas, "All goals"))
    await userEvent.click(await button(canvas, /^Open/))
    await expect(heading(canvas)).toHaveTextContent(
      "Write a 3-line honest email draft"
    )
  },
})

/** The step on this device's screen stays, and every way on from it works. */
export const PutBackElsewhere = meta.story({
  beforeEach: () =>
    seedGoals({ invoice: readyGoal({ doing: "export" }) }, "invoice"),
  play: async ({ canvas, userEvent }) => {
    const ways = [
      "Put it back",
      "Something is in the way",
      "Done",
      "Not now, pick a time",
    ]
    for (const way of ways) {
      await waitFor(() =>
        expect(heading(canvas)).toHaveTextContent("Export the time tracker")
      )
      await syncNow()
      elsewhere((goal) => {
        goal.doing = null
        goal.at++
      })
      await waitFor(() => expect(savedGoals().invoice.doing).toBeNull())
      await expect(heading(canvas)).toHaveTextContent("Export the time tracker")
      await userEvent.click(await button(canvas, way))
      if (way === "Not now, pick a time")
        await userEvent.click(
          canvas.getAllByRole("button", { name: /\d:\d\d/ })[0]
        )
      await expect(heading(canvas)).not.toHaveTextContent(
        /^Export the time tracker$/
      )
      if (way === ways.at(-1)) return
      await syncNow()
      // And on to the next.
      elsewhere((goal) => {
        goal.nodes.export.d = false
        goal.nodes.export.a = true
        goal.at++
      })
      await syncNow()
      await userEvent.click((await canvas.findAllByText("Do this one"))[0])
    }
  },
})

export const StepDeletedElsewhere = meta.story({
  beforeEach: () => {
    const goal = readyGoal()
    goal.nodes.hours.a = false
    goal.nodes.fear.a = false
    seedGoals({ invoice: goal }, "invoice")
  },
  play: async ({ canvas, userEvent }) => {
    const input = await canvas.findByLabelText("What is stopping you")
    await userEvent.type(input, "Find my hou")
    elsewhere((goal) => {
      delete goal.nodes.hours
      delete goal.nodes.export
      goal.nodes.invoice.n = ["fear"]
    })
    await waitFor(() =>
      expect(heading(canvas)).toHaveTextContent(
        "“Scared of what the client says”"
      )
    )
    // It was about the other step.
    await expect(canvas.getByLabelText("What is stopping you")).toHaveValue("")
  },
})

export const GoalDeletedElsewhere = meta.story({
  beforeEach: () => seedGoals({ invoice: newGoal() }, "invoice"),
  play: async ({ canvas, userEvent }) => {
    await userEvent.type(
      await canvas.findByLabelText("What is stopping you"),
      "Find my hou"
    )
    elsewhere(null)
    await expect(
      await canvas.findByText(
        "“Send the overdue invoice” was deleted somewhere else."
      )
    ).toBeInTheDocument()
    await expect(canvas.getByLabelText("Your goal")).toHaveValue("")
  },
})

/** Another tab changes the goal that is open here: the same as from another device. */
export const ChangedInAnotherTab = meta.story({
  beforeEach: () => seedGoals({ invoice: newGoal() }, "invoice"),
  play: async ({ canvas, userEvent }) => {
    const input = await canvas.findByLabelText("What is stopping you")
    await userEvent.type(input, "Find my hours{Enter}")
    await userEvent.type(input, "Find the addr")
    const goal = structuredClone(savedGoals().invoice)
    addStep(goal)
    saveInAnotherTab({ invoice: goal })
    await expect(await canvas.findAllByText("Ask Sam")).not.toHaveLength(0)
    await expect(input).toHaveValue("Find the addr")
    await expect(canvas.queryByRole("button", { name: "Undo" })).toBeNull()
  },
})

/** Two devices made something of the same goal, and this one was offline. Both have it all in the end. */
export const BackOnline = meta.story({
  beforeEach: () => {
    seedGoals({ invoice: newGoal() }, "invoice")
    setOnline(false)
  },
  play: async ({ canvas, userEvent }) => {
    await userEvent.type(
      await canvas.findByLabelText("What is stopping you"),
      "Find my hours{Enter}"
    )
    await expect(canvas.getByText("Saved on this device")).toBeInTheDocument()
    // It tried, and now waits before it tries again. The network is back sooner.
    await syncNow()
    const server = goalsOnServer(ANN.id)
    const goal = structuredClone(server.goals().invoice)
    addStep(goal)
    server.save("invoice", goal)

    setOnline(true)
    await expect(await canvas.findByText("Saved")).toBeInTheDocument()
    await expect(canvas.getAllByText("Ask Sam")).not.toHaveLength(0)
    const steps = Object.values(server.goals().invoice.nodes)
    await expect(steps.map(({ t }) => t).sort()).toEqual([
      "Ask Sam",
      "Find my hours",
      "Send the overdue invoice",
    ])
  },
})

export const Offline = meta.story({
  beforeEach: () => {
    seedGoals({ invoice: readyGoal() })
    seedUnsent("passport", newGoal())
    setOnline(false)
  },
})

/** A change goes to the server by itself, a moment later. */
export const SentByItself = meta.story({
  play: async ({ canvas, userEvent }) => {
    await userEvent.type(
      await canvas.findByLabelText("Your goal"),
      "Move house{Enter}"
    )
    await waitFor(
      () => expect(Object.keys(goalsOnServer(ANN.id).goals())).toHaveLength(1),
      { timeout: 5000 }
    )
  },
})

const expectNotice = async (canvas: Canvas, text: string) =>
  expect(await canvas.findByText(text)).toBeInTheDocument()

/** The goal is open, and the server didn't take it for this reason. */
function seedRefused(reason: string) {
  seedUnsent("invoice", readyGoal(), reason)
  openGoal("invoice")
}

export const TooLarge = meta.story({
  beforeEach: () => seedRefused("too-large"),
  play: ({ canvas }) =>
    expectNotice(
      canvas,
      "This goal is only on this device: it is too big for your account. Delete some of its steps, there may be 1000."
    ),
})

export const TooLargeTogether = meta.story({
  beforeEach: () => seedRefused("merge-too-large"),
  play: ({ canvas }) =>
    expectNotice(
      canvas,
      "This goal is only on this device: with what you added on another one it is too big. Delete some steps you don't need."
    ),
})

export const AccountFull = meta.story({
  beforeEach: () => seedRefused("account-full"),
  play: ({ canvas }) =>
    expectNotice(
      canvas,
      "This goal is only on this device: your account is full. Delete a goal you don't need, there may be 1000."
    ),
})

/** For a reason that is new to the app, or for a mistake in it. */
export const NotAccepted = meta.story({
  beforeEach: () => seedRefused("something new"),
  play: ({ canvas }) =>
    expectNotice(
      canvas,
      "This goal is only on this device: your account can't take it as it is."
    ),
})

/** The account has another goal under the same id. Both stay, and so does the user. */
export const TwoGoalsUnderOneId = meta.story({
  beforeEach: () => {
    seedUnsent("invoice", readyGoal())
    goalsOnServer(ANN.id).save("invoice", {
      ...newGoal(),
      root: "other",
      nodes: { other: { t: "Move house", n: [], a: true, d: false } },
    })
    setOnline(false)
    openGoal("invoice")
  },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await button(canvas, /^Export the time tracker/))
    await userEvent.type(
      canvas.getByLabelText("What is stopping you"),
      "Find the password{Enter}"
    )
    setOnline(true)
    await waitFor(() =>
      expect(Object.keys(goalsOnServer(ANN.id).goals())).toHaveLength(2)
    )
    await expect(heading(canvas)).toHaveTextContent("“Export the time tracker”")
    await expect(canvas.getAllByText("Find the password")).not.toHaveLength(0)
    await userEvent.click(await button(canvas, "Undo"))
    await expect(canvas.queryByText("Find the password")).toBeNull()
    await userEvent.click(await button(canvas, "All goals"))
    await expect(await canvas.findAllByText("Move house")).not.toHaveLength(0)
    await expect(
      canvas.getAllByText("Send the overdue invoice")
    ).not.toHaveLength(0)
  },
})
