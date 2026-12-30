// Draws every icon and startup image from the logo in app/icon.svg. Run it after a change to that file or to
// lib/startup-images.ts:
//
//   node scripts/draw-icons.mjs
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { crc32, deflateSync } from "node:zlib"

import { chromium } from "@playwright/test"

import { STARTUP_IMAGES } from "../lib/startup-images.ts"

const YELLOW = [0xff, 0xe1, 0x4d]
const INDIGO = [0x46, 0x23, 0x8f]
const LOGO = { width: 484, height: 700 }
/** Of the logo on a startup image, in points. */
const STARTUP_LOGO_HEIGHT = 160

const root = new URL("../", import.meta.url)
const write = (path, data) => writeFileSync(new URL(path, root), data)
const tabIcon = readFileSync(new URL("app/icon.svg", root), "utf8")
const logo = tabIcon.match(/ d="([^"]+)"/)[1]

const browser = await chromium.launch()

/** A PNG of an SVG, with nothing behind it. */
async function draw(svg, width, height = width) {
  const page = await browser.newPage({ viewport: { width, height } })
  await page.setContent(
    `<style>body{margin:0}svg{display:block;width:100vw;height:100vh}</style>${svg}`
  )
  const png = await page.screenshot({ omitBackground: true })
  await page.close()
  return png
}

/** The logo in the middle of a square, small enough for the circle that is always shown of a maskable icon. */
const appIcon = (radius) => {
  const scale = 310 / LOGO.height
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" rx="${radius}" fill="rgb(${YELLOW})"/><path transform="translate(${256 - (LOGO.width / 2) * scale} 101) scale(${scale})" fill="rgb(${INDIGO})" fill-rule="evenodd" d="${logo}"/></svg>`
}

/** The logo with its edges on whole pixels, for 16 px, where the gaps of the real one blur. */
const smallTabIcon = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><rect width="16" height="16" rx="3" fill="rgb(${YELLOW})"/><path fill="rgb(${INDIGO})" fill-rule="evenodd" d="M4 2h2v4h3V2h3v6H6v1h6v5H4zM6 11v1h2v-1z"/></svg>`

/** An .ico file with a PNG for each size. */
function ico(images) {
  const header = Buffer.alloc(6 + 16 * images.length)
  header.writeUInt16LE(1, 2)
  header.writeUInt16LE(images.length, 4)
  let offset = header.length
  images.forEach(({ size, png }, index) => {
    const entry = 6 + 16 * index
    header.writeUInt8(size, entry)
    header.writeUInt8(size, entry + 1)
    header.writeUInt16LE(1, entry + 4)
    header.writeUInt16LE(32, entry + 6)
    header.writeUInt32LE(png.length, entry + 8)
    header.writeUInt32LE(offset, entry + 12)
    offset += png.length
  })
  return Buffer.concat([header, ...images.map(({ png }) => png)])
}

/** How much of each pixel the logo covers, from 0 to 15, at a height in pixels. */
async function coverage(height) {
  const width = Math.round((height * LOGO.width) / LOGO.height)
  const page = await browser.newPage()
  const levels = await page.evaluate(
    ({ width, height, scale, logo }) => {
      const context = new OffscreenCanvas(width, height).getContext("2d")
      context.scale(scale, scale)
      context.fill(new Path2D(logo), "evenodd")
      const { data } = context.getImageData(0, 0, width, height)
      return Array.from({ length: width * height }, (_, pixel) =>
        Math.round(data[pixel * 4 + 3] / 17)
      )
    },
    { width, height, scale: height / LOGO.height, logo }
  )
  await page.close()
  return { width, height, levels }
}

/**
 * A PNG with the logo in the middle. Written here, because a screenshot has 24 bits per pixel: with a palette of the 16
 * mixtures of the two colors it has 4, and the file is a fraction of the size.
 */
function startupImage(width, height, mark, background, color) {
  const left = Math.round((width - mark.width) / 2)
  const top = Math.round((height - mark.height) / 2)
  // Each row starts with a byte that says it is not filtered.
  const bytesPerRow = 1 + Math.ceil(width / 2)
  const rows = Buffer.alloc(bytesPerRow * height)
  mark.levels.forEach((level, index) => {
    const x = left + (index % mark.width)
    const y = top + Math.floor(index / mark.width)
    rows[y * bytesPerRow + 1 + (x >> 1)] |= x % 2 ? level : level << 4
  })
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header.set([4, 3], 8) // 4 bits per pixel, from a palette
  const palette = Array.from({ length: 16 }, (_, level) =>
    background.map((from, i) =>
      Math.round(from + ((color[i] - from) * level) / 15)
    )
  ).flat()
  return Buffer.concat([
    Buffer.from("\x89PNG\r\n\x1a\n", "latin1"),
    chunk("IHDR", header),
    chunk("PLTE", Buffer.from(palette)),
    chunk("IDAT", deflateSync(rows, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ])
}

function chunk(type, data) {
  const content = Buffer.concat([Buffer.from(type), data])
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length)
  const checksum = Buffer.alloc(4)
  checksum.writeUInt32BE(crc32(content))
  return Buffer.concat([length, content, checksum])
}

write(
  "app/favicon.ico",
  ico([
    { size: 16, png: await draw(smallTabIcon, 16) },
    { size: 32, png: await draw(tabIcon, 32) },
    { size: 48, png: await draw(tabIcon, 48) },
  ])
)
// iOS and Android cut the corners themselves.
write("app/apple-icon.png", await draw(appIcon(0), 180))
write("public/icon-maskable-512.png", await draw(appIcon(0), 512))
write("public/icon-192.png", await draw(appIcon(96), 192))
write("public/icon-512.png", await draw(appIcon(96), 512))

// Emptied first, so that no picture stays of a screen that is no longer listed.
rmSync(new URL("public/startup/", root), { recursive: true, force: true })
mkdirSync(new URL("public/startup/", root))
const marks = {
  2: await coverage(STARTUP_LOGO_HEIGHT * 2),
  3: await coverage(STARTUP_LOGO_HEIGHT * 3),
}
for (const { url, width, height, ratio, theme } of STARTUP_IMAGES) {
  const colors = theme === "light" ? [YELLOW, INDIGO] : [INDIGO, YELLOW]
  write(`public${url}`, startupImage(width, height, marks[ratio], ...colors))
}

await browser.close()
