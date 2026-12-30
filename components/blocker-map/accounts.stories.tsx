import { expect, waitFor, type within } from "storybook/test"

import preview from "@/.storybook/preview"
import { syncNow } from "@/lib/goal-store"

import { BlockerMap } from "./BlockerMap"
import { doneGoal, newGoal, readyGoal, waitingGoal } from "./fixtures"
import {
  ANN,
  onDevice,
  savedGoals,
  seedEnded,
  seedGoals,
  seedParked,
  seedSignedOut,
  seedUnsent,
  signOutInAnotherTab,
} from "./story-goals"
import {
  CODE,
  goalsOnServer,
  serverSays,
  setOnline,
  setSession,
} from "./story-server"

// Signing in, signing out and what becomes of the goals. The whole app with its real store and sync; only the storage and
// the network are mocked.
const meta = preview.meta({
  component: BlockerMap,
  tags: ["!autodocs"],
  parameters: { layout: "fullscreen" },
  afterEach: () => syncNow(),
})

type Canvas = ReturnType<typeof within>
type User = {
  type: (field: HTMLElement, text: string) => Promise<void>
  clear: (field: HTMLElement) => Promise<void>
  click: (button: HTMLElement) => Promise<void>
}

const BEN = { id: "ben", email: "ben@mail.example" }

const heading = (canvas: Canvas) => canvas.getByRole("heading", { level: 1 })
const click = async (canvas: Canvas, user: User, name: string) =>
  user.click(await canvas.findByRole("button", { name }))

async function signIn(canvas: Canvas, user: User, email = ANN.email) {
  const field = await canvas.findByLabelText("Email address")
  await user.clear(field)
  await user.type(field, `${email}{Enter}`)
  await user.type(
    await canvas.findByLabelText("Six-digit code"),
    `${CODE}{Enter}`
  )
}

/** Signed out, there is nothing but signing in. */
export const SignedOut = meta.story({
  beforeEach: () => seedSignedOut(),
  // The first story here is the only one where the app hasn't loaded anything before.
  play: async ({ canvas }) => {
    await canvas.findByLabelText("Email address")
    await expect(heading(canvas)).not.toHaveFocus()
  },
})

/** On a new device: the goals come from the server. */
export const SignIn = meta.story({
  beforeEach: () => {
    seedSignedOut()
    goalsOnServer(ANN.id).save("invoice", readyGoal())
  },
  play: async ({ canvas, userEvent }) => {
    await signIn(canvas, userEvent)
    await expect(
      await canvas.findAllByText("Send the overdue invoice")
    ).not.toHaveLength(0)
    await expect(heading(canvas)).toHaveFocus()
    await expect(savedGoals()).toEqual({ invoice: readyGoal() })
    await expect(await canvas.findByText("Saved")).toBeInTheDocument()
  },
})

/** The goals haven't come yet, so nothing says that there are none. */
export const FirstSyncFails = meta.story({
  beforeEach: () => {
    seedSignedOut()
    serverSays("/api/v1/goals", 500, { error: "server-error" })
  },
  play: async ({ canvas, userEvent }) => {
    await signIn(canvas, userEvent)
    await expect(
      await canvas.findByText("Loading your goals…")
    ).toBeInTheDocument()
    await expect(canvas.queryByText("Example")).not.toBeInTheDocument()
  },
})

/** What was saved before there were accounts comes along, and leaves its old place once the server has it. */
export const OldGoals = meta.story({
  beforeEach: () =>
    seedSignedOut({ invoice: readyGoal(), passport: doneGoal() }),
  play: async ({ canvas, userEvent }) => {
    await signIn(canvas, userEvent)
    await expect(
      await canvas.findByText("Renew the passport")
    ).toBeInTheDocument()
    await waitFor(() => expect(onDevice().old).toEqual({}))
    await expect(goalsOnServer(ANN.id).goals()).toEqual({
      invoice: readyGoal(),
      passport: doneGoal(),
    })
  },
})

export const OpenAccount = meta.story({
  beforeEach: () => seedGoals({ invoice: readyGoal() }),
  play: async ({ canvas, userEvent }) => {
    await click(canvas, userEvent, "Account")
    await expect(heading(canvas)).toHaveTextContent("Your account")
    await expect(heading(canvas)).toHaveFocus()
    await expect(canvas.getByText(/ann@mail\.example/)).toBeInTheDocument()
    await click(canvas, userEvent, "All goals")
    await expect(heading(canvas)).toHaveTextContent(
      "What do you want to get done?"
    )
    await expect(heading(canvas)).toHaveFocus()
    await click(canvas, userEvent, "Account")
  },
})

