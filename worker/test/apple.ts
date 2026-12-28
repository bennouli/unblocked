import {
  exportJWK,
  exportPKCS8,
  generateKeyPair,
  jwtVerify,
  SignJWT,
  type CryptoKey,
  type JWTPayload,
} from "jose"
import { vi } from "vitest"

import type { Client } from "./server"

// Stands in for Apple at the network: every request that the Worker makes ends here. It signs and checks like the real
// one, with keys that are made for each run.

export const APPLE = "https://appleid.apple.com"
export const WEB = "example.app.web"
export const IOS = "example.app"
export const START = "/api/auth/sign-in/social"
export const RETURN = "/api/auth/callback/apple"
export const FROM_APP = "/api/auth/sign-in/apple"

const TEAM = "TEAM000000"
const KEY = "KEY0000000"
const SIX_MONTHS = 15777000

const apples = await generateKeyPair("RS256", { extractable: true })
const strangers = await generateKeyPair("RS256", { extractable: true })
const ours = await generateKeyPair("ES256", { extractable: true })

/** What a Worker needs to know for signing in with Apple. */
export const APPLE_SETUP = {
  APPLE_TEAM_ID: TEAM,
  APPLE_KEY_ID: KEY,
  APPLE_PRIVATE_KEY: await exportPKCS8(ours.privateKey),
  APPLE_SERVICES_ID: WEB,
  APPLE_APP_ID: IOS,
}

export interface Person {
  sub: string
  email?: string
  /** Apple sends it as a truth value or as a text. */
  email_verified?: boolean | string
}

let people = 0

/** Somebody with an Apple account, which no other test has. */
export const newPerson = (email?: string): Person => {
  const n = ++people
  return {
    sub: `00${n}.apple`,
    email: email ?? `apple-${n}@mail.example`,
    email_verified: true,
  }
}

export const sha256 = async (text: string) =>
  Buffer.from(
    await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))
  ).toString("hex")

/** An identity token as Apple makes it, or with something wrong. */
export async function identityToken(
  claims: JWTPayload,
  { key = apples.privateKey, kid = "apple-1", alg = "RS256" } = {} as {
    key?: CryptoKey | Uint8Array
    kid?: string
    alg?: string
  }
) {
  const now = Math.floor(Date.now() / 1000)
  return new SignJWT({ iss: APPLE, iat: now, exp: now + 86400, ...claims })
    .setProtectedHeader({ alg, kid })
    .sign(key)
}

export const strangersKey = strangers.privateKey

type Grant = {
  clientId: string
  redirectURI: string | null
  claims: JWTPayload
}

export type FakeApple = ReturnType<typeof fakeApple>

