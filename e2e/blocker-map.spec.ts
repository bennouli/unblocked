import { expect, test } from "@playwright/test"

import { newBrowser, newPerson, signIn } from "./api"

// The few flows that must work in the real app with real storage. Single behaviours are tested in the stories.

test("work on a goal, and go on with it in another browser", async ({
  browser,
}) => {
  const person = newPerson()
  const page = await newBrowser(browser, person)
  await signIn(page, person)
  await page.getByLabel("Your goal").fill("Send the invoice 🥁")
  await page.getByRole("button", { name: "Start" }).click()
  const blocker = page.getByLabel("What is stopping you")
  await blocker.fill("Find my hours")
  await page.getByRole("button", { name: "Add", exact: true }).click()
  await page.getByRole("button", { name: "That's everything" }).click()
  await page.getByRole("button", { name: "Nothing. I could do it" }).click()
  await page.getByRole("button", { name: "Do this one" }).click()
  await expect(page.getByRole("status")).toHaveText("Saved")

  // A started step is the only thing on screen there as well.
  const other = await newBrowser(browser, person)
  await signIn(other, person)
  await other.getByRole("button", { name: "Open (1 ready)" }).click()
  await expect(other.getByRole("heading")).toHaveText("Find my hours")
  await other.getByRole("button", { name: "Done", exact: true }).click()
  await expect(other.getByText("Saved", { exact: true })).toBeVisible()

  await page.reload()
  await page.getByRole("button", { name: "Open (1 ready)" }).click()
  await expect(page.getByRole("listitem")).toHaveText(/^Send the invoice 🥁/)
})

test("a postponed step still waits after a reload", async ({ browser }) => {
  const person = newPerson()
  const page = await newBrowser(browser, person)
  await signIn(page, person)
  await page.getByLabel("Your goal").fill("Call the dentist")
  await page.getByRole("button", { name: "Start" }).click()
  await page.getByRole("button", { name: "Not now, pick a time" }).click()
  await page.getByLabel("Date and time").fill("2099-01-02T10:00")
  await page.getByRole("button", { name: "Set time" }).click()

  await page.reload()
  await page.getByRole("listitem").getByRole("button").click()
  await expect(
    page.getByRole("heading", { name: "Nothing to do right now" })
  ).toBeVisible()
  await expect(page.getByRole("button", { name: "Do it now" })).toBeVisible()
})
