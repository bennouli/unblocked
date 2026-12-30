// The pictures an iPhone or iPad shows while the installed app opens. iOS makes none from the manifest: it wants one of
// exactly the size of the screen. It picks and stores it when the app is added to the home screen, by the theme of that
// moment, and keeps it when the theme changes. scripts/draw-icons.mjs draws them.

/** Width and height in points, held upright, and pixels per point. For every device that runs iOS 26 or later. */
const IPHONES = [
  [375, 667, 2], // SE (2nd and 3rd generation)
  [414, 896, 2], // 11
  [375, 812, 3], // 11 Pro, 12 mini, 13 mini
  [414, 896, 3], // 11 Pro Max
  [390, 844, 3], // 12, 12 Pro, 13, 13 Pro, 14, 16e, 17e
  [428, 926, 3], // 12 Pro Max, 13 Pro Max, 14 Plus
  [393, 852, 3], // 14 Pro, 15, 15 Pro, 16
  [430, 932, 3], // 14 Pro Max, 15 Plus, 15 Pro Max, 16 Plus
  [402, 874, 3], // 16 Pro, 17, 17 Pro, 18 Pro
  [440, 956, 3], // 16 Pro Max, 17 Pro Max, 18 Pro Max
  [420, 912, 3], // Air
  [466, 678, 3], // Duo, closed
  [669, 951, 3], // Duo, open
] as const

const IPADS = [
  [744, 1133, 2], // mini (6th generation, A17 Pro)
  [756, 1158, 2], // mini (A20 Pro)
  [810, 1080, 2], // 8th and 9th generation
  [820, 1180, 2], // 10th generation, A16, Air 11-inch
  [834, 1112, 2], // Air (3rd generation)
  [834, 1194, 2], // Pro 11-inch until the 4th generation
  [834, 1210, 2], // Pro 11-inch since M4
  [768, 1024, 2], // mini (5th generation)
  [1024, 1366, 2], // Pro 12.9-inch, Air 13-inch
  [1032, 1376, 2], // Pro 13-inch
] as const

const picture = (
  [width, height, ratio]: readonly [number, number, number],
  orientation: "portrait" | "landscape",
  theme: "light" | "dark"
) => {
  const upright = orientation === "portrait"
  const pixels = {
    width: (upright ? width : height) * ratio,
    height: (upright ? height : width) * ratio,
  }
  return {
    ...pixels,
    ratio,
    theme,
    url: `/startup/${theme}-${pixels.width}x${pixels.height}.png`,
    // iOS gives the size of the upright screen in both orientations.
    media: `(device-width: ${width}px) and (device-height: ${height}px) and (-webkit-device-pixel-ratio: ${ratio}) and (orientation: ${orientation}) and (prefers-color-scheme: ${theme})`,
  }
}

/** An iPhone's are upright only; an iPad is used both ways. */
export const STARTUP_IMAGES = (["light", "dark"] as const).flatMap((theme) => [
  ...[...IPHONES, ...IPADS].map((screen) => picture(screen, "portrait", theme)),
  ...IPADS.map((screen) => picture(screen, "landscape", theme)),
])
