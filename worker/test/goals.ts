import type { Goal, Step } from "../../lib/graph"
import type { Change } from "../../shared/protocol"

export const step = (t = "", n: string[] = []): Step => ({
  t,
  n,
  a: true,
  d: false,
})

/** A goal with the text and the steps given, all of them in its way. */
export const goal = (t = "", steps: Record<string, string> = {}): Goal => ({
  root: "g",
  nodes: {
    g: step(t, Object.keys(steps)),
    ...Object.fromEntries(
      Object.entries(steps).map(([id, text]) => [id, step(text)])
    ),
  },
  doing: null,
  stuck: { blocker: 0, start: 0 },
  at: 0,
})

/** A goal of exactly so many bytes, for sizes from 50 KB to 256 KiB. All ASCII. */
export function goalOfBytes(bytes: number) {
  const steps = Object.fromEntries(
    Array.from({ length: 199 }, (_, i) => [`s${i}`, ""])
  )
  const made = goal("", steps)
  let missing = bytes - JSON.stringify(made).length
  // 199 steps in the way of the goal, with up to 5 more each.
  for (let i = 0; missing > 0; i++) {
    const id = `t${i}`
    const above = made.nodes[`s${i % 199}`]
    if (missing > 1100) {
      above.n.push(id)
      made.nodes[id] = step()
      const added = bytes - JSON.stringify(made).length
      const text = Math.min(1000, added)
      made.nodes[id].t = "x".repeat(text)
      missing = added - text
    } else {
      // What is left goes into the texts of the first steps.
      const text = Math.min(1000, missing)
      above.t = "x".repeat(text)
      missing -= text
    }
  }
  return made
}

let changes = 0

/** A change with an id of its own. */
export const change = (
  goalId: string,
  base: Goal | null,
  goal: Goal | null,
  id = `c-${++changes}`
): Change => ({ id, goalId, base, goal })
