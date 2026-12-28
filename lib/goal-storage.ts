import type { Goal } from "@/lib/graph"

// One localStorage entry per goal, so two tabs editing different goals don't
// overwrite each other. Swap this file out to save somewhere else.
const PREFIX = "unblocked:goal:"

/** Throws when the browser blocks storage. */
export function loadGoals() {
  const goals: Record<string, Goal> = {}
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i)!
    if (!key.startsWith(PREFIX)) continue
    try {
      const goal: Goal = JSON.parse(localStorage.getItem(key)!)
      if (goal?.nodes?.[goal.root]) goals[key.slice(PREFIX.length)] = goal
    } catch {
      // Leave an unreadable entry alone rather than losing the other goals.
    }
  }
  return goals
}

/** Throws when storage is full or blocked. */
export function saveGoal(id: string, goal: Goal | undefined) {
  if (goal) localStorage.setItem(PREFIX + id, JSON.stringify(goal))
  else localStorage.removeItem(PREFIX + id)
}

/** Calls back when another tab changes a goal. */
export function onGoalsChangedElsewhere(callback: () => void) {
  const listener = (e: StorageEvent) => {
    if (e.key === null || e.key.startsWith(PREFIX)) callback()
  }
  window.addEventListener("storage", listener)
  return () => window.removeEventListener("storage", listener)
}
