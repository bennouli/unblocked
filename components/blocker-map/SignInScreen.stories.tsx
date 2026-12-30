import { expect, waitFor, type within } from "storybook/test"

import preview from "@/.storybook/preview"

import { inPage } from "./page-decorator"
import { SignInScreen } from "./SignInScreen"
import { seedSignedOut, wentTo } from "./story-goals"
import {
  APPLE_PAGE,
  CODE,
  seedApple,
  serverSays,
  setOnline,
} from "./story-server"

const SEND = "/api/auth/email-otp/send-verification-otp"
const ENTER = "/api/auth/sign-in/email-otp"
const EMAIL = "ann@mail.example"

const meta = preview.meta({
  component: SignInScreen,
  decorators: [inPage],
  // The stories share one keyboard focus.
  tags: ["!autodocs"],
  parameters: { layout: "fullscreen" },
  beforeEach: () => seedSignedOut(),
})

type Canvas = ReturnType<typeof within>
type Play = {
  canvas: Canvas
  userEvent: {
    type: (field: HTMLElement, text: string) => Promise<void>
    click: (button: HTMLElement) => Promise<void>
  }
}

const address = (canvas: Canvas) => canvas.getByLabelText("Email address")
const codeField = (canvas: Canvas) => canvas.findByLabelText("Six-digit code")

/** Gets to the code, and enters one. */
async function enter({ canvas, userEvent }: Play, code: string) {
  await userEvent.type(address(canvas), `${EMAIL}{Enter}`)
  await userEvent.type(await codeField(canvas), `${code}{Enter}`)
}

/** Expects this to be said about the field, which is ready to be corrected. */
async function expectProblem(canvas: Canvas, field: HTMLElement, text: string) {
  await expect(await canvas.findByText(text)).toHaveRole("alert")
  await expect(field).toHaveFocus()
  await expect(field).toHaveAccessibleDescription(text)
}

export const Address = meta.story()

export const Again = meta.story({ args: { again: EMAIL } })

const appleButton = (canvas: Canvas) =>
  canvas.findByRole("button", { name: "Continue with Apple" })

/** The server has signing in with Apple, too. */
export const WithApple = meta.story({
  beforeEach: seedApple,
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await appleButton(canvas))
    await waitFor(() =>
      expect(wentTo()).toEqual([`${APPLE_PAGE}?for=/?apple=sign-in`])
    )
    // Coming back with the browser's button, they can use it again.
    await userEvent.click(await appleButton(canvas))
    await waitFor(() => expect(wentTo()).toHaveLength(2))
  },
})

export const AppleOffline = meta.story({
  beforeEach: seedApple,
  play: async ({ canvas, userEvent }) => {
    const button = await appleButton(canvas)
    setOnline(false)
    await userEvent.click(button)
    await expect(
      await canvas.findByText("No connection. Try again when you're online.")
    ).toHaveRole("alert")
    await expect(wentTo()).toEqual([])
  },
})

/** Nothing about codes, which they never asked for. */
export const AppleTooOften = meta.story({
  beforeEach: () => {
    seedApple()
    serverSays("/api/auth/sign-in/social", 429, {}, { "x-retry-after": "600" })
  },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await appleButton(canvas))
    await expect(
      await canvas.findByText(
        "That was a lot in a short time. You can go on in 10 minutes."
      )
    ).toHaveRole("alert")
  },
})

const seedUnavailable = () =>
  serverSays("/api/v1/config", 200, {
    signIn: { email: false, apple: false },
  })

/** The server has no accounts, such as before it is set up. */
export const NotPossible = meta.story({
  beforeEach: seedUnavailable,
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText("Signing in isn't possible here right now.")
    ).toBeInTheDocument()
    await expect(canvas.queryByRole("img")).not.toBeInTheDocument()
    await expect(
      canvas.queryByLabelText("Email address")
    ).not.toBeInTheDocument()
  },
})

export const PossibleAgain = meta.story({
  beforeEach: seedUnavailable,
  play: async ({ canvas, userEvent }) => {
    const again = await canvas.findByRole("button", { name: "Try again" })
    serverSays("/api/v1/config", 200, {
      signIn: { email: true, apple: false },
    })
    await userEvent.click(again)
    await expect(
      await canvas.findByLabelText("Email address")
    ).toBeInTheDocument()
    await expect(canvas.getByRole("heading")).toHaveFocus()
  },
})

export const NoAddress = meta.story({
  play: async ({ canvas, userEvent }) => {
    await userEvent.type(address(canvas), "  {Enter}")
    await expectProblem(
      canvas,
      address(canvas),
      "That doesn't look like an email address."
    )
  },
})

export const NotAnAddress = meta.story({
  beforeEach: () => serverSays(SEND, 400, { code: "INVALID_EMAIL" }),
  play: async ({ canvas, userEvent }) => {
    await userEvent.type(address(canvas), "ann")
    await userEvent.click(
      canvas.getByRole("button", { name: "Send me a code" })
    )
    await expectProblem(
      canvas,
      address(canvas),
      "That doesn't look like an email address."
    )
  },
})