/** Apple until the end of the test. */
export function fakeApple() {
  const grants = new Map<string, Grant>()
  const revoked: { clientId: string; token: string }[] = []
  const secrets: string[] = []
  const asked: string[] = []
  /** Answers in place of the usual ones, by path. */
  const says: Record<string, () => Response | Promise<Response>> = {}
  let issued = 0

  const refuse = (error: string) => Response.json({ error }, { status: 400 })

  /** As Apple's docs describe a client secret. */
  async function isFromUs(form: URLSearchParams) {
    const secret = form.get("client_secret")!
    secrets.push(secret)
    try {
      const { payload, protectedHeader } = await jwtVerify(
        secret,
        ours.publicKey,
        {
          algorithms: ["ES256"],
          issuer: TEAM,
          audience: APPLE,
          subject: form.get("client_id")!,
          requiredClaims: ["iat", "exp"],
        }
      )
      return (
        protectedHeader.kid === KEY &&
        payload.exp! - Date.now() / 1000 <= SIX_MONTHS
      )
    } catch {
      return false
    }
  }

  async function answer(path: string, form: URLSearchParams) {
    if (says[path]) return says[path]()
    if (path === "/auth/keys") {
      const jwk = await exportJWK(apples.publicKey)
      return Response.json({
        keys: [{ ...jwk, kid: "apple-1", use: "sig", alg: "RS256" }],
      })
    }
    if (!(await isFromUs(form))) return refuse("invalid_client")
    const clientId = form.get("client_id")!
    if (path === "/auth/revoke") {
      if (form.get("token_type_hint") !== "refresh_token")
        return refuse("invalid_request")
      revoked.push({ clientId, token: form.get("token")! })
      return new Response(null)
    }
    const code = form.get("code")!
    const grant = grants.get(code)
    grants.delete(code)
    if (
      form.get("grant_type") !== "authorization_code" ||
      grant?.clientId !== clientId ||
      grant.redirectURI !== form.get("redirect_uri")
    )
      return refuse("invalid_grant")
    return Response.json({
      access_token: `access-${code}`,
      token_type: "Bearer",
      expires_in: 3600,
      refresh_token: `refresh-${code}`,
      id_token: await identityToken(grant.claims),
    })
  }

  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const { origin, pathname } = new URL(input as string)
    if (origin !== APPLE) throw new Error(`Nobody may ask ${origin}`)
    asked.push(pathname)
    if (
      (init?.method ?? "GET") !== (pathname === "/auth/keys" ? "GET" : "POST")
    )
      return new Response(null, { status: 405 })
    const got = await answer(
      pathname,
      new URLSearchParams(init?.body as URLSearchParams)
    )
    if (got.status === 302 && init?.redirect !== "manual")
      throw new Error("Our client secret went somewhere else")
    return got
  })

  const grant = (value: Grant) => {
    const code = `code-${++issued}`
    grants.set(code, value)
    return code
  }

  return {
    says,
    asked,
    revoked,
    secrets,

    /** What the iOS app gets from Apple, and the request it makes of it. */
    async forApp(person: Person, claims: JWTPayload = {}) {
      const nonce = crypto.randomUUID()
      const all = { ...person, aud: IOS, nonce: await sha256(nonce), ...claims }
      return {
        identityToken: await identityToken(all),
        authorizationCode: grant({
          clientId: IOS,
          redirectURI: null,
          claims: all,
        }),
        nonce,
      }
    },

    /** Somebody signs in on Apple's page. Gives the form that it sends to the Worker. */
    onPage(address: string, person: Person, claims: JWTPayload = {}) {
      const { origin, pathname, searchParams } = new URL(address)
      const of = Object.fromEntries(searchParams)
      if (origin + pathname !== `${APPLE}/auth/authorize`)
        throw new Error(`Not Apple's page: ${address}`)
      if (of.scope && of.response_mode !== "form_post")
        throw new Error("Apple wants a form for a scope")
      return {
        state: of.state,
        code: grant({
          clientId: of.client_id,
          redirectURI: of.redirect_uri,
          claims: { ...person, aud: of.client_id, nonce: of.nonce, ...claims },
        }),
        // Only the first time.
        user: JSON.stringify({ email: person.email }),
      }
    },
  }
}

/** The browser leaves for Apple. Gives the address there. */
export async function leave(browser: Client, callbackURL = "/?apple=sign-in") {
  const answer = await browser.post(START, { provider: "apple", callbackURL })
  if (!answer.ok) throw new Error(`Starting failed: ${answer.status}`)
  return (await answer.json<{ url: string }>()).url
}

/** Apple's page sends its form: from its own origin, and without the cookies, which are `SameSite=Lax`. */
export const sendForm = (browser: Client, form: Record<string, string>) =>
  browser.send("POST", RETURN, new URLSearchParams(form).toString(), {
    origin: APPLE,
    cookie: null,
    "content-type": "application/x-www-form-urlencoded",
  })

/** The browser comes back with Apple's form. Gives where in the app it ends. */
export async function comeBack(browser: Client, form: Record<string, string>) {
  const posted = await sendForm(browser, form)
  const answer = await browser.get(posted.headers.get("location")!)
  return answer.headers.get("location")
}

/** All of it. */
export const viaApple = async (
  apple: FakeApple,
  browser: Client,
  person: Person
) => comeBack(browser, apple.onPage(await leave(browser), person))
