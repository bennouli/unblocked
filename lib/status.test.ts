import { expect, test } from "vitest"

import { statusText } from "./status"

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
