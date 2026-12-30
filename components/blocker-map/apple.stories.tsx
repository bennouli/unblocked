import { expect, waitFor, type within } from "storybook/test"

import preview from "@/.storybook/preview"
import { syncNow } from "@/lib/goal-store"

import { BlockerMap } from "./BlockerMap"
import { doneGoal, readyGoal, waitingGoal } from "./fixtures"
import {
  ANN,
  onDevice,
  savedGoals,
  seedBackFromApple,
  seedEnded,
  seedGoals,
  seedSignedOut,
  seedUnsent,
} from "./story-goals"
import {
  goalsOnServer,
  seedApple,
  serverSays,
  setOnline,
  setSession,
} from "./story-server"

// The page that Apple sent the user back to: the whole app with its real store and sync. The way there and back through the
// Worker is in worker/apple-sign-in.test.ts and e2e/apple.spec.ts.
const meta = preview.meta({
  component: BlockerMap,
  tags: ["!autodocs"],
  parameters: { layout: "fullscreen" },
  beforeEach: seedApple,
  afterEach: () => syncNow(),
})

type Canvas = ReturnType<typeof within>

const BEN = { id: "ben", email: "ben@mail.example" }

const heading = (canvas: Canvas) => canvas.findByRole("heading", { level: 1 })

export const Back = meta.story({
  beforeEach: () => {
    seedSignedOut({ passport: doneGoal() })
    setSession(ANN.id)
    goalsOnServer(ANN.id).save("invoice", readyGoal())
    seedBackFromApple("sign-in")
  },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findAllByText("Send the overdue invoice")
    ).not.toHaveLength(0)
    // Also what was here from before there were accounts.
    await expect(
      await canvas.findByText("Renew the passport")
    ).toBeInTheDocument()
    await waitFor(() => expect(onDevice().old).toEqual({}))
    await expect(onDevice().accounts).toMatchObject({
      current: ANN,
      parked: [],
    })
    await expect(canvas.queryByRole("alert")).toBeNull()
  },
})

/** Until it is known who they are, nobody sees goals, or a way to sign in. */
export const ComingBack = meta.story({
  beforeEach: () => {
    seedSignedOut()
    seedBackFromApple("sign-in")
    window.fetch = () => new Promise(() => {})
  },
  play: async ({ canvas }) => {
    await expect(await canvas.findByText("Signing in…")).toBeInTheDocument()
    await expect(canvas.queryByRole("heading")).toBeNull()
  },
})

export const BackAfterTheSessionEnded = meta.story({
  beforeEach: () => {
    seedUnsent("invoice", readyGoal())
    seedEnded()
    setSession(ANN.id)
    seedBackFromApple("sign-in")
  },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findAllByText("Send the overdue invoice")
    ).not.toHaveLength(0)
    await expect(canvas.queryByText(/^Your sign-in has ended/)).toBeNull()
    await waitFor(() =>
      expect(Object.keys(goalsOnServer(ANN.id).goals())).toEqual(["invoice"])
    )
  },
})

export const BackAsSomebodyElse = meta.story({
  beforeEach: () => {
    seedUnsent("invoice", readyGoal())
    seedEnded()
    setSession(BEN.id)
    goalsOnServer(BEN.id).save("dentist", waitingGoal())
    seedBackFromApple("sign-in")
  },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findAllByText("Book the dentist")
    ).not.toHaveLength(0)
    await expect(canvas.queryByText("Send the overdue invoice")).toBeNull()
    await expect(savedGoals(ANN.id)).toEqual({ invoice: readyGoal() })
    await expect(onDevice().accounts).toMatchObject({
      current: BEN,
      parked: [ANN],
    })
  },
})

export const Cancelled = meta.story({
  beforeEach: () => {
    seedSignedOut()
    seedBackFromApple("sign-in", "user_cancelled_authorize")
  },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText(/^You didn't sign in with Apple\./)
    ).toBeInTheDocument()
    await expect(await heading(canvas)).toHaveTextContent("Sign in")
    await canvas.findByRole("button", { name: "Continue with Apple" })
  },
})

