"use client"

import { Alert } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { goHome, undo, useGoalStore } from "@/lib/goal-store"
import { liveSteps } from "@/lib/graph"

import { DoingScreen, SmallerScreen } from "./doing-screen"
import { GoalScreen } from "./GoalScreen"
import { HomeScreen } from "./HomeScreen"
import { LaterScreen } from "./LaterScreen"

export function BlockerMap() {
  const state = useGoalStore()
  const { goals, view, now } = state
  const goal = view.cur ? goals[view.cur] : undefined

  function screen() {
    if (!goal)
      return (
        <HomeScreen
          goals={goals}
          loaded={state.loaded}
          draft={view.draft}
          now={now}
        />
      )
    if (view.later && goal.nodes[view.later])
      return (
        <LaterScreen
          id={view.later}
          text={goal.nodes[view.later].t}
          draft={view.draft}
          now={now}
        />
      )
    if (goal.doing && liveSteps(goal).includes(goal.doing))
      return view.shrink ? (
        <SmallerScreen goal={goal} id={goal.doing} draft={view.draft} />
      ) : (
        <DoingScreen goal={goal} id={goal.doing} />
      )
    return (
      <GoalScreen
        key={view.cur}
        goal={goal}
        focus={view.focus}
        renaming={view.rename}
        typing={view.typing}
        draft={view.draft}
        now={now}
      />
    )
  }

  return (
    <main className="mx-auto max-w-[1100px] p-4">
      <header className="flex min-h-11 flex-wrap items-center gap-2">
        {goal && (
          <Button variant="link" onClick={goHome}>
            All goals
          </Button>
        )}
        {state.undo.length > 0 && (
          <Button variant="link" onClick={undo}>
            Undo
          </Button>
        )}
        <span role="status" className="ml-auto text-sm text-muted-foreground">
          {state.status}
        </span>
      </header>
      {view.note && (
        <Alert role="status" className="my-2 max-w-[680px]">
          {view.note}
        </Alert>
      )}
      {screen()}
    </main>
  )
}
