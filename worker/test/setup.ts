import { applyD1Migrations } from "cloudflare:test"
import { env } from "cloudflare:workers"
import { beforeEach } from "vitest"

// Every test file has a database of its own.
await applyD1Migrations(env.DB, env.TEST_MIGRATIONS)

// There is a limit on codes for everybody together, which the tests of one file would use up between them.
beforeEach(async () => {
  await env.DB.prepare("DELETE FROM codeRequest").run()
})
