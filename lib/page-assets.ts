/** The scripts, styles and fonts that a page's HTML asks for, each once. */
export const pageAssets = (html: string) => [
  ...new Set(html.match(/\/_next\/static\/[^"'\\\s<>]+/g)),
]
