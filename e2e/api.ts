import { readFile } from "node:fs/promises"

import { expect, type Browser, type Page } from "@playwright/test"

/** Where scripts/e2e-server.sh writes what the Worker says. playwright-e2e.config.ts tells it so. */
export const WORKER_LOG = "test-results/e2e-worker.log"

let addresses = 0

/**
 * An email address and a network address that no other test has: there is a limit on codes for each, and network
 * addresses count as one if they share the first 48 bits. Locally the Worker believes the header that Cloudflare sets when it is deployed.
 */
export function newPerson() {
  const n = process.pid * 100 + ++addresses
  return {
    email: `someone-${n}@mail.example`,
    headers: {
      "cf-connecting-ip": `2001:${((n >> 16) & 0xffff).toString(16)}:${(n & 0xffff).toString(16)}::1`,
    },
  }
}

export type Person = ReturnType<typeof newPerson>

/** The last code that was sent to an address. A local Worker writes them to its terminal, and nowhere else. */
export async function codeFor(email: string) {
  let code: string | undefined
  await expect(async () => {
    const log = await readFile(WORKER_LOG, "utf8")
    code = log.split(`Sign-in code for ${email}: `).at(-1)!.slice(0, 6)
    expect(code).toMatch(/^\d{6}$/)
  }).toPass({ timeout: 10_000 })
  return code!
}

/** A browser that nobody has used before, where this person will sign in. */
export async function newBrowser(browser: Browser, { headers }: Person) {
  const context = await browser.newContext({ extraHTTPHeaders: headers })
  const page = await context.newPage()
  await page.goto("/")
  return page
}

/** Signs in on the page that is open, with the code that was sent. */
export async function signIn(page: Page, { email }: Person) {
  await page.getByLabel("Email address").fill(email)
  await page.getByRole("button", { name: "Send me a code" }).click()
  const code = page.getByLabel("Six-digit code")
  await expect(code).toBeFocused()
  await code.fill(await codeFor(email))
  await page.getByRole("button", { name: "Sign in", exact: true }).click()
  await expect(page.getByLabel("Your goal")).toBeVisible()
}
