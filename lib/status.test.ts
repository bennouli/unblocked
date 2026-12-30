import { expect, test } from "vitest"

import { appleText, statusText } from "./status"

const fine = {
  isReadable: true,
  isSignedIn: true,
  hasUnsaved: false,
  hasUnsent: false,
  isComplete: true,
}

test.each([
  ["Saved", {}],
  ["Saved", { isReadable: false }],
  ["Saved on this device", { hasUnsent: true }],
  [
    "Not saved. Your next change tries again.",
    { hasUnsent: true, hasUnsaved: true },
  ],
  ["Loading your goals…", { isComplete: false }],
  ["Saved on this device", { isComplete: false, hasUnsent: true }],
  ["", { isSignedIn: false, isComplete: false }],
  [
    "Nothing is saved in this view.",
    { isSignedIn: false, isComplete: false, isReadable: false },
  ],
])("“%s” for %o", (text, now) => {
  expect(statusText({ ...fine, ...now })).toBe(text)
})

test("says why somebody isn't signed in with Apple, and that nothing is deleted then", () => {
  const texts = [
    "user_cancelled_authorize",
    "email_not_found",
    "state_mismatch",
    "no-answer",
    "Call 0123456",
  ].map((why) => appleText("sign-in", why))
  expect(texts).toEqual([
    "You didn't sign in with Apple. You can try again, or use your email address.",
    "Apple didn't share an email address that it has checked. Use your email address here instead.",
    "That took too long, or it began in another browser. Try again.",
    "No connection. Try again when you're online.",
    "Signing in with Apple didn't work. Try again in a moment, or use your email address.",
  ])
  expect(appleText("delete", "no-answer")).toBe(
    `Nothing was deleted. ${texts[3]}`
  )
})