export const NoConnection = meta.story({
  beforeEach: () => setOnline(false),
  play: async ({ canvas, userEvent }) => {
    await userEvent.type(address(canvas), `${EMAIL}{Enter}`)
    await expectProblem(
      canvas,
      address(canvas),
      "No connection. Try again when you're online."
    )
  },
})

export const TooManyTries = meta.story({
  beforeEach: () => serverSays(SEND, 429, {}, { "x-retry-after": "61" }),
  play: async ({ canvas, userEvent }) => {
    await userEvent.type(address(canvas), `${EMAIL}{Enter}`)
    await expect(
      await canvas.findByText(
        "That was a lot of codes in a short time. You can go on in 2 minutes."
      )
    ).toBeInTheDocument()
    serverSays(SEND, 429, {}, { "x-retry-after": "60" })
    await userEvent.type(address(canvas), "{Enter}")
    await expect(
      await canvas.findByText(
        "That was a lot of codes in a short time. You can go on in a minute."
      )
    ).toBeInTheDocument()
    serverSays(SEND, 429)
    await userEvent.type(address(canvas), "{Enter}")
    await expect(
      await canvas.findByText(
        "That was a lot of codes in a short time. Take a break and go on later."
      )
    ).toBeInTheDocument()
    // The server has said long ago that it doesn't have this.
    await expect(
      canvas.queryByRole("button", { name: "Continue with Apple" })
    ).toBeNull()
  },
})

/** While the request is on its way, another click does nothing. */
export const Sending = meta.story({
  play: async ({ canvas, userEvent }) => {
    let requests = 0
    window.fetch = (path) => {
      if (path === SEND) requests++
      return new Promise(() => {})
    }
    await userEvent.type(address(canvas), `${EMAIL}{Enter}`)
    await userEvent.click(
      await canvas.findByRole("button", { name: "Sending…" })
    )
    await expect(requests).toBe(1)
  },
})

export const Code = meta.story({
  play: async ({ canvas, userEvent }) => {
    await userEvent.type(address(canvas), ` ${EMAIL} {Enter}`)
    const field = await codeField(canvas)
    await expect(field).toHaveFocus()
    await expect(
      canvas.getByText(`We sent a code to ${EMAIL}. It works for 5 minutes.`)
    ).toBeInTheDocument()
  },
})

export const CodeWithWordsAroundIt = meta.story({
  play: async ({ canvas, userEvent }) => {
    await userEvent.type(address(canvas), `${EMAIL}{Enter}`)
    const field = await codeField(canvas)
    await userEvent.click(field)
    await userEvent.paste("Your code is 123 456. It works for 5 minutes.")
    await expect(field).toHaveValue("123456")
  },
})

export const CodeTooShort = meta.story({
  play: async ({ canvas, userEvent }) => {
    await enter({ canvas, userEvent }, "12345")
    await expectProblem(
      canvas,
      await codeField(canvas),
      "The code has six digits."
    )
  },
})

export const WrongCode = meta.story({
  play: async ({ canvas, userEvent }) => {
    await enter({ canvas, userEvent }, "111111")
    await expectProblem(
      canvas,
      await codeField(canvas),
      "That code doesn't work. Check the mail, or get a new one."
    )
  },
})

export const ExpiredCode = meta.story({
  beforeEach: () => serverSays(ENTER, 400, { code: "OTP_EXPIRED" }),
  play: async ({ canvas, userEvent }) => {
    await enter({ canvas, userEvent }, CODE)
    await expectProblem(
      canvas,
      await codeField(canvas),
      "That code has run out. Get a new one."
    )
  },
})

export const UsedUpCode = meta.story({
  beforeEach: () => serverSays(ENTER, 403, { code: "TOO_MANY_ATTEMPTS" }),
  play: async ({ canvas, userEvent }) => {
    await enter({ canvas, userEvent }, CODE)
    await expectProblem(
      canvas,
      await codeField(canvas),
      "Too many wrong tries for this code. Get a new one."
    )
  },
})

/** A new code takes the place of the last one, and of what was wrong with that. */
export const NewCode = meta.story({
  play: async ({ canvas, userEvent }) => {
    await enter({ canvas, userEvent }, "111111")
    await canvas.findByText(/^That code doesn't work/)
    await userEvent.click(
      canvas.getByRole("button", { name: "Send a new code" })
    )
    await expect(
      await canvas.findByText(
        `We sent a new code to ${EMAIL}. It works for 5 minutes.`
      )
    ).toBeInTheDocument()
    await expect(await codeField(canvas)).toHaveValue("")
    await expect(await codeField(canvas)).toHaveFocus()
    await expect(
      canvas.queryByText(/^That code doesn't work/)
    ).not.toBeInTheDocument()
  },
})

export const AnotherAddress = meta.story({
  play: async ({ canvas, userEvent }) => {
    await userEvent.type(address(canvas), `${EMAIL}{Enter}`)
    await userEvent.click(
      await canvas.findByRole("button", { name: "Use another address" })
    )
    await expect(address(canvas)).toHaveValue(EMAIL)
    await expect(address(canvas)).toHaveFocus()
  },
})
