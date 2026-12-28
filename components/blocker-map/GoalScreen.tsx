import { Button } from "@/components/ui/button"
import { pickStep, start } from "@/lib/goal-store"
import {
  formatWhen,
  liveSteps,
  readySteps,
  stepState,
  waitingSteps,
  type Goal,
} from "@/lib/graph"

import { List, ListRow, Subtitle, Text, Title } from "./parts"
import { Question } from "./Question"
import { StepMap } from "./StepMap"

function headline(goal: Goal, ready: number) {
  if (goal.nodes[goal.root].d) return `Done: ${goal.nodes[goal.root].t}`
  return ready ? "Pick one and do only that" : "Nothing to do right now"
}

export function GoalScreen({
  goal,
  focus,
  renaming,
  typing,
  draft,
  now,
}: {
  goal: Goal
  focus: string | null
  renaming: string | null
  typing: boolean
  draft: string
  now: number
}) {
  const ready = readySteps(goal, now)
  const waiting = waitingSteps(goal, now)
  // Without a chosen step, ask about the next one that has no answer yet.
  const current =
    focus && goal.nodes[focus]
      ? focus
      : liveSteps(goal).find((x) => stepState(goal, x, now) === "ask")
  const { blocker, start: cantStart } = goal.stuck

  return (
    <>
      {current ? (
        <Question
          goal={goal}
          id={current}
          draft={draft}
          renaming={renaming === current}
          typing={typing}
          now={now}
        />
      ) : (
        <Title>{headline(goal, ready.length)}</Title>
      )}

      {ready.length > 0 && (
        <>
          {current && <Subtitle>Nothing in the way of these</Subtitle>}
          <List>
            {ready.map((x) => (
              <ListRow key={x} text={goal.nodes[x].t}>
                <Button onClick={() => start(x)}>Do this one</Button>
              </ListRow>
            ))}
          </List>
        </>
      )}

      {waiting.length > 0 && (
        <>
          <Subtitle>Later</Subtitle>
          <List>
            {waiting.map((x) => (
              <ListRow
                key={x}
                text={
                  <>
                    {goal.nodes[x].t}{" "}
                    <span className="text-muted-foreground">
                      {formatWhen(goal.nodes[x].w!)}
                    </span>
                  </>
                }
              >
                <Button variant="outline" onClick={() => start(x)}>
                  Do it now
                </Button>
              </ListRow>
            ))}
          </List>
        </>
      )}

      <Subtitle>Map</Subtitle>
      <StepMap graph={goal} now={now} current={current} onPick={pickStep} />

      {blocker + cantStart > 0 && (
        <Text dim>
          When you got stuck on a step: something was in the way {blocker}×, you
          just couldn&apos;t start {cantStart}×.
        </Text>
      )}
    </>
  )
}
