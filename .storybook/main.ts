import { defineMain } from "@storybook/nextjs-vite/node"
import tailwindcss from "@tailwindcss/vite"

export default defineMain({
  framework: "@storybook/nextjs-vite",
  stories: ["../components/**/*.stories.tsx"],
  addons: [
    "@storybook/addon-docs",
    "@storybook/addon-a11y",
    "@storybook/addon-vitest",
  ],
  core: { disableTelemetry: true },
  viteFinal: (config) => ({
    ...config,
    // The app gets Tailwind from a Turbopack loader in next.config.ts, which Vite does not run.
    plugins: [...(config.plugins ?? []), tailwindcss()],
  }),
})
