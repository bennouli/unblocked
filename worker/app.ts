import { Hono } from "hono"

import { errorAnswer } from "./errors"

/** The server: everything under /api. A path that is a file in out/ never gets here. */
export function createApp() {
  const app = new Hono<{ Bindings: Cloudflare.Env }>()

  // Nothing may keep an answer of the API. The same goes for the 404 page: public/_headers would let a browser keep it
  // for a year in place of a script that is missing while a new version is being deployed.
  app.use(async (c, next) => {
    await next()
    c.header("cache-control", "no-store")
  })

  app.get("/api/health", (c) => c.json({ ok: true }))

  app.all("/api/*", () => errorAnswer("not-found"))
  // Not a file either, so this is the exported 404 page.
  app.all("*", (c) => c.env.ASSETS.fetch(c.req.raw))

  // The log gets the error, the client only that there was one.
  app.onError((error, c) => {
    console.error(`${c.req.method} ${c.req.path} failed:`, error)
    return errorAnswer("server-error")
  })

  return app
}
