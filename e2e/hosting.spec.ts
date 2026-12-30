import { expect, test } from "@playwright/test"

// What only the local Worker with the exported files can show: wrangler.jsonc and public/_headers.

test("a file is kept only if its name changes with its contents", async ({
  request,
}) => {
  const cacheControl = async (path: string) =>
    (await request.get(path)).headers()["cache-control"]

  const html = await (await request.get("/")).text()
  const [script] = html.match(/\/_next\/static\/chunks\/[^"]+\.js/)!
  const [font] = html.match(/\/_next\/static\/media\/[^"]+\.woff2/)!
  expect(await cacheControl(script)).toMatch(/max-age=31536000.*immutable/)
  expect(await cacheControl(font)).toMatch(/max-age=31536000.*immutable/)

  for (const path of ["/", "/_next/static/service-worker/sw.js"])
    expect(await cacheControl(path)).toMatch(/max-age=0.*must-revalidate/)
  // Missing while a new version is being deployed: it may be there a moment later.
  expect(await cacheControl("/_next/static/chunks/missing.js")).toBe("no-store")
})

test("every startup image is there, in the pixels of its screen", async ({
  page,
  request,
}) => {
  await page.goto("/")
  const links = await page
    .locator('link[rel="apple-touch-startup-image"]')
    .evaluateAll((all) =>
      (all as HTMLLinkElement[]).map(({ href, media }) => ({ href, media }))
    )
  expect(links).not.toEqual([])
  // Without this, iOS ignores them all.
  await expect(
    page.locator('meta[name="apple-mobile-web-app-capable"]')
  ).toHaveAttribute("content", "yes")

  for (const { href, media } of links) {
    const png = await (await request.get(href)).body()
    const [width, height, ratio] = media.match(/\d+/g)!.map(Number)
    const pixels = [width * ratio, height * ratio]
    // iOS wants exactly this size, and says nothing when it leaves a picture out.
    expect([png.readUInt32BE(16), png.readUInt32BE(20)], href).toEqual(
      media.includes("landscape") ? pixels.reverse() : pixels
    )
  }
})

test("a page can't be put in a frame, nor read as another type", async ({
  request,
}) => {
  expect((await request.get("/")).headers()).toMatchObject({
    "content-security-policy": "frame-ancestors 'none'",
    "x-content-type-options": "nosniff",
    "referrer-policy": "strict-origin-when-cross-origin",
  })
})

test("an unknown page is the 404 page, an unknown API path is not", async ({
  page,
}) => {
  const unknown = await page.goto("/nope")
  expect(unknown?.status()).toBe(404)
  await expect(page.getByText("This page could not be found.")).toBeVisible()

  // A browser that goes to an address of the API, as after signing in with Apple, gets the API too.
  const api = await page.goto("/api/nope")
  expect(api?.status()).toBe(404)
  expect(await api?.json()).toEqual({ error: "not-found" })
})
