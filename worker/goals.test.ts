import { env } from "cloudflare:workers"
import { afterEach, describe, expect, test, vi } from "vitest"

import type { Goal } from "../lib/graph"
import { goalBytes } from "../shared/goal"
import {
  MAX_ACCOUNT_BYTES,
  MAX_CHANGES,
  MAX_CHANGES_A_DAY,
  MAX_GOAL_BYTES,
  MAX_GOALS,
  MAX_REQUEST_BYTES,
  MAX_STEPS,
  PAGE_BYTES,
  PAGE_GOALS,
} from "../shared/limits"
import {
  goalsPageSchema,
  syncResponseSchema,
  type GoalsPage,
} from "../shared/protocol"
import { breakable } from "./test/database"
import { change, goal, goalOfBytes, step } from "./test/goals"
import {
  newAddress,
  server,
  signIn,
  type Client,
  type Server,
} from "./test/server"

// What a merge makes of two goals is tested in shared/merge.test.ts.

const DAY = 24 * 60 * 60 * 1000
const SYNC = "/api/v1/goals/sync"

afterEach(() => void vi.useRealTimers())

/** Two devices of one new account. */
async function twoDevices(on: Server = server()) {
  const email = newAddress()
  return [
    await signIn(on, on.browser(), email),
    await signIn(on, on.phone(), email),
  ] as const
}

/** Reads page after page, from a cursor or from the start. */
async function readAll(client: Client, since?: string) {
  const pages: GoalsPage[] = []
  do {
    const answer = await client.goals(pages.at(-1)?.cursor ?? since)
    expect(answer.status).toBe(200)
    pages.push(goalsPageSchema.parse(await answer.json()))
  } while (pages.at(-1)!.more)
  return {
    pages,
    goals: pages.flatMap((page) => page.goals),
    cursor: pages.at(-1)!.cursor,
  }
}

const error = async (answer: Response) => [answer.status, await answer.json()]

/** Rows of an account that would take too long to make through the API. */
async function fill(
  client: Client,
  { goals = 0, bytes = 0, changes = 0 }: Record<string, number>
) {
  await client.sync()
  const { id } = (await client.user())!
  await env.DB.prepare(
    "UPDATE goalAccount SET goals = goals + ?2, bytes = bytes + ?3, changes = changes + ?4 WHERE userId = ?1"
  )
    .bind(id, goals, bytes, changes)
    .run()
}

