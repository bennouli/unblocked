import type { Change, GoalsPage, SyncAnswer } from "@/shared/protocol"

import type { Device } from "./device"
import type { CurrentAccount } from "./goal-storage"

// One run of the sync: sends what is unsent, then receives what changed. It decides nothing about a goal itself and
// remembers nothing that matters: the device does (lib/device.ts), so a run can end anywhere.

/**
 * Why a request to sync brought nothing. `no-answer`: nothing that this app can read came back. `failed`: the server
 * answered, but can't do it now.
 */
export type NotSynced =
  "no-answer" | "failed" | "not-signed-in" | "cursor-expired"

export type Reply<T> = { ok: true; value: T } | { ok: false; why: NotSynced }

export interface SyncServer {
  syncGoals(account: string, changes: Change[]): Promise<Reply<SyncAnswer[]>>
  readGoals(account: string, since?: string): Promise<Reply<GoalsPage>>
}

/** `retry`: not everything is synced, and trying again later can help. */
export type Ended = "done" | "retry"

/** What a failed request means for the whole run. */
function failed(device: Device, at: CurrentAccount, why: NotSynced): Ended {
  if (why !== "not-signed-in") return "retry"
  device.mark(at, { ended: true })
  return "done"
}

export async function runSync(
  device: Device,
  server: SyncServer,
  /** Called whenever something on the device may have changed. */
  onStep: () => void = () => {}
): Promise<Ended> {
  const at = device.begin()
  if (!at) return "done"

  let ended: Ended = "done"
  /** Goals that this run has nothing more to send of. */
  const tried = new Set<string>()
  for (;;) {
    const changes = device.outbox(at, tried)
    onStep()
    if (!changes.length) break
    const reply = await server.syncGoals(at.id, changes)
    if (reply.ok) {
      device.settle(at, changes, reply.value)
      // The user may have gone on with a goal since this change was made, for example while offline. Then there is another
      // one to send now. After a refusal that is worth repeating as it is, the next run does that.
      const settled = new Set(
        reply.value
          .filter((x) => x.status === "ok" || !x.retry)
          .map(({ id }) => id)
      )
      for (const { id, goalId } of changes)
        if (settled.has(id)) tried.delete(goalId)
      if (reply.value.some((x) => x.status === "refused" && x.retry))
        ended = "retry"
    } else {
      ended = failed(device, at, reply.why)
      onStep()
      // Too many changes for today, for example, is no reason not to receive any.
      if (reply.why !== "failed") return ended
      break
    }
  }

  let since = device.cursor(at)
  // Reading from the start: the goals that the account had and that don't come are gone from it. The cursor is only saved
  // with the last page, because after a page in between nobody would know which ones had come.
  const settled = () =>
    new Set(
      [...device.entries()].filter(([, x]) => !x.unsent).map(([id]) => id)
    )
  let missing = since === undefined ? settled() : null
  while (device.isStill(at)) {
    const reply = await server.readGoals(at.id, since)
    if (!reply.ok && reply.why === "cursor-expired" && !missing) {
      device.setCursor(at, undefined)
      since = undefined
      missing = settled()
      continue
    }
    if (!reply.ok) {
      ended = failed(device, at, reply.why)
      onStep()
      return ended
    }
    const { goals, cursor, more } = reply.value
    for (const { id, goal } of goals) {
      device.receive(at, id, goal)
      missing?.delete(id)
    }
    if (!more) missing?.forEach((id) => device.receive(at, id, null))
    if (!more || !missing) device.setCursor(at, cursor)
    onStep()
    if (!more) return ended
    since = cursor
  }
  return ended
}
