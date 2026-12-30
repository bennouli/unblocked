import { expect, test } from "vitest"

import { pageAssets } from "./page-assets"
import { STARTUP_IMAGES } from "./startup-images"

/** What iOS does with the media of the links: which pictures are for this screen? */
const urlsFor = (
  width: number,
  height: number,
  ratio: number,
  orientation: string,
  theme: string
) => {
  const screen = [
    `(device-width: ${width}px)`,
    `(device-height: ${height}px)`,
    `(-webkit-device-pixel-ratio: ${ratio})`,
    `(orientation: ${orientation})`,
    `(prefers-color-scheme: ${theme})`,
  ]
  return STARTUP_IMAGES.filter(({ media }) =>
    media.split(" and ").every((condition) => screen.includes(condition))
  ).map(({ url }) => url)
}

test("a screen gets one picture, in its own pixels and theme", () => {
  expect(urlsFor(402, 874, 3, "portrait", "light")).toEqual([
    "/startup/light-1206x2622.png",
  ])
  expect(urlsFor(402, 874, 3, "portrait", "dark")).toEqual([
    "/startup/dark-1206x2622.png",
  ])
  // The same size in points as the iPhone 11 Pro Max, with fewer pixels.
  expect(urlsFor(414, 896, 2, "portrait", "light")).toEqual([
    "/startup/light-828x1792.png",
  ])
})

test("an iPad has one for each way of holding it", () => {
  expect(urlsFor(820, 1180, 2, "portrait", "dark")).toEqual([
    "/startup/dark-1640x2360.png",
  ])
  expect(urlsFor(820, 1180, 2, "landscape", "dark")).toEqual([
    "/startup/dark-2360x1640.png",
  ])
})

test("no two pictures are for the same screen, or in the same file", () => {
  for (const key of ["media", "url"] as const)
    expect(new Set(STARTUP_IMAGES.map((image) => image[key])).size).toBe(
      STARTUP_IMAGES.length
    )
})

test("the service worker does not store them", () => {
  const links = STARTUP_IMAGES.map(({ url }) => `<link href="${url}"/>`)
  expect(pageAssets(links.join(""))).toEqual([])
})
