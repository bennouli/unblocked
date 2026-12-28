import * as fc from "fast-check"
import { expect, test } from "vitest"

import { reach } from "@/shared/goal"

import { createDevice } from "./device"
import type { Goal } from "./graph"
import { runSync, type Reply } from "./sync-run"
import { createTestAccount } from "./test-server"
import { createTestBrowser, createTestTab } from "./test-storage"

// Browsers with two tabs each, one account on a server with the real merge, and everything that can come between them:
// edits while a request is on its way, requests and answers that get lost, tabs that are gone after any single write,
// full storage, sessions that end, and somebody else signing in. In the end all have the same goals, and nothing that
// was saved is missing or counted twice.

type Edit = {
  what: "goal" | "step" | "stuck" | "temporary" | "delete" | "rename" | "done"
  goal: number
  step: number
}
type Trouble = "none" | "request lost" | "answer lost" | "busy"
type Command = { browser: number; tab: number } & (
  | { do: "edit"; edit: Edit; writesLeft?: number }
  | {
      do: "sync"
      /** What happens to each request in turn, and what the user does meanwhile. */
      requests: { trouble: Trouble; meanwhile: Edit[]; other: Edit[] }[]
      writesLeft?: number
    }
  | { do: "hear" | "reload" | "purge" | "end session" | "fill" | "make room" }
  | { do: "sign in"; as: number }
)

const goalWith = (t: string): Goal => ({
  root: "g",
  nodes: { g: { t, n: [], a: true, d: false } },
  doing: null,
  stuck: { blocker: 0, start: 0 },
  at: 1,
})

const PEOPLE = ["ann", "ben"]

function createWorld() {
  const accounts = PEOPLE.map(() => createTestAccount(2))
  let names = 0
  /** Texts of what was added and may not get lost, by person. Each is there once. */
  const expected = PEOPLE.map(() => new Set<string>())

  function createBrowser(name: string) {
    const browser = createTestBrowser()
    /** Whom the cookie belongs to. */
    let session: number | null = null
    const openTab = () => {
      const tab = createTestTab(browser)
      const made: { person: number; text: string }[] = []
      const device = createDevice(tab.storage)
      device.load()
      return { ...tab, tab, device, made }
    }
    const tabs = [openTab(), openTab()]
    type Tab = (typeof tabs)[number]

    const isKept = (person: number, text: string) =>
      [
        ...browser.saved.values(),
        JSON.stringify(accounts[person].goals()),
      ].some((json) => json.includes(`"${text}"`))

    /** Closes a tab and opens another one. What it had not saved is gone, as it said. */
    function reload(i: number) {
      for (const { person, text } of tabs[i].made)
        if (!isKept(person, text)) expected[person].delete(text)
      const { changed } = tabs[i].tab
      tabs[i] = openTab()
      tabs[i].tab.changed = changed
    }

    /** Lets a tab know what the other one saved. */
    function hear(i: number) {
      const other = tabs[1 - i].tab
      for (const key of other.changed.splice(0)) {
        const { device } = tabs[i]
        const [, account, id] =
          /^unblocked:account:(.+):goal:(.+)$/.exec(key) ?? []
        if (key === "unblocked:accounts") device.load()
        else if (id && device.accounts().current?.id === account)
          device.refresh(account, id)
      }
    }

    function edit({ device, made }: Tab, { what, goal, step }: Edit) {
      const { current } = device.accounts()
      if (!current) return
      const person = PEOPLE.indexOf(current.id)
      const name = `${names++}`
      const add = (text: string) => {
        expected[person].add(text)
        made.push({ person, text })
      }
      const theirs = [...device.entries()].filter(([, x]) => x.goal)
      if (what === "goal" || !theirs.length) {
        // Every other goal may be deleted later, and nobody misses what is in it.
        const text = `${goal % 2 ? "deletable" : "goal"} ${name}`
        if (goal % 2 === 0) add(text)
        device.edit(current, `id${name}`, null, goalWith(text))
        return
      }
      const [id, { goal: before }] = theirs[goal % theirs.length]
      const after = structuredClone(before!)
      const { nodes, root } = after
      const isDeletable = nodes[root].t.startsWith("deletable")
      const kept = Object.keys(nodes).filter(
        (x) => !nodes[x].t.startsWith("temporary")
      )
      const at = nodes[kept[step % kept.length]]
      const temporary = Object.keys(nodes).filter((x) => !kept.includes(x))
      if (what === "step" || what === "stuck" || what === "temporary") {
        const text = `${what} ${name}`
        nodes[`s${name}`] = { t: text, n: [], a: true, d: false }
        at.n.push(`s${name}`)
        if (what === "stuck") after.stuck.start++
        if (!isDeletable && what !== "temporary") add(text)
      } else if (what === "done") at.d = !at.d
      else if (what === "rename") nodes[root].w = names
      else if (temporary.length) {
        const gone = temporary[step % temporary.length]
        delete nodes[gone]
        for (const x in nodes) nodes[x].n = nodes[x].n.filter((y) => y !== gone)
      } else if (isDeletable) {
        device.edit(current, id, before, null)
        return
      }
      after.at = names
      device.edit(current, id, before, after)
    }

    async function sync(
      i: number,
      requests: Extract<Command, { do: "sync" }>["requests"] = []
    ) {
      const own = tabs[i]
      const script = [...requests]
      async function request<T>(
        account: string,
        answer: (person: number) => Reply<T>
      ): Promise<Reply<T>> {
        const { trouble, meanwhile, other } = script.shift() ?? {
          trouble: "none",
          meanwhile: [],
          other: [],
        }
        const lost = { ok: false, why: "no-answer" } as const
        // Whoever is gone neither asks nor hears.
        if (own.tab.isGone() || trouble === "request lost") return lost
        if (trouble === "busy") return { ok: false, why: "failed" }
        const said =
          session === null || PEOPLE[session] !== account
            ? ({ ok: false, why: "not-signed-in" } as const)
            : answer(session)
        await null
        meanwhile.forEach((x) => edit(own, x))
        other.forEach((x) => edit(tabs[1 - i], x))
        return trouble === "answer lost" ? lost : said
      }
      return runSync(own.device, {
        syncGoals: (account, changes) =>
          request(account, (person) => ({
            ok: true,
            value: accounts[person].sync(changes),
          })),
        readGoals: (account, since) =>
          request(account, (person) => {
            const page = accounts[person].read(since)
            return page
              ? { ok: true, value: page }
              : { ok: false, why: "cursor-expired" }
          }),
      })
    }

    function signIn(i: number, person: number) {
      hear(i)
      const { current } = tabs[i].device.accounts()
      // The app only offers it to somebody whose session is over.
      if (current && !current.ended) return
      session = person
      const id = PEOPLE[person]
      tabs[i].device.signIn({ id, email: `${id}@mail.example` })
      hear(1 - i)
    }

    return {
      name,
      browser,
      tabs,
      reload,
      hear,
      edit,
      sync,
      signIn,
      endSession: () => (session = null),
    }
  }

  return { accounts, expected, createBrowser }
}

