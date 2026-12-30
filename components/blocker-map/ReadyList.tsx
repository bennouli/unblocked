import { memo } from "react"

import { Button } from "@/components/ui/button"
import { openGoal, start } from "@/lib/goal-store"
import { readyInAll, type Goal } from "@/lib/graph"

import { List, ListRow, Subtitle } from "./parts"

/** What can be done now, whatever goal it is for. It can be long, so it only renders when one of its props changes. */
export const ReadyList = memo(function ReadyList({
  goals,
  now,
}: {
  goals: Record<string, Goal>
  now: number
}) {
  const ready = readyInAll(goals, now)
  if (!ready.length) return null
  return (
    <>
      <Subtitle>What you can do now</Subtitle>
      <List>
        {ready.map(({ goal, step, isStarted }) => {
          const { root, nodes } = goals[goal]
          const text = nodes[step].t
          const goalText = step === root ? null : nodes[root].t
          const action = isStarted ? "Go on" : "Do this one"
          return (
            <ListRow
              key={`${goal} ${step}`}
              text={
                <>
                  {text}{" "}
                  {goalText !== null && (
                    <span className="block text-muted-foreground">
                      {goalText}
                    </span>
                  )}
                </>
              }
            >
              <Button
                // Starts with what one sees, for who says it to click it.
                aria-label={`${action}: ${text}${goalText === null ? "" : `, for ${goalText}`}`}
                onClick={() => (isStarted ? openGoal(goal) : start(step, goal))}
              >
                {action}
              </Button>
            </ListRow>
          )
        })}
      </List>
    </>
  )
})
