import { expect, test, vi } from "vitest"

import type { Goal } from "./graph"
import { createTestBrowser, createTestTab } from "./test-storage"

const goal: Goal = {
  root: "g",
  nodes: { g: { t: "Hi", n: [], a: true, d: false } },
  doing: null,
  stuck: { blocker: 0, start: 0 },
  at: 1,
}

test("accounts that can't be read are none", () => {
  const browser = createTestBrowser()
  const { storage } = createTestTab(browser)
  const none = { current: null, parked: [] }
  expect(storage.loadAccounts()).toEqual(none)
  for (const text of ["", "null", "{", `{"current":null}`]) {
    browser.saved.set("unblocked:accounts", text)
    expect(storage.loadAccounts()).toEqual(none)
  }
})

test("only the goals of accounts are named when they change", () => {
  const { storage } = createTestTab(createTestBrowser())
  let say: (e: { key: string }) => void = () => {}
  let type = ""
  vi.stubGlobal("window", {
    addEventListener: (to: string, listener: typeof say) => {
      type = to
      say = listener
    },
  })
  const heard = vi.fn()
  storage.onChangedElsewhere(heard)
  vi.unstubAllGlobals()
  expect(type).toBe("storage")
  for (const key of [
    "x-unblocked:account:ann:goal:a",
    "unblocked:account:ann:cursor",
    "unblocked:goal:a",
  ])
    say({ key })
  expect(heard).not.toHaveBeenCalled()
  say({ key: "unblocked:account:ann:goal:long-id" })
  expect(heard).toHaveBeenCalledExactlyOnceWith({
    what: "goal",
    account: "ann",
    id: "long-id",
  })
})

test("a key that goes away while they are listed doesn't matter", () => {
  const browser = createTestBrowser()
  const { storage } = createTestTab(browser)
  storage.saveEntry("ann", "a", { goal })
  // One more than there are.
  vi.spyOn(browser.saved, "size", "get").mockReturnValue(2)
  expect(storage.loadEntries("ann")).toEqual({ a: { goal } })
})
