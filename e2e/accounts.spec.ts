import { expect, test } from "@playwright/test"

import { newPerson, signIn } from "./api"

test("a goal synced in one session is there in the next", async ({
  playwright,
  baseURL,
}) => {
  const person = newPerson()
  const newDevice = async () => {
    const request = await playwright.request.newContext({
      baseURL,
      // As a page of the app would send.
      extraHTTPHeaders: { origin: baseURL! },
    })
    await signIn(request, person)
    return request
  }
  const goal = {
    root: "g",
    nodes: { g: { t: "Größe 🥁", n: [], a: false, d: false } },
    doing: null,
    stuck: { blocker: 0, start: 0 },
    at: 1,
  }

  const one = await newDevice()
  const changes = [{ id: "c", goalId: "a", base: null, goal }]
  const synced = await one.post("/api/v1/goals/sync", { data: { changes } })
  expect(await synced.json()).toEqual({
    answers: [{ id: "c", status: "ok", version: 1, goal }],
  })

  const other = await newDevice()
  expect(await (await other.get("/api/v1/goals")).json()).toEqual({
    goals: [{ id: "a", version: 1, goal }],
    cursor: "1",
    more: false,
  })
})