describe("syncing", () => {
  test("a goal gets from one device to another, and so does what changes", async () => {
    const [one, other] = await twoDevices()
    const [first, second] = [goal("Write"), goal("Write a book", { s: "Sit" })]

    expect(await one.sync(change("a", null, first))).toEqual([
      { id: expect.any(String), status: "ok", version: 1, goal: first },
    ])
    const start = await readAll(other)
    expect(start.goals).toEqual([{ id: "a", version: 1, goal: first }])

    await one.sync(change("a", first, second), change("b", null, first))
    expect((await readAll(other, start.cursor)).goals).toEqual([
      { id: "a", version: 2, goal: second },
      { id: "b", version: 3, goal: first },
    ])
    expect((await readAll(other, "3")).goals).toEqual([])
  })

  test("an account that never synced has nothing", async () => {
    const client = await signIn(server())
    const answer = await client.goals()
    expect(await answer.json()).toEqual({ goals: [], cursor: "0", more: false })
    expect(await client.sync()).toEqual([])
  })

  test("what two devices made of the same goal is merged", async () => {
    const [one, other] = await twoDevices()
    const base = goal("Write")
    await one.sync(change("a", null, base))
    await one.sync(change("a", base, goal("Write", { x: "One" })))
    const [answer] = await other.sync(
      change("a", base, goal("Write", { y: "Other" }))
    )
    const merged = goal("Write", { x: "One", y: "Other" })
    expect(answer).toMatchObject({ version: 3, goal: merged })
    expect((await readAll(one)).goals).toMatchObject([{ goal: merged }])
  })

  test("any text comes back as it was", async () => {
    const client = await signIn(server())
    const made = goal("Größe 🥁 \u0000 ' \" ?1 \n", { "1": "ß", "0": "é" })
    await client.sync(change("a", null, made))
    expect((await readAll(client)).goals[0].goal).toEqual(made)
  })

  test("a project is stored with the goal, a field the server doesn't know isn't", async () => {
    const client = await signIn(server())
    const made = { ...goal("Write"), project: { name: "Home", icon: "home" } }
    const sent = { ...change("a", null, { ...made, x: 1 } as Goal), x: 1 }
    const answer = await client.post(SYNC, { changes: [sent], x: 1 })
    expect(answer.status).toBe(200)
    // As sent, not as the schema reads it: that would leave out `x` too.
    const page = (await (await client.goals()).json()) as GoalsPage
    expect(page.goals[0].goal).toStrictEqual(made)
  })

  test("a step's description and tasks are stored with it, a field of a task that the server doesn't know isn't", async () => {
    const client = await signIn(server())
    const made = goal("Write", { s: "Paint" })
    made.nodes.s.x = "What it means"
    made.nodes.s.k = [
      { i: "t2", t: "Find a brush", d: true },
      { i: "t1", t: "Buy paint", d: false },
    ]
    const sent = structuredClone(made)
    Object.assign(sent.nodes.s.k![0], { x: 1 })
    expect(await client.sync(change("a", null, sent))).toMatchObject([
      { status: "ok" },
    ])
    const page = (await (await client.goals()).json()) as GoalsPage
    expect(page.goals[0].goal).toStrictEqual(made)
  })

  test("changes are applied in order, and a refused one leaves the others alone", async () => {
    const client = await signIn(server())
    const big = goal("x".repeat(1001))
    const answer = await client.post(SYNC, {
      changes: [
        change("a", null, goal("One"), "c1"),
        { id: "c2", goalId: "b", base: null, goal: { root: "g" } },
        change("c", null, big, "c3"),
        change("d", null, goal("Two"), "c4"),
      ],
    })
    expect(answer.status).toBe(200)
    const body = syncResponseSchema.parse(await answer.json())
    expect(body.answers).toMatchObject([
      { id: "c1", status: "ok", version: 1 },
      { id: "c2", status: "refused", reason: "invalid", retry: false },
      { id: "c3", status: "refused", reason: "too-large", retry: false },
      { id: "c4", status: "ok", version: 2 },
    ])
    expect((await readAll(client)).goals.map(({ id }) => id)).toEqual([
      "a",
      "d",
    ])
  })

  test("a refusal of the merge has no effect and isn't remembered", async () => {
    const client = await signIn(server())
    const many = (prefix: string) =>
      goal(
        "",
        Object.fromEntries(
          Array.from({ length: 150 }, (_, i) => [`${prefix}${i}`, ""])
        )
      )
    await client.sync(change("a", null, many("x")))

    const other = { ...goal(), root: "h", nodes: { h: step() } }
    expect(await client.sync(change("a", null, other, "c1"))).toMatchObject([
      { status: "refused", reason: "other-root", retry: false },
    ])
    const tooMuch = change("a", null, many("y"), "c2")
    expect(await client.sync(tooMuch)).toMatchObject([
      { status: "refused", reason: "merge-too-large", retry: true },
    ])
    expect((await readAll(client)).goals).toMatchObject([{ version: 1 }])

    await client.sync(change("a", many("x"), goal()))
    expect(await client.sync(tooMuch)).toMatchObject([{ status: "ok" }])
  })

  test("one account's goals are out of another's reach", async () => {
    const on = server()
    const [mine, theirs] = [await signIn(on), await signIn(on)]
    const [first, second] = [goal("Mine"), goal("Theirs")]
    await mine.sync(change("a", null, first, "c1"), change("b", null, first))
    // The same ids, in another account.
    expect(await theirs.sync(change("a", null, second, "c1"))).toEqual([
      { id: "c1", status: "ok", version: 1, goal: second },
    ])
    await theirs.sync(change("b", first, null))

    expect((await readAll(mine)).goals).toEqual([
      { id: "a", version: 1, goal: first },
      { id: "b", version: 2, goal: first },
    ])
    expect((await readAll(theirs)).goals).toEqual([
      { id: "a", version: 1, goal: second },
      { id: "b", version: 2, goal: null },
    ])
    // Each account counts for itself.
    await mine.sync(change("c", null, first))
    await mine.sync(change("d", null, first))
    expect(await theirs.sync(change("c", null, second))).toMatchObject([
      { version: 3 },
    ])
  })
})

