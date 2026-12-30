import { expect, test, type Page } from "@playwright/test"

import { newBrowser, newPerson, signIn } from "./api"

test("opens and works without a network, and the other device gets it later", async ({
  browser,
}) => {
  const person = newPerson()
  const page = await newBrowser(browser, person)
  await page.evaluate(() => navigator.serviceWorker.ready)
  await signIn(page, person)
  await page.getByLabel("Your goal").fill("Send the invoice")
  await page.getByRole("button", { name: "Start" }).click()
  await expect(page.getByRole("status")).toHaveText("Saved")

  await reloadOffline(page)
  await page.getByRole("button", { name: "Open" }).click()
  await page.getByLabel("What is stopping you").fill("Find my hours")
  await page.getByRole("button", { name: "Add", exact: true }).click()
  await expect(page.getByRole("listitem")).toHaveText(/^Find my hours/)
  await expect(page.getByRole("status")).toHaveText("Saved on this device")

  await page.context().setOffline(false)
  await expect(page.getByRole("status")).toHaveText("Saved")
  const other = await newBrowser(browser, person)
  await signIn(other, person)
  await other.getByRole("button", { name: "Open" }).click()
  await expect(other.getByRole("listitem")).toHaveText(/^Find my hours/)
})

test("a later visit stores the page again", async ({ page }) => {
  await page.goto("/")
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready
    // As when the browser needs the space.
    for (const name of await caches.keys()) await caches.delete(name)
  })
  await page.reload()
  await expect
    .poll(() => page.evaluate(async () => !!(await caches.match("/"))))
    .toBe(true)
  // A visit that finds everything stored already.
  await page.reload({ waitUntil: "networkidle" })

  await reloadOffline(page)
  await page.goto("/?from=a-link")
  await expect(page.getByLabel("Email address")).toBeVisible()
})

test("a visit to another file leaves the stored page alone", async ({
  page,
}) => {
  await page.goto("/")
  await page.evaluate(() => navigator.serviceWorker.ready)
  await page.goto("/icon.svg", { waitUntil: "networkidle" })

  await page.context().setOffline(true)
  await page.goto("/")
  await expect(page.getByLabel("Email address")).toBeVisible()
})

test("an answer of the API never comes from the device", async ({ page }) => {
  await page.goto("/")
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready
    const [name] = await caches.keys()
    await (await caches.open(name)).put("/api/health", new Response("old"))
  })

  await reloadOffline(page)
  await expect(page.getByLabel("Email address")).toBeVisible()
  const answer = page.evaluate(() => fetch("/api/health").then((r) => r.text()))
  await expect(answer).rejects.toThrow("Failed to fetch")
})

async function reloadOffline(page: Page) {
  // Without the browser's own cache, which would hide a file that the service worker did not store.
  const devtools = await page.context().newCDPSession(page)
  await devtools.send("Network.clearBrowserCache")
  await page.context().setOffline(true)
  await page.reload()
}