export const SignOut = meta.story({
  beforeEach: () => seedGoals({ invoice: readyGoal() }),
  play: async ({ canvas, userEvent }) => {
    await click(canvas, userEvent, "Account")
    await click(canvas, userEvent, "Sign out")
    await expect(
      await canvas.findByText(
        "You are signed out. Your goals are no longer on this device."
      )
    ).toBeInTheDocument()
    await expect(heading(canvas)).toHaveTextContent("Sign in")
    await expect(onDevice()).toEqual({
      accounts: { current: null, parked: [] },
      data: {},
      old: {},
    })
    // The server still has them.
    await signIn(canvas, userEvent)
    await expect(
      await canvas.findAllByText("Send the overdue invoice")
    ).not.toHaveLength(0)
    await expect(canvas.queryByText(/^You are signed out/)).toBeNull()
    await click(canvas, userEvent, "Account")
    await click(canvas, userEvent, "Sign out")
    await canvas.findByText(/^You are signed out/)
  },
})

/** A change from a moment ago is sent first, so there is nothing to ask. */
export const SignOutRightAfterAChange = meta.story({
  play: async ({ canvas, userEvent }) => {
    await userEvent.type(
      await canvas.findByLabelText("Your goal"),
      "Move house{Enter}"
    )
    await click(canvas, userEvent, "All goals")
    await canvas.findByRole("button", { name: "Undo" })
    await click(canvas, userEvent, "Account")
    // It would undo what isn't on screen.
    await expect(canvas.queryByRole("button", { name: "Undo" })).toBeNull()
    await click(canvas, userEvent, "Sign out")
    await canvas.findByText(/^You are signed out/)
    const [goal] = Object.values(goalsOnServer(ANN.id).goals())
    await expect(goal.nodes[goal.root].t).toBe("Move house")
  },
})

const seedUnsendable = () => {
  seedGoals({ passport: doneGoal() })
  seedUnsent("invoice", readyGoal(), "too-large")
}

/** Some changes can't be sent: they would be lost. */
export const SignOutWithUnsentChanges = meta.story({
  beforeEach: seedUnsendable,
  play: async ({ canvas, userEvent }) => {
    await expect(
      await canvas.findByText("Only on this device")
    ).toBeInTheDocument()
    await click(canvas, userEvent, "Account")
    await click(canvas, userEvent, "Sign out")
    await expect(
      await canvas.findByText(
        "1 goal has changes that are only on this device. Signing out removes them for good."
      )
    ).toBeInTheDocument()
    await expect(heading(canvas)).toHaveFocus()
    await expect(Object.keys(savedGoals())).toHaveLength(2)

    await click(canvas, userEvent, "Stay signed in")
    await expect(heading(canvas)).toHaveTextContent("Your account")
    await click(canvas, userEvent, "Sign out")
    await canvas.findByText(/^1 goal has changes/)
  },
})

export const SignOutAnyway = meta.story({
  beforeEach: seedUnsendable,
  play: async ({ canvas, userEvent }) => {
    await click(canvas, userEvent, "Account")
    await click(canvas, userEvent, "Sign out")
    await canvas.findByText(/^1 goal has changes/)
    setOnline(false)
    await click(canvas, userEvent, "Sign out anyway")
    await expect(
      await canvas.findByText(/^You are still signed in\. No connection/)
    ).toBeInTheDocument()
    await expect(Object.keys(savedGoals())).toHaveLength(2)
    setOnline(true)
    await click(canvas, userEvent, "Sign out anyway")
    await canvas.findByText(/^You are signed out/)
    await expect(onDevice().data).toEqual({})
  },
})

/** The page was closed while they signed out. The next one finishes that before it shows anything. */
export const SignOutGoesOn = meta.story({
  beforeEach: () => {
    seedGoals({ invoice: readyGoal() })
    onDevice().accounts.current!.leaving = true
  },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText(/^You are signed out/)
    ).toBeInTheDocument()
    await expect(onDevice().data).toEqual({})
  },
})