describe("the same change again", () => {
  test("is applied once, and answered with the goal as it is now", async () => {
    const [one, other] = await twoDevices()
    const [a, b, c] = [goal("A"), goal("B"), goal("C")]
    await one.sync(change("a", null, a))
    const again = change("a", a, b)
    const [first] = await one.sync(again)
    expect(await one.sync(again)).toEqual([first])

    await other.sync(change("a", b, c))
    expect(await one.sync(again)).toEqual([
      { id: again.id, status: "ok", version: 3, goal: c },
    ])
    expect((await readAll(one)).goals).toEqual([
      { id: "a", version: 3, goal: c },
    ])
  })

  test("doesn't undo another device's work, also when it changed nothing the first time", async () => {
    const [one, other] = await twoDevices()
    const [a, b, c] = [goal("A"), goal("B"), goal("C")]
    await one.sync(change("a", null, b))
    // The goal is already as this change makes it.
    const again = change("a", a, b)
    await one.sync(again)
    await other.sync(change("a", b, c))
    expect(await one.sync(again)).toMatchObject([{ status: "ok", goal: c }])
  })

  test("is the same whatever order its steps are in", async () => {
    const client = await signIn(server())
    const made = goal("A", { x: "X", y: "Y" })
    await client.sync(change("a", null, made, "c1"))
    const nodes = Object.fromEntries(Object.entries(made.nodes).reverse())
    expect(
      await client.sync(change("a", null, { ...made, nodes }, "c1"))
    ).toMatchObject([{ status: "ok", version: 1 }])
  })

  test.each([
    ["goal", change("a", null, goal("B"), "c1")],
    ["base", change("a", goal("Z"), goal("A"), "c1")],
    ["order of links", change("a", null, goal("A", { y: "", x: "" }), "c1")],
    ["goal id", change("b", null, goal("A"), "c1")],
  ])(
    "is refused as invalid when it has another %s under the same id",
    async (what, second) => {
      const client = await signIn(server())
      const first =
        what === "order of links" ? goal("A", { x: "", y: "" }) : goal("A")
      await client.sync(change("a", null, first, "c1"))
      expect(await client.sync(second)).toMatchObject([
        { id: "c1", status: "refused", reason: "invalid", retry: false },
      ])
      expect((await readAll(client)).goals).toEqual([
        { id: "a", version: 1, goal: first },
      ])
    }
  )
})

