import { storybookTest } from "@storybook/addon-vitest/vitest-plugin"
import { playwright } from "@vitest/browser-playwright"
import { defineConfig } from "vitest/config"

export default defineConfig({
  test: {
    projects: [
      "./vitest.unit.config.mts",
      "./vitest.server.config.mts",
      {
        plugins: [
          storybookTest({
            configDir: `${import.meta.dirname}/.storybook`,
            storybookScript: "pnpm storybook --no-open",
            // Only stories with a play function. The screenshot tests already render the others.
            tags: { include: ["play-fn"] },
          }),
        ],
        // Vite would find it only when the first story loads, and reload the page in the middle of the tests.
        optimizeDeps: { include: ["zod"] },
        test: {
          name: "integration",
          browser: {
            enabled: true,
            headless: true,
            provider: playwright(),
            instances: [{ browser: "chromium" }],
          },
        },
      },
    ],
  },
})