/** Until the server has answered, nobody sees goals, or a way to sign in. */
export const SigningOut = meta.story({
  beforeEach: () => {
    seedGoals({ invoice: readyGoal() })
    onDevice().accounts.current!.leaving = true
    window.fetch = () => new Promise(() => {})
  },
  play: async ({ canvas }) => {
    await expect(await canvas.findByText("Signing out…")).toBeInTheDocument()
    await expect(canvas.queryByRole("heading")).toBeNull()
  },
})

export const SignedOutInAnotherTab = meta.story({
  beforeEach: () => seedGoals({ invoice: readyGoal() }, "invoice"),
  play: async ({ canvas }) => {
    await canvas.findByText("Pick one and do only that")
    signOutInAnotherTab()
    await waitFor(() => expect(heading(canvas)).toHaveTextContent("Sign in"))
  },
})

/** The same without a network: the session goes on, and the app doesn't pretend otherwise. */
export const SignOutDoesNotGoOn = meta.story({
  beforeEach: () => {
    seedGoals({ invoice: readyGoal() })
    onDevice().accounts.current!.leaving = true
    setOnline(false)
  },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findAllByText("Send the overdue invoice")
    ).not.toHaveLength(0)
    await expect(onDevice().accounts.current!.leaving).toBe(false)
  },
})

export const DeleteAccount = meta.story({
  beforeEach: () => {
    seedGoals({ invoice: readyGoal() })
    serverSays("/api/auth/delete-user", 400, { code: "SESSION_EXPIRED" })
  },
  play: async ({ canvas, userEvent }) => {
    await click(canvas, userEvent, "Account")
    await click(canvas, userEvent, "Delete account")
    await click(canvas, userEvent, "Delete everything")
    const field = await canvas.findByLabelText("Six-digit code")
    await expect(Object.keys(savedGoals())).toEqual(["invoice"])
    // Now the sign-in is new enough.
    serverSays("/api/auth/delete-user", 200)
    await userEvent.type(field, `${CODE}{Enter}`)
    await expect(
      await canvas.findByText("Your account and your goals are deleted.")
    ).toBeInTheDocument()
    await expect(heading(canvas)).toHaveTextContent("Sign in")
    await expect(onDevice().data).toEqual({})
  },
})

/** The session was over, and only this request finds out. */
export const DeleteWithoutASession = meta.story({
  beforeEach: () => seedGoals({ invoice: readyGoal() }),
  play: async ({ canvas, userEvent }) => {
    await click(canvas, userEvent, "Account")
    await syncNow()
    setSession(null)
    await click(canvas, userEvent, "Delete account")
    await click(canvas, userEvent, "Delete everything")
    await expect(
      await canvas.findByText("Your sign-in has ended. Sign in again first.")
    ).toHaveRole("alert")
    await expect(Object.keys(savedGoals())).toEqual(["invoice"])
    await click(canvas, userEvent, "Keep my account")
    await click(canvas, userEvent, "Sign in again")
    await expect(await canvas.findByLabelText("Email address")).toHaveValue(
      ANN.email
    )
  },
})

/** The user signs in again in another tab before the answer to signing out is here. */
export const SignedInAgainMeanwhile = meta.story({
  beforeEach: () => seedGoals({ invoice: readyGoal() }),
  play: async ({ canvas, userEvent }) => {
    await click(canvas, userEvent, "Account")
    await syncNow()
    const { fetch } = window
    let isAnswered = false
    let wasNoted: boolean | undefined
    window.fetch = async (path, init) => {
      // In case the page is closed now.
      wasNoted ??= onDevice().accounts.current!.leaving
      const answer = await fetch(path, init)
      if (path === "/api/auth/sign-out") {
        onDevice().accounts.current = { ...ANN, key: "again" }
        setSession(ANN.id)
        isAnswered = true
      }
      return answer
    }
    await click(canvas, userEvent, "Sign out")
    await waitFor(() => expect(isAnswered).toBe(true))
    await expect(wasNoted).toBe(true)
    await expect(
      await canvas.findByRole("button", { name: "Sign out" })
    ).toBeInTheDocument()
    await expect(Object.keys(savedGoals())).toEqual(["invoice"])
  },
})

