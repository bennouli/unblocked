import { expect, test } from "@playwright/test"

import { newBrowser, newPerson, signIn } from "./api"

test("goals from before there were accounts arrive in the account, and signing out leaves nothing", async ({
  browser,
}) => {
  const person = newPerson()
  const page = await newBrowser(browser, person)
  await page.evaluate(() =>
    localStorage.setItem(
      "unblocked:goal:abc",
      // As the app saved it then.
      JSON.stringify({
        root: "g",
        nodes: { g: { t: "Send the invoice", n: [], a: false, d: false } },
        doing: null,
        stuck: { blocker: 0, start: 0 },
        at: 1,
      })
    )
  )
  await page.reload()
  await signIn(page, person)
  await expect(page.getByRole("listitem")).toHaveText(/^Send the invoice/)
  await expect(page.getByText("Saved", { exact: true })).toBeVisible()

  await page.getByRole("button", { name: "Account" }).click()
  await page.getByRole("button", { name: "Sign out" }).click()
  await expect(page.getByText(/^You are signed out/)).toBeVisible()
  const { cookies, origins } = await page.context().storageState()
  expect(cookies).toEqual([])
  expect(JSON.stringify(origins)).not.toMatch(/invoice|mail\.example/)
  await page.reload()
  await expect(page.getByLabel("Email address")).toBeVisible()

  const other = await newBrowser(browser, person)
  await signIn(other, person)
  await expect(other.getByRole("listitem")).toHaveText(/^Send the invoice/)
})
