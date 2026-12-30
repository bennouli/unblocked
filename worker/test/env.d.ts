declare namespace Cloudflare {
  interface Env {
    /** The files of migrations/, from vitest.server.config.mts. Only the tests have this. */
    TEST_MIGRATIONS: import("cloudflare:test").D1Migration[]
  }
}
