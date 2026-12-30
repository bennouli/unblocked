// What `pnpm types:worker` leaves out: wrangler.jsonc can only name secrets that a deployment needs.
declare namespace Cloudflare {
  interface Env {
    /** The .p8 file of the key for signing in with Apple. */
    APPLE_PRIVATE_KEY?: string
  }
}
