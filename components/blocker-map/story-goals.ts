import { mocked } from "storybook/test"

import {
  loadGoals,
  onGoalsChangedElsewhere,
  saveGoal,
} from "@/lib/goal-storage"
import { addGoal, goHome, openGoal, undo } from "@/lib/goal-store"
import type { Goal } from "@/lib/graph"

// Stands in for localStorage in stories. .storybook/preview.tsx mocks lib/goal-storage.ts with these.
let saved: Record<string, Goal> = {}
let onChange = () => {}

/** Starts a story with no goals, no undo steps and the home screen. Runs before every story. */
export function resetGoals() {
  mocked(loadGoals).mockImplementation(() => structuredClone(saved))
  mocked(saveGoal).mockImplementation((id, goal) => {
    if (goal) saved[id] = structuredClone(goal)
    else delete saved[id]
  })
  mocked(onGoalsChangedElsewhere).mockImplementation((callback) => {
    onChange = callback
    return () => {}
  })
  // The store lives as long as the page and has no reset. A change that is saved flushes what an earlier story
  // failed to save, and the store keeps at most 50 undo steps. It loads the goals again when a story mounts.
  addGoal("Reset")
  for (let i = 0; i < 50; i++) undo()
  goHome()
  saved = {}
}

/** Saves goals before the story renders, and opens one of them. */
export function seedGoals(goals: Record<string, Goal>, open?: string) {
  saved = goals
  if (open) openGoal(open)
}

/** What the store would find after a reload. */
export const savedGoals = () => saved

/** Another tab saves these goals while the story is open. */
export function saveInAnotherTab(goals: Record<string, Goal>) {
  saved = goals
  onChange()
}