const edit: fc.Arbitrary<Edit> = fc.record({
  what: fc.constantFrom(
    ...(["goal", "step", "step", "stuck", "stuck", "temporary"] as const),
    ...(["delete", "delete", "rename", "done"] as const)
  ),
  goal: fc.nat(20),
  step: fc.nat(20),
})
const few = <T>(one: fc.Arbitrary<T>, maxLength: number) =>
  fc.array(one, { maxLength })
const requests = few(
  fc.record({
    trouble: fc.constantFrom<Trouble[]>(
      "none",
      "none",
      "none",
      "request lost",
      "answer lost",
      "answer lost",
      "busy"
    ),
    meanwhile: few(edit, 2),
    other: few(edit, 1),
  }),
  5
)
const writesLeft = fc.nat(12)
const where = { browser: fc.nat(1), tab: fc.nat(1) }
const command: fc.Arbitrary<Command> = fc.oneof(
  {
    weight: 6,
    arbitrary: fc.record({ ...where, do: fc.constant("edit"), edit }),
  },
  {
    weight: 1,
    arbitrary: fc.record({
      ...where,
      do: fc.constant("edit"),
      edit,
      writesLeft: fc.nat(1),
    }),
  },
  {
    weight: 6,
    arbitrary: fc.record({ ...where, do: fc.constant("sync"), requests }),
  },
  {
    weight: 3,
    arbitrary: fc.record({
      ...where,
      do: fc.constant("sync"),
      requests,
      writesLeft,
    }),
  },
  {
    weight: 3,
    arbitrary: fc.record({
      ...where,
      do: fc.constantFrom(
        ...(["hear", "hear", "reload", "purge", "purge"] as const),
        ...(["end session", "fill", "make room"] as const)
      ),
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({
      ...where,
      do: fc.constant("sign in"),
      as: fc.constantFrom(0, 0, 0, 1),
    }),
  }
)

/** Every text in a goal, the goal's own first. */
const textsOf = (goal: Goal) =>
  [...reach(goal.root, (id) => goal.nodes[id].n)].map((id) => goal.nodes[id].t)

async function play(commands: Command[], oneTab: boolean) {
  const world = createWorld()
  const { accounts, expected } = world
  const browsers = ["home", "work"].map(world.createBrowser)

  // Goals from before there were accounts, on one browser.
  for (const x of ["1", "2", "3"]) {
    const text = `old ${x}`
    browsers[0].browser.saved.set(
      `unblocked:goal:old${x}`,
      JSON.stringify(goalWith(text))
    )
    expected[0].add(text)
  }
  for (const { signIn } of browsers) signIn(0, 0)

  for (const command of commands) {
    const on = browsers[command.browser]
    const i = oneTab ? 0 : command.tab
    // The user looks at one tab at a time, and hears by then what the other one did. Not always, though.
    if (command.do === "edit") {
      if (command.writesLeft !== undefined)
        on.tabs[i].tab.writesLeft = command.writesLeft
      on.edit(on.tabs[i], command.edit)
      if (command.writesLeft !== undefined) on.reload(i)
    } else if (command.do === "sync") {
      const { requests, writesLeft } = command
      if (writesLeft !== undefined) on.tabs[i].tab.writesLeft = writesLeft
      const ended = await on.sync(
        i,
        oneTab ? requests.map((x) => ({ ...x, other: [] })) : requests
      )
      // Nobody can count on another run, so one that is done has sent everything. Except what the user did meanwhile,
      // and with two tabs one may not have heard yet what the other one sent.
      const { device } = on.tabs[i]
      const { current } = device.accounts()
      const isQuiet = requests.every((x) => !x.meanwhile.length)
      if (ended === "done" && oneTab && isQuiet && current && !current.ended)
        expect(device.unsentOf(current.id)).toBe(0)
      if (writesLeft !== undefined) on.reload(i)
    } else if (command.do === "hear") on.hear(i)
    else if (command.do === "reload") on.reload(i)
    else if (command.do === "purge") accounts[0].purge()
    else if (command.do === "end session") on.endSession()
    else if (command.do === "sign in") on.signIn(i, command.as)
    else on.browser.full = oneTab && command.do === "fill"
  }

  // The storms are over: room for everything, and both people come back to both browsers.
  for (const person of [1, 0])
    for (let round = 0; round < 3; round++)
      for (const on of browsers) {
        on.browser.full = false
        for (const i of [0, 1]) {
          on.hear(i)
          if (on.tabs[i].device.accounts().current?.id !== PEOPLE[person]) {
            on.endSession()
            await on.sync(i)
          }
          on.signIn(i, person)
          // Once to find out that the session is over, if it is.
          await on.sync(i)
          on.signIn(i, person)
          expect(await on.sync(i)).toBe("done")
        }
        on.hear(0)
      }
  return { accounts, expected, browsers }
}

// For a long run with other seeds: FC_RUNS=50000 FC_SEED=$RANDOM pnpm test:unit lib/sync.test.ts
test(
  "all devices end up with the same goals, and with every edit once",
  { timeout: 600_000 },
  () =>
    fc.assert(
      fc.asyncProperty(
        few(command, 30),
        fc.boolean(),
        async (commands, oneTab) => {
          const { accounts, expected, browsers } = await play(commands, oneTab)
          const goals = accounts[0].goals()

          for (const { tabs, browser } of browsers) {
            for (const { device } of tabs) {
              const entries = Object.fromEntries(device.entries())
              expect(entries).toEqual(
                Object.fromEntries(
                  Object.entries(goals).map(([id, goal]) => [id, { goal }])
                )
              )
            }
            expect(
              [...browser.saved.keys()].filter((key) =>
                key.startsWith("unblocked:goal:")
              )
            ).toEqual([])
          }

          accounts.forEach((account, person) => {
            const all = Object.values(account.goals())
            const kept = all.filter(
              (goal) => !goal.nodes[goal.root].t.startsWith("deletable")
            )
            const texts = kept
              .flatMap(textsOf)
              .filter((text) => !text.startsWith("temporary"))
            // Once each: nothing is missing, doubled, or somebody else's.
            expect(texts.sort()).toEqual([...expected[person]].sort())
            // With full storage a change can't be saved as sent. If its answer is lost and then the page, it is sent as
            // another one, and what it counted counts twice. That is better than not to send it (lib/device.ts).
            const wasFull = oneTab && commands.some((x) => x.do === "fill")
            for (const goal of wasFull ? [] : all)
              expect(goal.stuck.start).toBe(
                textsOf(goal).filter((x) => x.startsWith("stuck")).length
              )
          })
        }
      ),
      {
        seed: Number(process.env.FC_SEED ?? 1),
        numRuns: Number(process.env.FC_RUNS ?? 300),
      }
    )
)
