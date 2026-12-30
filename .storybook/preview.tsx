import addonA11y from "@storybook/addon-a11y"
import addonDocs from "@storybook/addon-docs"
import { definePreview } from "@storybook/nextjs-vite"
import { sb } from "storybook/test"
import { themes } from "storybook/theming"

import "@fontsource/atkinson-hyperlegible/latin-400.css"
import "@fontsource/atkinson-hyperlegible/latin-700.css"
import "../app/globals.css"
import "./preview.css"
import { resetGoals } from "../components/blocker-map/story-goals"

// No story reads or writes localStorage, and none asks a server. story-goals.ts and story-server.ts stand in for them.
sb.mock("../lib/goal-storage.ts")
// None leaves its page either.
sb.mock("../lib/address-bar.ts")

export default definePreview({
  addons: [addonDocs(), addonA11y()],
  tags: ["autodocs"],
  parameters: {
    layout: "centered",
    // Dark or light with the system setting, like the app; manager.ts sets the same for Storybook's own UI.
    docs: { theme: themes.normal },
  },
  beforeEach: resetGoals,
  decorators: [
    (Story) => (
      <div className="story">
        <Story />
      </div>
    ),
  ],
})
