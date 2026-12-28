import { afterEach, expect, test, vi } from "vitest"

import { goTo, readAppleReturn, takeAppleReturn } from "./address-bar"

afterEach(() => void vi.unstubAllGlobals())

test("knows the ways back from Apple", () => {
  expect(readAppleReturn("?apple=sign-in")).toEqual({
    to: "sign-in",
    error: null,
  })
  expect(readAppleReturn("?apple=delete&error=no_code")).toEqual({
    to: "delete",
    error: "no_code",
  })
  for (const other of ["", "?apple", "?apple=x", "?error=x", "?from=a-link"])
    expect(readAppleReturn(other)).toBeNull()
})

/** A page at this address, as far as this module looks. */
function openAt(pathname: string, search: string) {
  const page = { pathname, search, assign: vi.fn() }
  const replaceState = vi.fn((_state, _title, address: string) => {
    Object.assign(page, { pathname: address, search: "" })
  })
  vi.stubGlobal("location", page)
  vi.stubGlobal("history", { state: { next: 1 }, replaceState })
  return { page, replaceState }
}

test("says once that the user is back, and leaves a clean address", () => {
  const { page, replaceState } = openAt("/", "?apple=sign-in&error=x")
  expect(takeAppleReturn()).toEqual({ to: "sign-in", error: "x" })
  expect(page).toMatchObject({ pathname: "/", search: "" })
  // Next.js keeps its own notes there.
  expect(replaceState).toHaveBeenCalledWith({ next: 1 }, "", "/")
  expect(takeAppleReturn()).toBeNull()
})

test("leaves any other address alone", () => {
  const { replaceState } = openAt("/", "?from=a-link")
  expect(takeAppleReturn()).toBeNull()
  expect(replaceState).not.toHaveBeenCalled()
})

test("goes to another page", () => {
  const { page } = openAt("/", "")
  goTo("https://appleid.apple.com/")
  expect(page.assign).toHaveBeenCalledWith("https://appleid.apple.com/")
})
