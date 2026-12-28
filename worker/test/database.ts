import { env } from "cloudflare:workers"

/**
 * The tests' database, as one that can be made to misbehave: `failOn` makes every statement with this piece of SQL in it
 * throw, `mend` ends that. `beforeBatch` runs something each time before a batch does, so between a read and the write
 * that follows it.
 */
export function breakable() {
  let broken: { sql: string; failure: unknown } | undefined
  let before = async () => {}
  const DB = new Proxy(env.DB, {
    get(target, property) {
      if (property === "prepare")
        return (sql: string) => {
          if (broken && sql.includes(broken.sql)) throw broken.failure
          return target.prepare(sql)
        }
      if (property === "batch")
        return async (statements: D1PreparedStatement[]) => {
          await before()
          return target.batch(statements)
        }
      const value: unknown = Reflect.get(target, property)
      return typeof value === "function" ? value.bind(target) : value
    },
  })
  return {
    DB,
    failOn: (sql: string, failure: unknown = new Error("broken")) => {
      broken = { sql, failure }
    },
    mend: () => {
      broken = undefined
    },
    beforeBatch: (run: () => Promise<void>) => {
      before = run
    },
  }
}

/** One number from the database, for the few things that no answer shows. */
export const count = async (from: string, ...values: unknown[]) =>
  (await env.DB.prepare(`SELECT count(*) AS n FROM ${from}`)
    .bind(...values)
    .first<number>("n"))!
