// Writes the migration for Better Auth's tables, after a change to worker/auth-options.ts:
//
//   pnpm dlx auth@1.7.32 generate --config scripts/auth-schema.ts --output migrations/<number>_<name>.sql
//
// with the version of the installed better-auth. The command can't reach D1, so this gives it a SQLite database in memory
// with everything that migrations/ creates so far. It then writes only what is missing.
import { readdirSync, readFileSync } from "node:fs"
import { DatabaseSync } from "node:sqlite"

import { betterAuth } from "better-auth"

import { createApple } from "../worker/apple"
import { authOptions } from "../worker/auth-options"

const migrations = new URL("../migrations/", import.meta.url)
const database = new DatabaseSync(":memory:")
for (const file of readdirSync(migrations).sort())
  database.exec(readFileSync(new URL(file, migrations), "utf8"))

export const auth = betterAuth(
  authOptions({
    database,
    // The rest plays no part in the tables.
    secret: "only-for-writing-the-migration",
    origin: "http://localhost:3000",
    isOurs: () => false,
    sendSignInCode: async () => {},
    mayBeSentACode: async () => false,
    deleteAccount: async () => {},
    // It has columns of its own, which are there whether or not a Worker uses it.
    apple: createApple({
      teamId: "",
      keyId: "",
      privateKey: "",
      servicesId: "",
      appId: "",
    }),
    inBackground: () => {},
  })
)
