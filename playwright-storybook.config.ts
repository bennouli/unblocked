import { defineConfig, devices } from "@playwright/test"

// Screenshot tests of the built Storybook. Run them with `pnpm test:visual`, which uses the Playwright Linux image that
// CI uses too: text renders differently on every other system, so baselines written elsewhere do not match.

const ORIGIN = "http://127.0.0.1:6007"

/**
 * One project per target viewport. Its name ends up in the baseline's file name. The app follows the system's
 * dark or light setting, so each project names one.
 */
const viewport = (
  name: string,
  width: number,
  height: number,
  colorScheme: "dark" | "light" = "light"
) => ({
  name,
  use: {
    ...devices["Desktop Chrome"],
    viewport: { width, height },
    deviceScaleFactor: 1,
    colorScheme,
  },
})

export default defineConfig({
  testDir: "./visual",
  // Flat: one folder, every baseline named after its story and its project.
  snapshotPathTemplate: "{testDir}/__screenshots__/{arg}-{projectName}{ext}",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  reporter: process.env.CI
    ? [["blob"]]
    : [["list"], ["html", { open: "never" }]],
  expect: {
    // A pixel that moved is a finding. The threshold only lets a colour be off by 1 of 255, which nobody can see: soft
    // edges in the dark theme are rounded that much differently on the ARM of a Mac and on CI. Off by 2 fails.
    toHaveScreenshot: {
      maxDiffPixels: 0,
      threshold: 0.005,
      animations: "disabled",
    },
  },
  use: {
    baseURL: ORIGIN,
    trace: "on-first-retry",
    // The app shows times in the browser's language and time zone.
    locale: "en-GB",
    timezoneId: "UTC",
  },
  webServer: {
    command: "node visual/serve.mjs",
    url: `${ORIGIN}/index.json`,
    reuseExistingServer: !process.env.CI,
  },
  projects: [
    viewport("phone-320", 320, 568),
    viewport("tablet-744", 744, 1133),
    viewport("tablet-1024", 1024, 768),
    viewport("desktop-1440", 1440, 900),
    // The dark theme at one width: it changes colors, not layout.
    viewport("tablet-1024-dark", 1024, 768, "dark"),
  ],
})
