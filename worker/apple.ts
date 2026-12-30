import {
  createLocalJWKSet,
  decodeJwt,
  errors,
  importPKCS8,
  jwtVerify,
  SignJWT,
  type JSONWebKeySet,
} from "jose"
import * as z from "zod"

// Talks to Apple: docs/backend.md, "Apple". Knows nothing of accounts here; worker/apple-sign-in.ts does.
//
// Also loaded in Node, by scripts/auth-schema.ts: nothing here may need the Workers runtime or its types.

const APPLE = "https://appleid.apple.com"

/** For one answer of Apple, in ms. Revoking takes up to three, which have to fit into the 30 seconds after an answer. */
const PATIENCE = 8000

/** Before revoking is tried again, in ms. */
const PAUSES = [500, 3000]

/** How long a client secret is valid, in seconds. Apple allows six months, but making one costs next to nothing. */
const SECRET_LIFETIME = 60 * 60
/** It is replaced this long before it runs out. */
const SECRET_MARGIN = 5 * 60

export interface AppleConfig {
  teamId: string
  keyId: string
  /** The key from Apple's .p8 file. */
  privateKey: string
  /** What Apple knows the web app as. */
  servicesId: string
  /** What Apple knows the iOS app as: its bundle id. */
  appId: string
}

const configSchema = z
  .object({
    APPLE_TEAM_ID: z.string().regex(/^[A-Z0-9]{10}$/),
    APPLE_KEY_ID: z.string().regex(/^[A-Z0-9]{10}$/),
    APPLE_PRIVATE_KEY: z.string().includes("-----BEGIN PRIVATE KEY-----"),
    APPLE_SERVICES_ID: z.string().min(1),
    APPLE_APP_ID: z.string().min(1),
  })
  // An easy mistake, and tokens for one would pass for the other.
  .refine((x) => x.APPLE_SERVICES_ID !== x.APPLE_APP_ID)

/** null: something is missing or can't be right, so there is no signing in with Apple. */
export function appleConfigOf(env: Record<string, unknown>) {
  const read = configSchema.safeParse(env)
  if (!read.success) return null
  const { data } = read
  return {
    teamId: data.APPLE_TEAM_ID,
    keyId: data.APPLE_KEY_ID,
    privateKey: data.APPLE_PRIVATE_KEY,
    servicesId: data.APPLE_SERVICES_ID,
    appId: data.APPLE_APP_ID,
  } satisfies AppleConfig
}

/** Who Apple says somebody is. */
export interface AppleUser {
  /** The same for the web and the iOS app. */
  sub: string
  /** Only if Apple has verified it. Any other is as good as none: it could be somebody else's. */
  email?: string
}

/** Apple didn't do its part. The log has said why; this has no words that came from outside. */
class AppleError extends Error {
  name = "AppleError"
}

/** An answer can repeat what was sent. Only a short code like `invalid_client` gets into the log. */
const codeIn = (answer: unknown) => {
  const { error } = (answer ?? {}) as { error?: unknown }
  return typeof error === "string" && /^[a-z_]{1,40}$/.test(error)
    ? ` ${error}`
    : ""
}

function failed(path: string, what: string): never {
  const words = `Apple: ${path} ${what}`
  console.error(words)
  throw new AppleError(words)
}

export type Apple = ReturnType<typeof createApple>

export function createApple({
  teamId,
  keyId,
  privateKey,
  ...ids
}: AppleConfig) {
  const secrets = new Map<string, { secret: string; until: number }>()

  /** Proves to Apple that a request is from the owner of the key. A secret is for one of the two client ids. */
  async function clientSecret(clientId: string) {
    const now = Math.floor(Date.now() / 1000)
    const kept = secrets.get(clientId)
    if (kept && now < kept.until) return kept.secret
    const secret = await new SignJWT()
      .setProtectedHeader({ alg: "ES256", kid: keyId })
      .setIssuer(teamId)
      .setSubject(clientId)
      .setAudience(APPLE)
      .setIssuedAt(now)
      .setExpirationTime(now + SECRET_LIFETIME)
      .sign(await importPKCS8(privateKey, "ES256"))
    secrets.set(clientId, {
      secret,
      until: now + SECRET_LIFETIME - SECRET_MARGIN,
    })
    return secret
  }

  /** Asks, and gives the status and the JSON of the answer. A redirect isn't followed: the request has secrets in it. */
  async function ask(path: string, init: RequestInit = {}) {
    try {
      const answer = await fetch(APPLE + path, {
        ...init,
        redirect: "manual",
        signal: AbortSignal.timeout(PATIENCE),
      })
      const body: unknown = await answer.json().catch(() => null)
      return { status: answer.status, body }
    } catch {
      return failed(path, "didn't answer")
    }
  }

  const post = async (
    path: string,
    clientId: string,
    fields: Record<string, string>
  ) =>
    ask(path, {
      method: "POST",
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: await clientSecret(clientId),
        ...fields,
      }),
    })

  return {
    ...ids,

    /** Reads an identity token that is signed by Apple, for this client id and with this nonce, or null. */
    async verify(
      token: string,
      clientId: string,
      nonce: string
    ): Promise<AppleUser | null> {
      const path = "/auth/keys"
      const { status, body } = await ask(path)
      if (status !== 200) failed(path, `answered ${status}`)
      const keys = createLocalJWKSet(body as JSONWebKeySet)
      try {
        const { payload } = await jwtVerify(token, keys, {
          algorithms: ["RS256"],
          issuer: APPLE,
          audience: clientId,
          requiredClaims: ["sub", "exp"],
          maxTokenAge: "1h",
          clockTolerance: 30,
        })
        const { sub, email, email_verified: isVerified } = payload
        if (!sub || payload.nonce !== nonce) return null
        return typeof email === "string" &&
          email &&
          (isVerified === true || isVerified === "true")
          ? { sub, email }
          : { sub }
      } catch (error) {
        if (error instanceof errors.JOSEError) return null
        throw error
      }
    },

    /** Trades a code, which works once, for the tokens behind it. null: Apple doesn't take the code. */
    async exchange(clientId: string, code: string, redirectURI?: string) {
      const path = "/auth/token"
      const { status, body } = await post(path, clientId, {
        grant_type: "authorization_code",
        code,
        ...(redirectURI && { redirect_uri: redirectURI }),
      })
      if (status === 400 && codeIn(body) === " invalid_grant") return null
      if (status !== 200) failed(path, `answered ${status}${codeIn(body)}`)
      const read = z
        .object({ id_token: z.string(), refresh_token: z.string() })
        .safeParse(body)
      if (!read.success) return failed(path, "left out a token")
      return {
        identityToken: read.data.id_token,
        refreshToken: read.data.refresh_token,
      }
    },

    /** Ends what the user allowed this client id. Tries again if Apple doesn't answer. Says in the log if it never worked. */
    async revoke(clientId: string, refreshToken: string) {
      const path = "/auth/revoke"
      for (let run = 0; ; run++) {
        const status = await post(path, clientId, {
          token: refreshToken,
          token_type_hint: "refresh_token",
        }).then(
          (answer) => {
            if (answer.status === 200) return 200
            console.error(
              `Apple: ${path} answered ${answer.status}${codeIn(answer.body)}`
            )
            return answer.status
          },
          () => 0
        )
        const isWorthAnother = status === 0 || status === 429 || status >= 500
        if (!isWorthAnother || run === PAUSES.length) return
        await new Promise((resolve) => setTimeout(resolve, PAUSES[run]))
      }
    },
  }
}

/** Whose token this is. Only for one that Apple itself has just sent. */
export const subjectOf = (token: string) => decodeJwt(token).sub
