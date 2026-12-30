// Mutation testing of the modules with unit tests: `pnpm test:mutation`, or one file with
// `pnpm test:mutation --mutate lib/graph.ts`. Stryker changes a copy of the repo, never the source itself.
// It doesn't support Vitest's browser mode, so it can't run the integration tests (AGENTS.md, "Testing").

/** @type {import("@stryker-mutator/api/core").PartialStrykerOptions} */
const config = {
  testRunner: "vitest",
  // Named, because pnpm keeps Stryker from finding its own plugins.
  plugins: ["@stryker-mutator/vitest-runner"],
  vitest: { configFile: "vitest.unit.config.mts" },
  mutate: [
    "lib/address-bar.ts",
    "lib/answers.ts",
    "lib/device.ts",
    "lib/goal-entry.ts",
    "lib/goal-storage.ts",
    "lib/graph.ts",
    "lib/map-layout.ts",
    "lib/page-assets.ts",
    "lib/server.ts",
    "lib/startup-images.ts",
    "lib/status.ts",
    "lib/sync-run.ts",
    "lib/sync-schedule.ts",
    "lib/view.ts",
    "shared/apple.ts",
    "shared/goal.ts",
    "shared/limits.ts",
    "shared/merge.ts",
    "shared/openapi.ts",
    "shared/protocol.ts",
  ],
  // Not needed to run the unit tests, so not copied.
  ignorePatterns: [
    ".*",
    "app",
    "components",
    "e2e",
    "public",
    "visual",
    "worker",
    "out",
    "storybook-static",
    "test-results",
    "playwright-report",
    "blob-report",
  ],
  reporters: ["clear-text", "progress", "html", "json"],
}

export default config
