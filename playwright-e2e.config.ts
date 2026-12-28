import { defineConfig, devices } from "@playwright/test"

// Tests of the production build in a real browser, with nothing mocked. Run them with `pnpm test:e2e`, which builds
// first. The screenshot tests have a config of their own, playwright-storybook.config.ts.

const ORIGIN = "http://localhost:3107"

export default defineConfig({
  testDir: "./e2e",
  outputDir: "test-results/e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  reporter: process.env.CI
    ? [["github"], ["html", { open: "never" }]]
    : [["list"]],
  use: { baseURL: ORIGIN, trace: "on-first-retry" },
  webServer: {
    command: "pnpm start --port 3107",
    url: ORIGIN,
    // Never a server that was already there: it could run another build.
    reuseExistingServer: false,
  },
  projects: [{ name: "chromium", use: devices["Desktop Chrome"] }],
})
