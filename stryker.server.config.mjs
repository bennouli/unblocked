// Mutation testing of the Worker, in the Workers runtime: `pnpm test:mutation:server`.

import unit from "./stryker.config.mjs"

/** @type {import("@stryker-mutator/api/core").PartialStrykerOptions} */
const config = {
  ...unit,
  vitest: { configFile: "vitest.server.config.mts" },
  mutate: ["worker/**/*.ts", "!worker/**/*.test.ts", "!worker/bindings.d.ts"],
  ignorePatterns: unit.ignorePatterns.filter((path) => path !== "worker"),
}

export default config