describe("two requests at the same moment", () => {
  test("lose no change, use no version twice, and no reader's cursor skips one", async () => {
    const on = server()
    const email = newAddress()
    const base = goal("Write")
    const first = await signIn(on, on.browser(), email)
    await first.sync(change("shared", null, base))

    const devices = [first]
    for (let i = 0; i < 4; i++)
      devices.push(await signIn(on, on.phone(), email))
    const versions: number[] = []
    let writing = true

    const write = async (client: Client, i: number) => {
      for (let round = 0; round < 5; round++) {
        const step = `s${i}-${round}`
        const mine = change("shared", base, goal("Write", { [step]: step }))
        const own = change(`own-${step}`, null, goal(step))
        // A client sends a change that was refused as `busy` again.
        for (let open = [mine, own]; open.length;) {
          const answers = await client.sync(...open)
          for (const answer of answers)
            if (answer.status === "ok") versions.push(answer.version)
            else expect(answer.reason).toBe("busy")
          open = open.filter((_, at) => answers[at].status !== "ok")
        }
      }
    }
    const seen = new Map<string, GoalsPage["goals"][number]>()
    const follow = async () => {
      let since: string | undefined
      for (let last = false; !last;) {
        last = !writing
        const { goals, cursor } = await readAll(first, since)
        for (const one of goals) seen.set(one.id, one)
        since = cursor
      }
    }
    const following = follow()
    await Promise.all(devices.map(write))
    writing = false
    await following

    expect(new Set(versions).size).toBe(50)
    expect(Math.max(...versions)).toBe(51)
    const { goals } = await readAll(first)
    expect(goals).toHaveLength(26)
    const shared = goals.find(({ id }) => id === "shared")!.goal!
    expect(Object.keys(shared.nodes)).toHaveLength(26)
    expect([...seen.values()].sort((a, b) => a.version - b.version)).toEqual(
      goals
    )
  })

  test("with the same change apply it once, and both are told so", async () => {
    const [one, other] = await twoDevices()
    const made = goal("A")
    const same = change("a", null, made)
    const ok = [{ id: same.id, status: "ok", version: 1, goal: made }]
    expect(await Promise.all([one.sync(same), other.sync(same)])).toEqual([
      ok,
      ok,
    ])
    expect((await readAll(one)).cursor).toBe("1")
  })

  /** A device whose every write finds that another one was faster, `times` times. */
  async function slowDevice(
    times: number,
    faster: (other: Client, time: number) => Promise<unknown>
  ) {
    const { DB, beforeBatch } = breakable()
    const email = newAddress()
    const other = await signIn(server(), undefined, email)
    const on = server({ DB })
    const slow = await signIn(on, undefined, email)
    let time = 0
    beforeBatch(async () => {
      if (time < times) await faster(other, time++)
    })
    return { slow, other }
  }

  test("are both kept when one writes between the other's read and write", async () => {
    const { slow, other } = await slowDevice(3, (other, i) =>
      other.sync(change("a", null, goal("A", { [`x${i}`]: "" })))
    )
    const [answer] = await slow.sync(change("a", null, goal("A", { y: "" })))
    expect(answer).toMatchObject({ status: "ok", version: 4 })
    const [{ goal: now }] = (await readAll(other)).goals
    expect(Object.keys(now!.nodes).sort()).toEqual(["g", "x0", "x1", "x2", "y"])
  })

  test("bring the same change, which by then is overtaken: it doesn't come back", async () => {
    const [a, b, c] = [goal("A"), goal("B"), goal("C")]
    const same = change("a", a, b)
    const { slow, other } = await slowDevice(1, async (other) => {
      await other.sync(same)
      await other.sync(change("a", b, c))
    })
    await other.sync(change("a", null, a))
    // Two other accounts: one that has written less, and one that used the same id later.
    await (await signIn(server())).sync()
    const many = ["a", "b", "c", "d"].map((id) => change(id, null, a))
    const third = await signIn(server())
    await third.sync(...many, change("e", null, a, same.id))
    expect(await slow.sync(same)).toMatchObject([
      { status: "ok", version: 3, goal: c },
    ])
    expect(await readAll(other)).toMatchObject({
      goals: [{ id: "a", version: 3, goal: c }],
      cursor: "3",
    })
  })

  test("bring the same change, after another one: that isn't lost", async () => {
    const base = goal("A")
    const same = change("a", base, goal("A", { x: "" }))
    const { slow, other } = await slowDevice(1, async (other) => {
      await other.sync(change("a", base, goal("A", { y: "" })))
      await other.sync(same)
    })
    await other.sync(change("a", null, base))
    const both = goal("A", { y: "", x: "" })
    expect(await slow.sync(same)).toMatchObject([{ status: "ok", goal: both }])
    expect((await readAll(other)).goals).toMatchObject([{ goal: both }])
  })

  test("use one id for two changes: the second is refused", async () => {
    const { slow, other } = await slowDevice(1, (other) =>
      other.sync(change("a", null, goal("A"), "same"))
    )
    expect(await slow.sync(change("b", null, goal("B"), "same"))).toMatchObject(
      [{ status: "refused", reason: "invalid" }]
    )
    expect((await readAll(other)).goals).toMatchObject([{ id: "a" }])
  })

  test("are answered with busy when that happens every time, and then nothing is changed", async () => {
    const { slow, other } = await slowDevice(4, (other, i) =>
      other.sync(change("a", null, goal(`Faster ${i}`)))
    )
    const mine = change("a", null, goal("Slow"))
    expect(await slow.sync(mine)).toEqual([
      { id: mine.id, status: "refused", reason: "busy", retry: true },
    ])
    expect((await readAll(other)).goals).toMatchObject([
      { version: 4, goal: goal("Faster 3") },
    ])
    expect(await slow.sync(mine)).toMatchObject([{ status: "ok", version: 5 }])
  })

  test.each([
    ["goals", { goals: MAX_GOALS - 1 }],
    ["bytes", { bytes: MAX_ACCOUNT_BYTES - goalBytes(goal("A")) }],
  ])(
    "don't take the account over its limit on %s together",
    async (_, almost) => {
      const { slow, other } = await slowDevice(1, (other) =>
        other.sync(change("a", null, goal("A")))
      )
      await fill(other, almost)
      expect(await slow.sync(change("b", null, goal("A")))).toMatchObject([
        { status: "refused", reason: "account-full" },
      ])
      expect((await readAll(other)).goals).toHaveLength(1)
    }
  )
})

