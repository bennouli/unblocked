import { Validator } from "@seriousme/openapi-schema-validator"
import { format, resolveConfig } from "prettier"
import { expect, test } from "vitest"

import { openapi } from "./openapi"

const FILE = `${import.meta.dirname}/../docs/openapi.json`

test("docs/openapi.json is up to date: `pnpm openapi` writes it", async () => {
  const options = await resolveConfig(FILE)
  const text = await format(JSON.stringify(openapi()), {
    ...options,
    filepath: FILE,
  })
  await expect(text).toMatchFileSnapshot(FILE)
})

test("is a valid OpenAPI 3.1 document, and every reference leads somewhere", async () => {
  const validator = new Validator()
  const { valid, errors } = await validator.validate(structuredClone(openapi()))
  expect(errors).toBeUndefined()
  expect(valid).toBe(true)
  expect(validator.version).toBe("3.1")

  const document = openapi()
  const at = (pointer: string) =>
    pointer
      .slice(2)
      .split("/")
      .reduce<unknown>(
        (value, key) => (value as Record<string, unknown> | undefined)?.[key],
        document
      )
  const used = new Set(
    [...JSON.stringify(document).matchAll(/"\$ref":"([^"]+)"/g)].map(
      ([, pointer]) => pointer
    )
  )
  for (const pointer of used) expect(at(pointer), pointer).toBeDefined()
  // And nothing is described that no route has.
  for (const [kind, all] of Object.entries(document.components))
    if (kind !== "securitySchemes")
      for (const name of Object.keys(all))
        expect(used, name).toContain(`#/components/${kind}/${name}`)
})
