import { expect, test, vi } from "vitest"

import { newAddress, server } from "./test/server"
import { terminal } from "./test/terminal"

test("the mail says the code, how long it is valid, and that it can be ignored", async () => {
  const on = server()
  const email = newAddress()
  await on.browser().askForCode(email)
  const code = await on.codeFor(email)
  expect(on.mailbox).toEqual([
    {
      to: email,
      from: { name: "Unblocked", email: "login@app.example" },
      subject: `Your sign-in code for Unblocked: ${code}`,
      text: `Your sign-in code for Unblocked is ${code}.\n\nIt is valid for 5 minutes. If you did not ask for it, you can ignore this mail.`,
    },
  ])
})

test("the answer doesn't wait for the mail", async () => {
  const EMAIL = { send: () => new Promise(() => {}) } as unknown as SendEmail
  const answer = await server({ EMAIL }).browser().askForCode(newAddress())
  expect(answer.status).toBe(200)
})

const failed = "Sending a sign-in code failed"

test.each<[string, object | null, string]>([
  [
    "with its name for it",
    { code: "E_DAILY_LIMIT" },
    `${failed}: E_DAILY_LIMIT`,
  ],
  ["without one", {}, failed],
  ["with an address in its place", { code: "E_TO someone@x.example" }, failed],
  ["with an address before it", { code: "someone@x.example E_TO" }, failed],
  ["with a number in its place", { code: 5 }, failed],
  ["with nothing at all", null, failed],
])(
  "a mail service that fails %s is logged without what it says",
  async (_, more, line) => {
    const written = terminal()
    const send = async ({ to, text }: EmailMessageBuilder) => {
      throw more && Object.assign(new Error(`${to}: ${text}`), more)
    }
    const on = server({ EMAIL: { send } as unknown as SendEmail })
    const answer = await on.browser().askForCode(newAddress())
    expect(answer.status).toBe(200)
    await vi.waitFor(() => expect(written()).toEqual([line]))
  }
)