describe("deleting a goal", () => {
  test("tells the other devices, and a goal can come back", async () => {
    const [one, other] = await twoDevices()
    const made = goal("A")
    await one.sync(change("a", null, made))
    expect(await one.sync(change("a", made, null))).toMatchObject([
      { status: "ok", version: 2, goal: null },
    ])
    expect((await readAll(other, "1")).goals).toEqual([
      { id: "a", version: 2, goal: null },
    ])
    // The other device changed it meanwhile.
    await other.sync(change("a", made, goal("B")))
    expect((await readAll(one, "2")).goals).toEqual([
      { id: "a", version: 3, goal: goal("B") },
    ])
  })

  test("that the account never had is accepted", async () => {
    const client = await signIn(server())
    expect(await client.sync(change("a", goal(), null))).toMatchObject([
      { status: "ok", version: 1, goal: null },
    ])
  })
})

describe("the size of an account", () => {
  const full = [{ status: "refused", reason: "account-full", retry: true }]

  test(`is at most ${MAX_GOALS} goals, not counting deleted ones`, async () => {
    const client = await signIn(server())
    const made = goal("A")
    await client.sync(change("a", null, made), change("b", null, made))
    await fill(client, { goals: MAX_GOALS - 3 })
    const more = change("d", null, made)
    expect(await client.sync(change("c", null, made))).toMatchObject([
      { status: "ok" },
    ])
    expect(await client.sync(more)).toMatchObject(full)
    // Those that are there can still change, and one that goes makes room for one, once.
    expect(await client.sync(change("a", made, goal("B")))).toMatchObject([
      { status: "ok" },
    ])
    await client.sync(change("b", made, null))
    await client.sync(change("b", null, null))
    expect(await client.sync(more)).toMatchObject([{ status: "ok" }])
    expect(await client.sync(change("b", null, made))).toMatchObject(full)
  })

  test("is at most so many bytes, as they are stored", async () => {
    const client = await signIn(server())
    const [small, large] = [goal("ä"), goal("ää")]
    await client.sync(change("a", null, small))
    await fill(client, { bytes: MAX_ACCOUNT_BYTES - goalBytes(small) - 2 })
    expect(await client.sync(change("a", small, large))).toMatchObject([
      { status: "ok" },
    ])
    // Full to the last byte.
    expect(await client.sync(change("a", large, goal("ääa")))).toMatchObject(
      full
    )
    expect(await client.sync(change("b", null, small))).toMatchObject(full)
    expect(await client.sync(change("a", large, small))).toMatchObject([
      { status: "ok" },
    ])
    expect(await client.sync(change("a", small, null))).toMatchObject([
      { status: "ok" },
    ])
    // All of it is free again, and not a byte more.
    expect(await client.sync(change("b", null, goal("ääa")))).toMatchObject(
      full
    )
    expect(await client.sync(change("b", null, large))).toMatchObject([
      { status: "ok" },
    ])
  })

  test("over a limit, can still shrink", async () => {
    const client = await signIn(server())
    const made = goal("AA")
    await client.sync(change("a", null, made))
    await fill(client, { goals: MAX_GOALS, bytes: MAX_ACCOUNT_BYTES })
    expect(await client.sync(change("a", made, goal("A")))).toMatchObject([
      { status: "ok" },
    ])
    expect(await client.sync(change("a", goal("A"), null))).toMatchObject([
      { status: "ok" },
    ])
  })
})

