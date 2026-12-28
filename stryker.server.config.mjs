// Mutation testing of the Worker, in the Workers runtime: `pnpm test:mutation:server`.

import unit from "./stryker.config.mjs"

/** @type {import("@stryker-mutator/api/core").PartialStrykerOptions} */
const config = {
  ...unit,
  vitest: { configFile: "vitest.server.config.mts" },
  mutate: [
    "worker/**/*.ts",
    "!worker/**/*.test.ts",
    "!worker/test/**",
    "!worker/bindings.d.ts",
  ],
  // A test that waits for a code that never comes takes a while. With the usual limit, mutants on a busy machine count as
  // found because they were slow.
  timeoutMS: 60_000,
  ignorePatterns: unit.ignorePatterns.filter((path) => path !== "worker"),
}

export default config
