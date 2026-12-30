import { defineConfig } from "vitest/config"

// A file of its own, because Stryker (stryker.config.mjs) can run this project but not the one in a browser.
export default defineConfig({
  resolve: { alias: { "@": import.meta.dirname } },
  test: {
    name: "unit",
    include: ["{lib,shared}/**/*.test.ts"],
    environment: "node",
  },
})
