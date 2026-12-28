import { env } from "cloudflare:workers"
import { expect, test, vi } from "vitest"

import { createApp } from "./app"

// A server for each test, not the one of index.ts: Stryker finds the tests of a mutant by what runs during them.
const ask = (path: string, init?: RequestInit, bindings = env) =>
  createApp().request(path, init, bindings)

test("says that it is up", async () => {
  const answer = await ask("/api/health")
  expect(answer.status).toBe(200)
  expect(await answer.json()).toEqual({ ok: true })
  expect(answer.headers.get("cache-control")).toBe("no-store")
})

test.each([
  ["GET", "/api"],
  ["GET", "/api/nope"],
  ["POST", "/api/health"],
])("answers %s %s, which it does not have, with JSON", async (method, path) => {
  const answer = await ask(path, { method })
  expect(answer.status).toBe(404)
  expect(await answer.json()).toEqual({ error: "not-found" })
  expect(answer.headers.get("cache-control")).toBe("no-store")
})

test("keeps what went wrong inside to the log", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {})
  const failure = new Error("secret detail")
  const fetch = () => Promise.reject(failure)
  const answer = await ask("/any", {}, { ASSETS: { ...env.ASSETS, fetch } })
  expect(answer.status).toBe(500)
  expect(await answer.json()).toEqual({ error: "server-error" })
  expect(answer.headers.get("cache-control")).toBe("no-store")
  expect(log).toHaveBeenCalledWith("GET /any failed:", failure)
})
