import { expect, test } from "vitest"

import { pageAssets } from "./page-assets"

test("lists every script, style and font once", () => {
  const html = `
    <link rel="preload" href="/_next/static/media/font.woff2" as="font"/>
    <link rel="stylesheet" href='/_next/static/chunks/app.css?dpl=1'/>
    <script src="/_next/static/chunks/a.js" async=""></script>
    <script>push([1,"I[\\"/_next/static/chunks/a.js\\",\\"/_next/static/chunks/b.js\\"]"])</script>`
  expect(pageAssets(html)).toEqual([
    "/_next/static/media/font.woff2",
    "/_next/static/chunks/app.css?dpl=1",
    "/_next/static/chunks/a.js",
    "/_next/static/chunks/b.js",
  ])
})

test("leaves out other addresses, and a page without assets has none", () => {
  expect(pageAssets(`<link rel="icon" href="/icon.svg"/>`)).toEqual([])
})
