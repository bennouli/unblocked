import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin"
import { defineConfig } from "vitest/config"

// Runs inside the Workers runtime, with the bindings of wrangler.jsonc.
export default defineConfig(async () => ({
  plugins: [
    cloudflareTest({
      wrangler: { configPath: "./wrangler.jsonc" },
      miniflare: {
        bindings: {
          // As on Cloudflare, whatever .dev.vars says. The addresses are reserved for examples.
          APP_ORIGIN: "https://app.example",
          MAIL_FROM: "login@app.example",
          LOCAL_SIGN_IN: "",
          BETTER_AUTH_SECRET: "a-secret-for-the-tests-only-0123456789",
          TEST_MIGRATIONS: await readD1Migrations("./migrations"),
        },
      },
    }),
  ],
  test: {
    name: "server",
    include: ["worker/**/*.test.ts"],
    setupFiles: ["./worker/test/setup.ts"],
    restoreMocks: true,
    // Some tests fill an account through real requests.
    testTimeout: 20_000,
  },
}))