/** Back on the page to sign in again, with the way back to the goals. What went wrong is forgotten once it works. */
export const CancelledAfterTheSessionEnded = meta.story({
  beforeEach: () => {
    seedGoals({ invoice: readyGoal() })
    seedEnded()
    seedBackFromApple("sign-in", "user_cancelled_authorize")
  },
  play: async ({ canvas, userEvent }) => {
    await expect(await heading(canvas)).toHaveTextContent("Sign in again")
    await userEvent.type(canvas.getByLabelText("Email address"), "{Enter}")
    await userEvent.type(
      await canvas.findByLabelText("Six-digit code"),
      "123456{Enter}"
    )
    await expect(
      await canvas.findAllByText("Send the overdue invoice")
    ).not.toHaveLength(0)
    await expect(
      canvas.queryByText(/^You didn't sign in with Apple/)
    ).toBeNull()
  },
})

/** In another tab they did sign in meanwhile. */
export const CancelledButSignedIn = meta.story({
  beforeEach: () => {
    seedGoals({ invoice: readyGoal() })
    seedBackFromApple("sign-in", "user_cancelled_authorize")
  },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findAllByText("Send the overdue invoice")
    ).not.toHaveLength(0)
    await expect(await heading(canvas)).toHaveTextContent(
      "What do you want to get done?"
    )
    await expect(canvas.queryByText(/^You didn't sign in/)).toBeNull()
  },
})

export const BackOffline = meta.story({
  beforeEach: () => {
    seedSignedOut()
    seedBackFromApple("sign-in")
    setOnline(false)
  },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText("No connection. Try again when you're online.")
    ).toBeInTheDocument()
    await expect(await heading(canvas)).toHaveTextContent("Sign in")
  },
})

/** The page was closed while they signed out, which goes on, whatever happened at Apple. */
export const CancelledWhileSigningOut = meta.story({
  beforeEach: () => {
    seedGoals({ invoice: readyGoal() })
    onDevice().accounts.current!.leaving = true
    seedBackFromApple("sign-in", "user_cancelled_authorize")
  },
  play: async ({ canvas }) => {
    await canvas.findByText(/^You are signed out/)
    await expect(onDevice().data).toEqual({})
  },
})

/** They signed in again to delete the account. That takes one more click: a link can't delete anything. */
export const BackToDelete = meta.story({
  beforeEach: () => {
    seedGoals({ invoice: readyGoal() })
    seedBackFromApple("delete")
  },
  play: async ({ canvas, userEvent }) => {
    await expect(await heading(canvas)).toHaveTextContent(
      "Delete your account?"
    )
    await expect(Object.keys(savedGoals())).toEqual(["invoice"])
    await expect(Object.keys(goalsOnServer(ANN.id).goals())).toEqual([
      "invoice",
    ])
    await userEvent.click(
      canvas.getByRole("button", { name: "Delete everything" })
    )
    await expect(
      await canvas.findByText("Your account and your goals are deleted.")
    ).toBeInTheDocument()
    await expect(onDevice().data).toEqual({})
  },
})

/** They chose another account at Apple. Neither is deleted. */
export const BackToDeleteAsSomebodyElse = meta.story({
  beforeEach: () => {
    seedGoals({ invoice: readyGoal() })
    setSession(BEN.id)
    seedBackFromApple("delete")
  },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText("This is another account. Nothing was deleted.")
    ).toBeInTheDocument()
    await expect(await heading(canvas)).toHaveTextContent(
      "What do you want to get done?"
    )
    await expect(onDevice().accounts).toMatchObject({
      current: BEN,
      parked: [ANN],
    })
  },
})

export const CancelledDeleting = meta.story({
  beforeEach: () => {
    seedGoals({ invoice: readyGoal() })
    seedBackFromApple("delete", "user_cancelled_authorize")
  },
  play: async ({ canvas, userEvent }) => {
    await expect(
      await canvas.findByText(/^Nothing was deleted\. You didn't sign in/)
    ).toBeInTheDocument()
    await expect(await heading(canvas)).toHaveTextContent(
      "Delete your account?"
    )
    await userEvent.click(
      canvas.getByRole("button", { name: "Keep my account" })
    )
    await expect(await heading(canvas)).toHaveTextContent("Your account")
  },
})

/** Without a session there is nothing that could be deleted. */
export const DeletingAfterTheSessionEnded = meta.story({
  beforeEach: () => {
    seedGoals({ invoice: readyGoal() })
    seedEnded()
    serverSays("/api/auth/get-session", 200, null)
    seedBackFromApple("delete")
  },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText(/^Nothing was deleted\. Signing in with Apple/)
    ).toBeInTheDocument()
    await expect(await heading(canvas)).toHaveTextContent("Sign in again")
  },
})
