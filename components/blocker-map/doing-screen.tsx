import { Button } from "@/components/ui/button"
import {
  askLater,
  finish,
  hitBlocker,
  putBack,
  setView,
  startSmaller,
} from "@/lib/goal-store"
import type { Goal } from "@/lib/graph"

import { AskForm, Row, Text, Title } from "./parts"

export function DoingScreen({ goal, id }: { goal: Goal; id: string }) {
  return (
    <>
      <Text dim className="mt-7">
        Only this. The rest can wait.
      </Text>
      <Title className="mt-0">{goal.nodes[id].t}</Title>
      {id !== goal.root && (
        <Text>This gets you closer to: {goal.nodes[goal.root].t}</Text>
      )}
      <Row>
        <Button onClick={() => finish(id)}>Done</Button>
      </Row>
      <Row>
        <Button variant="outline" onClick={() => hitBlocker(id)}>
          Something is in the way
        </Button>
        <Button
          variant="outline"
          onClick={() => setView({ shrink: true, draft: "" })}
        >
          Nothing is in the way, I just can&apos;t start
        </Button>
        <Button variant="outline" onClick={() => askLater(id)}>
          Not now, pick a time
        </Button>
        <Button variant="link" onClick={putBack}>
          Put it back
        </Button>
      </Row>
    </>
  )
}

export function SmallerScreen({
  goal,
  id,
  draft,
}: {
  goal: Goal
  id: string
  draft: string
}) {
  return (
    <>
      <Title>What&apos;s the smallest first action?</Title>
      <Text>For: {goal.nodes[id].t}</Text>
      <AskForm
        label="The smallest first action"
        placeholder="e.g. Open the file"
        button="Do that"
        draft={draft}
        onAnswer={(t) => startSmaller(id, t)}
      />
      <Text dim>
        “Email the client” becomes “Open a draft and type Hi”. You can stop
        after that.
      </Text>
      <Row>
        <Button
          variant="link"
          onClick={() => setView({ shrink: false, draft: "" })}
        >
          Back
        </Button>
      </Row>
    </>
  )
}
