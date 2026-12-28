import { readFile } from "node:fs/promises"

import { expect, type APIRequestContext } from "@playwright/test"

/** Where scripts/e2e-server.sh writes what the Worker says. playwright-e2e.config.ts tells it so. */
export const WORKER_LOG = "test-results/e2e-worker.log"

let addresses = 0

/**
 * An email address and a network address that no other test has: there is a limit on codes for each. Locally the Worker
 * believes the header that Cloudflare sets when it is deployed.
 */
export function newPerson() {
  const n = process.pid * 100 + ++addresses
  return {
    email: `someone-${n}@mail.example`,
    headers: {
      "cf-connecting-ip": `2001:db8:${((n >> 16) & 0xffff).toString(16)}:${(n & 0xffff).toString(16)}::1`,
    },
  }
}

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

/** Signs in through the API: `request` has the session then. */
export async function signIn(
  request: APIRequestContext,
  { email, headers }: ReturnType<typeof newPerson>
) {
  const post = async (path: string, data: object) =>
    expect(await request.post(`/api/auth/${path}`, { data, headers })).toBeOK()
  await post("email-otp/send-verification-otp", { email, type: "sign-in" })
  await post("sign-in/email-otp", { email, otp: await codeFor(email) })
}