/** The address got a new account since, because the old one was deleted on another device. That one isn't deleted. */
export const DeleteFindsAnotherAccount = meta.story({
  beforeEach: () => {
    seedGoals({ invoice: readyGoal() })
    serverSays("/api/auth/delete-user", 400, { code: "SESSION_EXPIRED" })
  },
  play: async ({ canvas, userEvent }) => {
    await click(canvas, userEvent, "Account")
    await click(canvas, userEvent, "Delete account")
    await click(canvas, userEvent, "Delete everything")
    const field = await canvas.findByLabelText("Six-digit code")
    serverSays("/api/auth/delete-user", 200)
    serverSays("/api/auth/sign-in/email-otp", 200, {
      user: { id: "ann-2", email: ANN.email },
    })
    setSession("ann-2")
    await userEvent.type(field, `${CODE}{Enter}`)
    await waitFor(() =>
      expect(heading(canvas)).toHaveTextContent("What do you want to get done?")
    )
    await expect(onDevice().accounts).toMatchObject({
      current: { id: "ann-2" },
      parked: [ANN],
    })
    await expect(Object.keys(savedGoals())).toEqual(["invoice"])
  },
})

/** The session is over: everything stays and can be edited, and the app asks to sign in again. */
export const SessionEnds = meta.story({
  beforeEach: () => {
    seedGoals({ invoice: newGoal() }, "invoice")
    setSession(null)
  },
  play: async ({ canvas, userEvent }) => {
    await expect(
      await canvas.findByText(/^Your sign-in has ended/)
    ).toBeInTheDocument()
    await click(canvas, userEvent, "Nothing. I could do it today")
    await expect(heading(canvas)).toHaveTextContent("Pick one and do only that")
    await expect(canvas.getByText("Saved on this device")).toBeInTheDocument()
  },
})

/** Back where they were, and what they did meanwhile is sent. */
export const SignInAgain = meta.story({
  beforeEach: () => {
    seedGoals({ invoice: readyGoal() }, "invoice")
    seedUnsent("passport", doneGoal())
    seedEnded()
  },
  play: async ({ canvas, userEvent }) => {
    await click(canvas, userEvent, "Sign in again")
    await expect(heading(canvas)).toHaveTextContent("Sign in again")
    await expect(heading(canvas)).toHaveFocus()
    await expect(await canvas.findByLabelText("Email address")).toHaveValue(
      ANN.email
    )
    await click(canvas, userEvent, "Back")
    await expect(heading(canvas)).toHaveTextContent("Pick one and do only that")
    await expect(heading(canvas)).toHaveFocus()

    await click(canvas, userEvent, "Sign in again")
    await signIn(canvas, userEvent)
    await waitFor(() =>
      expect(heading(canvas)).toHaveTextContent("Pick one and do only that")
    )
    await expect(canvas.queryByText(/^Your sign-in has ended/)).toBeNull()
    await waitFor(() =>
      expect(Object.keys(goalsOnServer(ANN.id).goals()).sort()).toEqual([
        "invoice",
        "passport",
      ])
    )
  },
})

/** Somebody else signs in: they get their own goals, and Ann's wait for her. */
export const SomebodyElseSignsIn = meta.story({
  beforeEach: () => {
    seedUnsent("invoice", readyGoal())
    seedEnded()
    goalsOnServer(BEN.id).save("dentist", waitingGoal())
  },
  play: async ({ canvas, userEvent }) => {
    await click(canvas, userEvent, "Sign in again")
    await signIn(canvas, userEvent, BEN.email)
    await expect(
      await canvas.findAllByText("Book the dentist")
    ).not.toHaveLength(0)
    await expect(canvas.queryByText("Send the overdue invoice")).toBeNull()
    await expect(Object.keys(goalsOnServer(BEN.id).goals())).toEqual([
      "dentist",
    ])
    await expect(savedGoals(ANN.id)).toEqual({ invoice: readyGoal() })

    await click(canvas, userEvent, "Account")
    await expect(canvas.getByText(ANN.email)).toBeInTheDocument()
  },
})

export const RemoveGoalsOfOthers = meta.story({
  beforeEach: () => {
    seedGoals({ invoice: readyGoal() })
    seedParked(BEN, { dentist: waitingGoal() })
  },
  play: async ({ canvas, userEvent }) => {
    await click(canvas, userEvent, "Account")
    await click(canvas, userEvent, "Remove")
    await click(canvas, userEvent, "Keep them")
    await expect(savedGoals(BEN.id)).toEqual({ dentist: waitingGoal() })
    await click(canvas, userEvent, "Remove")
    await click(canvas, userEvent, "Remove them")
    await expect(canvas.queryByText("Also on this device")).toBeNull()
    await expect(Object.keys(onDevice().data)).toEqual([ANN.id])
    await expect(Object.keys(savedGoals())).toEqual(["invoice"])
  },
})
