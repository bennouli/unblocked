import { expect, test } from "@playwright/test"

import { newBrowser, newPerson } from "./api"

// Apple itself can't be asked: it accepts no local address. What only a real browser shows is that its page may send a form
// here from another origin, that the cookie from the start is there on the way back, and that neither the service worker
// nor the page's own files get in between. Signing in all the way is in worker/apple-sign-in.test.ts.

test("somebody who cancels at Apple is back at signing in", async ({
  browser,
  baseURL,
}) => {
  const page = await newBrowser(browser, newPerson())
  let sentFrom: string | undefined
  // In place of Apple. Nothing of this reaches the real one.
  await page.context().route("https://*.apple.com/**", async (route) => {
    const { searchParams } = new URL(route.request().url())
    sentFrom = searchParams.get("client_id")!
    // Only the path: a local Worker always says port 3000, where the developer's own server may be running.
    const { pathname } = new URL(searchParams.get("redirect_uri")!)
    await route.fulfill({
      contentType: "text/html",
      body: `<form method="post" action="${baseURL}${pathname}">
        <input name="state" value="${searchParams.get("state")}">
        <input name="error" value="user_cancelled_authorize">
        <button>Cancel</button>
      </form>`,
    })
  })
  // From here on the service worker answers for the page.
  await page.evaluate(() => navigator.serviceWorker.ready)
  await page.reload()
  await page.getByRole("button", { name: "Continue with Apple" }).click()
  await page.getByRole("button", { name: "Cancel" }).click()

  // `state_mismatch` would have another text: the cookie came along.
  await expect(page.getByText(/^You didn't sign in with Apple/)).toBeVisible()
  await expect(page.getByLabel("Email address")).toBeVisible()
  expect(sentFrom).toBe("example.app.web")
  expect(new URL(page.url()).search).toBe("")

  await page.reload()
  await expect(page.getByLabel("Email address")).toBeVisible()
  await expect(page.getByText(/^You didn't sign in/)).toBeHidden()
})
