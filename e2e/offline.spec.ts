import { expect, test, type Page } from "@playwright/test"

test("opens without a network after the first visit, and keeps working", async ({
  page,
}) => {
  await page.goto("/")
  await page.evaluate(() => navigator.serviceWorker.ready)
  await page.getByLabel("Your goal").fill("Send the invoice")
  await page.getByRole("button", { name: "Start" }).click()

  await reloadOffline(page)
  await page.getByRole("button", { name: "Open" }).click()
  await page.getByLabel("What is stopping you").fill("Find my hours")
  await page.getByRole("button", { name: "Add", exact: true }).click()
  await expect(page.getByRole("listitem")).toHaveText(/^Find my hours/)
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
  await expect(page.getByText("Saved", { exact: true })).toBeVisible()
})

async function reloadOffline(page: Page) {
  // Without the browser's own cache, which would hide a file that the service worker did not store.
  const devtools = await page.context().newCDPSession(page)
  await devtools.send("Network.clearBrowserCache")
  await page.context().setOffline(true)
  await page.reload()
}
