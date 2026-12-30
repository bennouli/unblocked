import { Button } from "@/components/ui/button"
import { addGoal, openGoal } from "@/lib/goal-store"
import {
  formatWhen,
  readySteps,
  waitingSteps,
  type Goal,
  type Graph,
} from "@/lib/graph"

import { AskForm, List, ListRow, Subtitle, Text, Title } from "./parts"
import { StepMap } from "./StepMap"
import { refusalText } from "./texts"

const step = (t: string, ...n: string[]) => ({ t, n, a: true, d: false })
const EXAMPLE: Graph = {
  root: "a",
  nodes: {
    a: step("Send the overdue invoice", "b", "c"),
    b: step("I don't know my hours", "d"),
    c: step("Scared of what the client says", "e"),
    d: step("Export the time tracker"),
    e: step("Write a 3-line honest email draft"),
  },
}

function openLabel(g: Goal, now: number) {
  if (g.nodes[g.root].d) return "Done"
  const ready = readySteps(g, now).length
  if (ready) return `Open (${ready} ready)`
  const next = waitingSteps(g, now)[0]
  return next ? `Open (${formatWhen(g.nodes[next].w!)})` : "Open"
}

export function HomeScreen({
  goals,
  refused = {},
  loaded,
  draft,
  now,
}: {
  goals: Record<string, Goal>
  /** Those that the server doesn't take, by id. */
  refused?: Record<string, string>
  loaded: boolean
  draft: string
  now: number
}) {
  const ids = Object.keys(goals).sort((a, b) => goals[b].at - goals[a].at)
  return (
    <>
      <Title>What do you want to get done?</Title>
      <AskForm
        label="Your goal"
        placeholder="One goal you are stuck on"
        button="Start"
        draft={draft}
        onAnswer={addGoal}
      />
      {ids.length > 0 && (
        <>
          <Subtitle>Your goals</Subtitle>
          <List>
            {ids.map((id) => (
              <ListRow
                key={id}
                text={
                  <>
                    {goals[id].nodes[goals[id].root].t}
                    {refusalText(refused[id]) && (
                      <span className="text-muted-foreground">
                        {" "}
                        Only on this device
                      </span>
                    )}
                  </>
                }
              >
                <Button variant="outline" onClick={() => openGoal(id)}>
                  {openLabel(goals[id], now)}
                </Button>
              </ListRow>
            ))}
          </List>
        </>
      )}
      {loaded && !ids.length && (
        <>
          <Subtitle>Example</Subtitle>
          <Text dim>
            Each arrow points to what is in the way. Yellow steps have nothing
            in the way.
          </Text>
          <StepMap graph={EXAMPLE} now={now} />
        </>
      )}
    </>
  )
}
