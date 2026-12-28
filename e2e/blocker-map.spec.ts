import { expect, test } from "@playwright/test"

// The few flows that must work in the real app with real storage. Single behaviours are tested in the stories.

test("work on a goal, with the progress still there after a reload", async ({
  page,
}) => {
  await page.goto("/")
  await page.getByLabel("Your goal").fill("Send the invoice")
  await page.getByRole("button", { name: "Start" }).click()
  const blocker = page.getByLabel("What is stopping you")
  await blocker.fill("Find my hours")
  await page.getByRole("button", { name: "Add", exact: true }).click()
  await page.getByRole("button", { name: "That's everything" }).click()
  await page.getByRole("button", { name: "Nothing. I could do it" }).click()
  await page.getByRole("button", { name: "Do this one" }).click()

  // A started step is still the only thing on screen when you come back.
  await page.reload()
  await expect(page.getByRole("status")).toHaveText("Saved")
  await page.getByRole("button", { name: "Open (1 ready)" }).click()
  await expect(page.getByRole("heading")).toHaveText("Find my hours")
  await page.getByRole("button", { name: "Done", exact: true }).click()

  await page.reload()
  await page.getByRole("button", { name: "Open (1 ready)" }).click()
  await expect(page.getByRole("listitem")).toHaveText(/^Send the invoice/)
})

test("a postponed step still waits after a reload", async ({ page }) => {
  await page.goto("/")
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
