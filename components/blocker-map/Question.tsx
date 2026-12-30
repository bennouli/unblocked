import { Button } from "@/components/ui/button"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import {
  addBlocker,
  answer,
  askLater,
  clearTime,
  deleteGoal,
  deleteStep,
  finish,
  linkBlocker,
  removeBlocker,
  rename,
  reopen,
  setView,
} from "@/lib/goal-store"
import { formatWhen, linkableSteps, openBlockers, type Goal } from "@/lib/graph"

import { AskForm, List, ListRow, Row, Text, Title } from "./parts"

/** "What's stopping you?" for one step, with everything else you can do to it. */
export function Question({
  goal,
  id,
  draft,
  renaming,
  typing,
  now,
}: {
  goal: Goal
  id: string
  draft: string
  renaming: boolean
  typing: boolean
  now: number
}) {
  const step = goal.nodes[id]

  if (step.d)
    return (
      <>
        <Title>{step.t}</Title>
        <Text>This is done.</Text>
        <Row>
          <Button variant="outline" onClick={() => reopen(id)}>
            Not done after all
          </Button>
        </Row>
      </>
    )

  if (renaming)
    return (
      <>
        <Title>Rename</Title>
        <AskForm
          key="rename"
          label="New text"
          button="Save"
          draft={draft}
          autoFocus
          select
          onAnswer={(t) => rename(id, t)}
        />
      </>
    )

  const blockers = openBlockers(goal, id)
  const linkable = linkableSteps(goal, id)
  const waiting = step.w !== undefined && step.w > now

  return (
    <>
      <Title>
        {blockers.length ? "What else is" : "What's"} stopping you from “
        {step.t}”?
      </Title>
      <AskForm
        key="blocker"
        label="What is stopping you"
        placeholder="A task, a missing answer, a fear. Anything counts."
        button="Add"
        draft={draft}
        autoFocus={typing}
        onAnswer={(t) => addBlocker(id, t)}
      />
      {blockers.length > 0 && (
        <List label="In the way so far">
          {blockers.map((x) => (
            <ListRow key={x} text={goal.nodes[x].t}>
              <Button variant="link" onClick={() => removeBlocker(id, x)}>
                Remove
              </Button>
            </ListRow>
          ))}
        </List>
      )}
      <Row>
        <Button
          variant={blockers.length ? "default" : "outline"}
          onClick={() => answer(id)}
        >
          {blockers.length
            ? "That's everything"
            : "Nothing. I could do it today"}
        </Button>
        {linkable.length > 0 && (
          <NativeSelect
            className="max-w-[min(100%,340px)]"
            aria-label="Use something already on the map"
            value=""
            onChange={(e) => {
              if (e.target.value) linkBlocker(id, e.target.value)
            }}
          >
            <NativeSelectOption value="">
              Already on the map…
            </NativeSelectOption>
            {linkable.map((x) => (
              <NativeSelectOption key={x} value={x}>
                {goal.nodes[x].t}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        )}
      </Row>
      {waiting && <Text>Waiting until {formatWhen(step.w!)}.</Text>}
      <Row>
        {!blockers.length && (
          <Button variant="link" onClick={() => askLater(id)}>
            {waiting ? "Change the time" : "Not now, pick a time"}
          </Button>
        )}
        {waiting && (
          <Button variant="link" onClick={() => clearTime(id)}>
            Clear the time
          </Button>
        )}
        <Button variant="link" onClick={() => finish(id)}>
          Already done
        </Button>
        <Button
          variant="link"
          onClick={() => setView({ rename: id, focus: id, draft: step.t })}
        >
          Rename
        </Button>
        {id === goal.root ? (
          <Button variant="link" onClick={deleteGoal}>
            Delete goal
          </Button>
        ) : (
          <Button variant="link" onClick={() => deleteStep(id)}>
            Delete
          </Button>
        )}
      </Row>
    </>
  )
}
