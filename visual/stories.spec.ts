import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"

import { expect, test, type Page } from "@playwright/test"

import { NOW } from "../components/blocker-map/fixtures"

// One test per story in the built Storybook, in the state it ends in: rendered, and with its play function done.
// Nobody keeps a list; a new story is a new test. The title is the story's id, so `-g ui-button` runs one component's.

type IndexEntry = { id: string; type: "story" | "docs" }

// Read from disk while Playwright collects the tests: a request would come too late to define any.
const indexFile = join(__dirname, "../storybook-static/index.json")
if (!existsSync(indexFile))
  throw new Error(
    "storybook-static/index.json is missing. Run `pnpm build-storybook` first."
  )
const index: { entries: Record<string, IndexEntry> } = JSON.parse(
  readFileSync(indexFile, "utf8")
)

type Outcome = { finished?: string; errors: string[] }

for (const { id, type } of Object.values(index.entries)) {
  if (type !== "story") continue
  test(id, async ({ page }) => {
    const errors: string[] = []
    page.on("pageerror", (error) => errors.push(error.message))
    page.on("requestfailed", (request) =>
      errors.push(`${request.failure()?.errorText} ${request.url()}`)
    )
    page.on("response", (response) => {
      if (response.status() >= 400)
        errors.push(`${response.status()} ${response.url()}`)
    })
    // Dates on screen must not move between runs. Timers still run.
    await page.clock.setFixedTime(NOW)
    await page.addInitScript(recordOutcome)
    await page.goto(`/iframe.html?id=${encodeURIComponent(id)}&viewMode=story`)

    const outcome = await page.waitForFunction((id) => {
      const { outcome } = window as unknown as { outcome: Outcome }
      return outcome.finished === id || outcome.errors.length > 0
        ? outcome
        : undefined
    }, id)
    errors.push(...(await outcome.jsonValue())!.errors)
    expect(
      errors,
      "errors of the story, its play function and the page"
    ).toEqual([])
    await expectAppFont(page)
    expect(await page.evaluate(findCutOff), "content that is cut off").toEqual(
      []
    )
    await expect(page).toHaveScreenshot(`${id}.png`, { fullPage: true })
  })
}

/**
 * Runs in the page before Storybook. A static Storybook only reports an error of a play function on its channel: the
 * story stays on screen and counts as finished.
 */
function recordOutcome() {
  const outcome: Outcome = { errors: [] }
  let channel: {
    on: (event: string, listener: (data: unknown) => void) => void
  }
  Object.assign(window, { outcome })
  Object.defineProperty(window, "__STORYBOOK_ADDONS_CHANNEL__", {
    configurable: true,
    get: () => channel,
    set: (created) => {
      channel = created
      for (const event of [
        "storyMissing",
        "storyErrored",
        "storyThrewException",
        "playFunctionThrewException",
        "unhandledErrorsWhilePlaying",
      ])
        channel.on(event, (data) =>
          outcome.errors.push(`${event}: ${JSON.stringify(data)}`)
        )
      channel.on("storyFinished", (data) => {
        outcome.finished = (data as { storyId: string }).storyId
      })
    },
  })
}

async function expectAppFont(page: Page) {
  const fonts = await page.evaluate(async () => {
    const faces = [...document.fonts].filter((face) =>
      face.family.includes("Atkinson Hyperlegible")
    )
    await Promise.all(faces.map((face) => face.load()))
    return faces.map((face) => `${face.weight} ${face.status}`).sort()
  })
  expect(fonts, "the app's font").toEqual(["400 loaded", "700 loaded"])
}

/**
 * Runs in the page. A baseline can't tell that content was cut off when it was written, so this looks for text and
 * controls that run off the side of the screen, and for date fields too narrow for their value.
 */
function findCutOff() {
  const root = document.getElementById("storybook-root")!
  const cutOff: string[] = []

  // The map may be wider than the screen: it scrolls. The page itself doesn't.
  const scrolls = (el: Element | null): boolean =>
    !!el &&
    el !== document.body &&
    (["auto", "scroll"].includes(getComputedStyle(el).overflowX) ||
      scrolls(el.parentElement))
  const check = (el: Element, rects: Iterable<DOMRect>, name: string) => {
    if (scrolls(el)) return
    for (const { left, right } of rects)
      if (left < -0.5 || right > document.documentElement.clientWidth + 0.5)
        cutOff.push(`${name}: from ${left} to ${right}`)
  }

  const texts = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  while (texts.nextNode()) {
    const text = texts.currentNode
    const range = document.createRange()
    range.selectNodeContents(text)
    check(text.parentElement!, range.getClientRects(), `“${text.textContent}”`)
  }
  for (const el of root.querySelectorAll("button, input, select"))
    check(
      el,
      el.getClientRects(),
      `<${el.localName}> “${el.getAttribute("aria-label") ?? el.textContent}”`
    )

  // The value of a date field is not in the document. Compare the field with a copy that is as wide as it wants to be.
  for (const input of root.querySelectorAll<HTMLInputElement>(
    'input[type="datetime-local"]'
  )) {
    const copy = input.cloneNode() as HTMLInputElement
    copy.value = input.value
    copy.style.cssText = "position: absolute; width: max-content"
    input.after(copy)
    const [has, needs] = [input.offsetWidth, copy.offsetWidth]
    copy.remove()
    if (has < needs) cutOff.push(`date field: ${has} px wide, needs ${needs}`)
  }
  return cutOff
}
