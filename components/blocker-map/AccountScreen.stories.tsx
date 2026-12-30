import { expect, waitFor, type within } from "storybook/test"

import preview from "@/.storybook/preview"

import { AccountScreen } from "./AccountScreen"
import { readyGoal } from "./fixtures"
import { inPage } from "./page-decorator"
import { ANN, seedParked, wentTo } from "./story-goals"
import {
  APPLE_PAGE,
  CODE,
  seedApple,
  serverSays,
  setOnline,
} from "./story-server"

const BEN = { id: "ben", email: "ben@mail.example" }
const DELETE = "/api/auth/delete-user"

// What goes on in the rest of the app is in accounts.stories.tsx.
const meta = preview.meta({
  component: AccountScreen,
  decorators: [inPage],
  // The stories share one keyboard focus.
  tags: ["!autodocs"],
  parameters: { layout: "fullscreen" },
  args: { account: { ...ANN, key: "story" }, parked: [] },
})

export const Overview = meta.story()

export const SessionEnded = meta.story({
  args: { account: { ...ANN, key: "story", ended: true } },
})

export const GoalsOfOthers = meta.story({ args: { parked: [BEN] } })

export const SignOutOffline = meta.story({
  beforeEach: () => setOnline(false),
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: "Sign out" }))
    await expect(
      await canvas.findByText(
        "You are still signed in. No connection. Try again when you're online."
      )
    ).toHaveRole("alert")
  },
})

/** The session is over, so nobody is told that it goes on. */
export const SignOutLaterOffline = meta.story({
  args: { account: { ...ANN, key: "story", ended: true } },
  beforeEach: () => setOnline(false),
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: "Sign out" }))
    await expect(
      await canvas.findByText("No connection. Try again when you're online.")
    ).toHaveRole("alert")
  },
})

export const Delete = meta.story({
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      canvas.getByRole("button", { name: "Delete account" })
    )
    const heading = canvas.getByRole("heading", {
      name: "Delete your account?",
    })
    await expect(heading).toHaveFocus()
  },
})

export const DeleteFails = meta.story({
  beforeEach: () => serverSays(DELETE, 500, { error: "server-error" }),
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      canvas.getByRole("button", { name: "Delete account" })
    )
    await userEvent.click(
      canvas.getByRole("button", { name: "Delete everything" })
    )
    await expect(
      await canvas.findByText("That didn't work. Try again in a moment.")
    ).toHaveRole("alert")
  },
})

/** What went wrong is forgotten once they go back. */
export const DeleteFailedBefore = meta.story({
  beforeEach: () => serverSays(DELETE, 500, { error: "server-error" }),
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      canvas.getByRole("button", { name: "Delete account" })
    )
    await userEvent.click(
      canvas.getByRole("button", { name: "Delete everything" })
    )
    await canvas.findByText(/^That didn't work/)
    await userEvent.click(
      canvas.getByRole("button", { name: "Keep my account" })
    )
    await expect(
      canvas.getByRole("heading", { name: "Your account" })
    ).toHaveFocus()
    await expect(canvas.queryByText(/^That didn't work/)).toBeNull()
    await userEvent.click(
      canvas.getByRole("button", { name: "Delete account" })
    )
    await expect(canvas.queryByText(/^That didn't work/)).toBeNull()
  },
})

/** More than a day after signing in. */
export const DeleteWithCode = meta.story({
  beforeEach: () => serverSays(DELETE, 400, { code: "SESSION_EXPIRED" }),
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      canvas.getByRole("button", { name: "Delete account" })
    )
    await userEvent.click(
      canvas.getByRole("button", { name: "Delete everything" })
    )
    const field = await canvas.findByLabelText("Six-digit code")
    await expect(field).toHaveFocus()
    await expect(
      canvas.getByText(
        `We sent a code to ${ANN.email}. It works for 5 minutes.`
      )
    ).toBeInTheDocument()
    await userEvent.type(field, `${CODE.replace("1", "2")}{Enter}`)
    await expect(
      await canvas.findByText(/^That code doesn't work/)
    ).toBeInTheDocument()
  },
})

/** Without the code there is nothing to enter. */
export const DeleteCodeNotSent = meta.story({
  beforeEach: () => {
    serverSays(DELETE, 400, { code: "SESSION_EXPIRED" })
    serverSays("/api/auth/email-otp/send-verification-otp", 429)
  },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      canvas.getByRole("button", { name: "Delete account" })
    )
    await userEvent.click(
      canvas.getByRole("button", { name: "Delete everything" })
    )
    await expect(
      await canvas.findByText(
        "That was a lot of codes in a short time. Take a break and go on later."
      )
    ).toHaveRole("alert")
    await expect(canvas.queryByLabelText("Six-digit code")).toBeNull()
  },
})

/** Changes that are nowhere else: the text says so. */
export const RemoveGoalsOfOthers = meta.story({
  args: { parked: [BEN] },
  beforeEach: () => seedParked(BEN, { a: readyGoal(), b: readyGoal() }),
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: "Remove" }))
    await expect(
      canvas.getByText(
        "1 goal of ben@mail.example has changes that are only here. Removing them can't be undone."
      )
    ).toBeInTheDocument()
  },
})

/** More than a day after signing in, where one can sign in with Apple: a code may not reach a hidden address. */
async function signInAgain({
  canvas,
  userEvent,
}: {
  canvas: ReturnType<typeof within>
  userEvent: { click: (button: HTMLElement) => Promise<void> }
}) {
  await userEvent.click(canvas.getByRole("button", { name: "Delete account" }))
  await userEvent.click(
    canvas.getByRole("button", { name: "Delete everything" })
  )
  await expect(
    await canvas.findByRole("heading", { name: "Is it you?" })
  ).toHaveFocus()
}

const seedOldSignIn = () => {
  seedApple()
  serverSays(DELETE, 400, { code: "SESSION_EXPIRED" })
}

export const DeleteWithApple = meta.story({
  beforeEach: seedOldSignIn,
  play: async ({ canvas, userEvent }) => {
    await signInAgain({ canvas, userEvent })
    await userEvent.click(
      canvas.getByRole("button", { name: "Continue with Apple" })
    )
    await waitFor(() =>
      expect(wentTo()).toEqual([`${APPLE_PAGE}?for=/?apple=delete`])
    )
  },
})

export const DeleteWithACodeInstead = meta.story({
  beforeEach: seedOldSignIn,
  play: async ({ canvas, userEvent }) => {
    await signInAgain({ canvas, userEvent })
    const send = canvas.getByRole("button", { name: "Send me a code" })
    setOnline(false)
    await userEvent.click(send)
    await expect(
      await canvas.findByText("No connection. Try again when you're online.")
    ).toHaveRole("alert")
    setOnline(true)
    await userEvent.click(send)
    await expect(await canvas.findByLabelText("Six-digit code")).toHaveFocus()
  },
})
