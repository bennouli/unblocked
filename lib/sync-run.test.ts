import { expect, test } from "vitest"

import { refusal } from "@/shared/protocol"

import { createDevice } from "./device"
import type { Goal } from "./graph"
import { runSync, type SyncServer } from "./sync-run"
import { createTestAccount } from "./test-server"
import { createTestBrowser, createTestTab } from "./test-storage"

const goalWith = (t: string, blockers: string[] = []): Goal => ({
  root: "g",
  nodes: {
    g: { t, n: blockers, a: true, d: false },
    ...Object.fromEntries(
      blockers.map((id) => [id, { t: id, n: [], a: true, d: false }])
    ),
  },
  doing: null,
  stuck: { blocker: 0, start: 0 },
  at: 1,
})

const offline: SyncServer = {
  syncGoals: async () => ({ ok: false, why: "no-answer" }),
  readGoals: async () => ({ ok: false, why: "no-answer" }),
}

function setUp() {
  const account = createTestAccount(50)
  const online: SyncServer = {
    syncGoals: async (_, changes) => ({
      ok: true,
      value: account.sync(changes),
    }),
    readGoals: async (_, since) => ({
      ok: true,
      value: account.read(since)!,
    }),
  }
  const device = createDevice(createTestTab(createTestBrowser()).storage)
  device.signIn({ id: "ann", email: "ann@mail.example" })
  return { account, online, device, at: device.accounts().current! }
}

test("one run sends all that was done offline, also after a first attempt to send it", async () => {
  const { account, online, device, at } = setUp()
  const [kept, deleted] = [goalWith("kept"), goalWith("deleted")]
  device.edit(at, "kept", null, kept)
  device.edit(at, "deleted", null, deleted)
  await runSync(device, offline)
  const blocked = goalWith("kept", ["blocker"])
  device.edit(at, "kept", kept, blocked)
  device.edit(at, "deleted", deleted, null)

  expect(await runSync(device, online)).toBe("done")

  expect(account.goals()).toEqual({ kept: blocked })
  expect(device.unsentOf("ann")).toBe(0)
})

test("what the user corrected since a refused change goes out in the same run", async () => {
  const { account, online, device, at } = setUp()
  const [wrong, right] = [goalWith("wrong"), goalWith("right")]
  device.edit(at, "goal", null, wrong)
  await runSync(device, offline)
  device.edit(at, "goal", wrong, right)

  await runSync(device, {
    ...online,
    syncGoals: async (name, changes) =>
      changes[0].goal?.nodes.g.t === "wrong"
        ? { ok: true, value: [refusal(changes[0].id, "invalid")] }
        : online.syncGoals(name, changes),
  })

  expect(account.goals()).toEqual({ goal: right })
})

test.each(["busy", "invalid"] as const)(
  "a change that is refused as %s is sent once in a run",
  async (reason) => {
    const { online, device, at } = setUp()
    device.edit(at, "goal", null, goalWith("goal"))
    let sent = 0

    const ended = await runSync(device, {
      ...online,
      syncGoals: async (_, changes) => {
        if (++sent > 5) throw new Error("Goes on without end")
        return { ok: true, value: changes.map((x) => refusal(x.id, reason)) }
      },
    })

    expect(sent).toBe(1)
    expect(ended).toBe(reason === "busy" ? "retry" : "done")
  }
)
