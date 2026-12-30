import { applyD1Migrations } from "cloudflare:test"
import { env } from "cloudflare:workers"
import { getMigrations } from "better-auth/db/migration"
import { expect, test } from "vitest"

import { createAccounts } from "./accounts"
import { newAddress, server, signIn } from "./test/server"
import { terminal } from "./test/terminal"

test("the migrations make every table and column that Better Auth needs with our options", async () => {
  const { auth } = createAccounts(env)!
  const { toBeCreated, toBeAdded } = await getMigrations(auth.options)
  expect({ toBeCreated, toBeAdded }).toEqual({ toBeCreated: [], toBeAdded: [] })
})

test("the database refuses a goal without its deletion mark, and one version for two goals", async () => {
  const user = env.DB.prepare(
    `INSERT INTO "user" (id, name, email, emailVerified, createdAt, updatedAt) VALUES ('u', '', 'u', 1, '', '')`
  )
  const put = (
    id: string,
    version: number,
    deletedAt: number | null,
    json: string | null
  ) =>
    env.DB.prepare(
      "INSERT INTO goal (userId, id, version, bytes, deletedAt, json) VALUES ('u', ?1, ?2, 0, ?3, ?4)"
    )
      .bind(id, version, deletedAt, json)
      .run()
  await user.run()
  await put("a", 1, null, "{}")
  await put("b", 2, 1, null)
  await expect(put("c", 3, null, null)).rejects.toThrow("CHECK")
  await expect(put("c", 3, 1, "{}")).rejects.toThrow("CHECK")
  await expect(put("c", 2, null, "{}")).rejects.toThrow("UNIQUE")
})

test("a Worker that started before the migrations were applied works as soon as they are", async () => {
  terminal()
  const { results } = await env.DB.prepare(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' ORDER BY rowid DESC"
  ).all<{ name: string }>()
  await env.DB.batch(
    results.map(({ name }) => env.DB.prepare(`DROP TABLE "${name}"`))
  )
  const on = server()
  expect((await on.browser().askForCode(newAddress())).status).toBe(500)
  await applyD1Migrations(env.DB, env.TEST_MIGRATIONS)
  expect(await (await signIn(on)).user()).not.toBeNull()
})
