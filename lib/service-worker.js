import { pageAssets } from "./page-assets"

// Opens the app without a network. The network always goes first, so an update is never held back by the cache.

const CACHE = "unblocked"
const PAGE = "/"
const API = /^\/api(\/|$)/

/** Keeps this version of the page. Its files go in first, so a stored page is never missing one. */
async function storePage(response) {
  const html = await response.clone().text()
  const cache = await caches.open(CACHE)
  const assets = pageAssets(html)
  const stored = (await cache.keys()).map(({ url }) =>
    url.slice(self.location.origin.length)
  )
  await cache.addAll(assets.filter((asset) => !stored.includes(asset)))
  await cache.put(PAGE, response)
  await Promise.all(
    stored
      .filter((path) => path !== PAGE && !assets.includes(path))
      .map((path) => cache.delete(path))
  )
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    fetch(PAGE, { cache: "no-store" }).then((response) => {
      if (!response.ok) throw new Error(`${response.status} for ${PAGE}`)
      return storePage(response)
    })
  )
  self.skipWaiting()
})

self.addEventListener("fetch", (event) => {
  const { request } = event
  const { pathname } = new URL(request.url)
  // Left to the browser: an answer about someone's goals must never come from here.
  if (API.test(pathname)) return

  const fromNetwork = fetch(request)
  event.respondWith(
    fromNetwork.catch(
      async () =>
        (await caches.match(request, { ignoreSearch: true })) ??
        Response.error()
    )
  )

  if (request.mode !== "navigate" || pathname !== PAGE) return
  event.waitUntil(
    fromNetwork.then(
      (response) => (response.ok ? storePage(response.clone()) : undefined),
      () => {}
    )
  )
})