describe("how much one account may ask", () => {
  test("a request over the limit per minute is refused before it is read", async () => {
    const keys: string[] = []
    const GOALS_LIMIT = {
      limit: async ({ key }: RateLimitOptions) => {
        keys.push(key)
        return { success: false }
      },
    }
    const client = await signIn(server({ GOALS_LIMIT }))
    const refused = [429, { error: "too-many-requests" }]
    expect(await error(await client.goals())).toEqual(refused)
    expect(await error(await client.post(SYNC, "no list"))).toEqual(refused)
    const { id } = (await client.user())!
    expect(keys).toEqual([id, id])
  })

  test(`${MAX_CHANGES_A_DAY} changes a day, by UTC`, async () => {
    const noon = new Date("2030-01-01T12:00:00Z").getTime()
    vi.useFakeTimers({ toFake: ["Date"], now: noon })
    const client = await signIn(server())
    await fill(client, { changes: MAX_CHANGES_A_DAY - 3 })
    const [a, b, c, d] = ["a", "b", "c", "d"].map((id) =>
      change(id, null, goal())
    )
    await client.sync(a, b)
    const refused = [429, { error: "too-many-requests" }]
    const post = (...changes: object[]) => client.post(SYNC, { changes })
    expect(await error(await post(c, d))).toEqual(refused)
    expect((await post(c)).status).toBe(200)
    expect(await error(await post(d))).toEqual(refused)
    expect((await readAll(client)).goals).toHaveLength(3)

    vi.setSystemTime(noon + DAY / 2 - 1)
    expect(await error(await post(d))).toEqual(refused)
    vi.setSystemTime(noon + DAY / 2)
    expect((await post(d)).status).toBe(200)
    // An instance of the Worker whose clock is behind doesn't start the day again.
    await fill(client, { changes: MAX_CHANGES_A_DAY - 1 })
    vi.setSystemTime(noon)
    expect(await error(await post(change("e", null, goal())))).toEqual(refused)
    vi.setSystemTime(noon + DAY / 2)
    expect(await error(await post(change("e", null, goal())))).toEqual(refused)
  })

  test("a request may be so large, and nothing more is read of a larger one", async () => {
    const client = await signIn(server())
    const body = JSON.stringify({ changes: [change("a", null, goal())] })
    const largest = body.padEnd(MAX_REQUEST_BYTES, " ")
    expect((await client.send("POST", SYNC, largest)).status).toBe(200)

    const tooLarge = [413, { error: "request-too-large" }]
    const larger = await client.send("POST", SYNC, `${largest} `)
    expect(await error(larger)).toEqual(tooLarge)

    // One that doesn't say how large it is.
    let read = 0
    const endless = new ReadableStream({
      pull(stream) {
        read += 64 * 1024
        stream.enqueue(new Uint8Array(64 * 1024))
      },
    })
    expect(await error(await client.send("POST", SYNC, endless))).toEqual(
      tooLarge
    )
    expect(read).toBeLessThan(2 * MAX_REQUEST_BYTES)
  })

  test("a request with the largest goal in it, twice, is taken", async () => {
    const client = await signIn(server())
    const largest = goalOfBytes(MAX_GOAL_BYTES)
    expect(goalBytes(largest)).toBe(MAX_GOAL_BYTES)
    const base: Goal = { ...largest, at: 1 }
    expect(await client.sync(change("a", base, largest))).toMatchObject([
      { status: "ok" },
    ])
    expect((await readAll(client)).goals[0].goal).toEqual(largest)
    expect(Object.keys(largest.nodes).length).toBeLessThan(MAX_STEPS)
  })
})

describe("a request as a whole", () => {
  test.each([
    ["no JSON", "{"],
    ["nothing", ""],
    ["no list of changes", "{}"],
    [
      "too many changes",
      JSON.stringify({
        changes: Array.from({ length: MAX_CHANGES + 1 }, (_, i) =>
          change(`g${i}`, null, null)
        ),
      }),
    ],
    [
      "two changes for one goal",
      JSON.stringify({
        changes: [change("a", null, goal()), change("a", null, goal())],
      }),
    ],
  ])("is refused with %s in it", async (_, body) => {
    const client = await signIn(server())
    const answer = await client.send("POST", SYNC, body)
    expect(await error(answer)).toEqual([400, { error: "bad-request" }])
    expect((await readAll(client)).goals).toEqual([])
  })

  test("can bring as many changes as there may be", async () => {
    const client = await signIn(server())
    const changes = Array.from({ length: MAX_CHANGES }, (_, i) =>
      change(`g${i}`, null, goal(`${i}`))
    )
    const answers = await client.sync(...changes)
    expect(answers.map(({ id }) => id)).toEqual(changes.map(({ id }) => id))
    expect((await readAll(client)).goals).toHaveLength(MAX_CHANGES)
  })

  test("needs a session, before anything else", async () => {
    const on = server()
    const refused = [401, { error: "not-signed-in" }]
    for (const client of [on.browser(), on.phone()]) {
      expect(await error(await client.goals("x"))).toEqual(refused)
      expect(await error(await client.send("POST", SYNC, "{"))).toEqual(refused)
    }
  })
})

describe("a request that names its account", () => {
  const named = (id: string) => ({ "x-account": id })

  test("is only for that one, whoever is signed in", async () => {
    const on = server()
    const [mine, theirs] = [await signIn(on), await signIn(on)]
    const [me, them] = [(await mine.user())!.id, (await theirs.user())!.id]
    const changes = [change("a", null, goal("Mine"))]
    const refused = [401, { error: "not-signed-in" }]

    expect(
      await error(await mine.post(SYNC, { changes }, named(them)))
    ).toEqual(refused)
    expect(await error(await mine.get("/api/v1/goals", named(them)))).toEqual(
      refused
    )
    for (const client of [mine, theirs])
      expect((await readAll(client)).goals).toEqual([])

    expect((await mine.post(SYNC, { changes }, named(me))).status).toBe(200)
    const read = await mine.get("/api/v1/goals", named(me))
    expect(await read.json()).toMatchObject({ goals: [{ id: "a" }] })
  })
})

describe("reading page by page", () => {
  const some = (from: number, count: number) =>
    Array.from({ length: count }, (_, i) =>
      change(`g${from + i}`, null, goal(`${from + i}`))
    )

  test("a page holds so many goals, lowest version first", async () => {
    const client = await signIn(server())
    await client.sync(...some(0, PAGE_GOALS))
    expect((await readAll(client)).pages).toHaveLength(1)
    await client.sync(...some(PAGE_GOALS, 1))
    const { pages, goals } = await readAll(client)
    expect(pages.map((page) => page.goals.length)).toEqual([PAGE_GOALS, 1])
    expect(goals.map(({ version }) => version)).toEqual(
      Array.from({ length: PAGE_GOALS + 1 }, (_, i) => i + 1)
    )
  })

  test("a page ends with the goal that takes it past so many bytes", async () => {
    const client = await signIn(server())
    const quarter = goalOfBytes(PAGE_BYTES / 4)
    const changes = Array.from({ length: 6 }, (_, i) =>
      change(`g${i}`, null, quarter)
    )
    for (const one of changes) await client.sync(one)
    // Four fill it to the last byte, the fifth takes it past that.
    const { pages } = await readAll(client)
    expect(pages.map((page) => page.goals.length)).toEqual([5, 1])
    const later = await readAll(client, "1")
    expect(later.pages.map((page) => page.goals.length)).toEqual([5])
  })

  test("a goal that changes meanwhile comes again on a later page", async () => {
    const client = await signIn(server())
    await client.sync(...some(0, PAGE_GOALS))
    await client.sync(...some(PAGE_GOALS, 2))
    const first = await (await client.goals()).json<GoalsPage>()
    const last = `g${PAGE_GOALS + 1}`
    await client.sync(
      change("g0", goal("0"), goal("seen")),
      change(last, goal(`${PAGE_GOALS + 1}`), goal("not seen yet"))
    )
    const rest = await readAll(client, first.cursor)
    expect(rest.goals).toMatchObject([
      { id: `g${PAGE_GOALS}` },
      { id: "g0", goal: goal("seen") },
      { id: last, goal: goal("not seen yet") },
    ])
  })

  test.each(["since=x", "since="])("%s is no cursor", async (query) => {
    const client = await signIn(server())
    const answer = await client.get(`/api/v1/goals?${query}`)
    expect(await error(answer)).toEqual([400, { error: "bad-request" }])
  })

  test("a cursor that the account never gave out is expired", async () => {
    const client = await signIn(server())
    const expired = [410, { error: "cursor-expired" }]
    expect(await error(await client.goals("1"))).toEqual(expired)
    await client.sync(change("a", null, goal()))
    expect((await client.goals("1")).status).toBe(200)
    expect(await error(await client.goals("2"))).toEqual(expired)
  })
})
