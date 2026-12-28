"use client"

import { Alert } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import {
  goHome,
  openAccount,
  openSignIn,
  setView,
  undo,
  useGoalStore,
} from "@/lib/goal-store"
import { onlyStep, postponedStep } from "@/lib/view"

import { AccountScreen } from "./AccountScreen"
import { DoingScreen, SmallerScreen } from "./doing-screen"
import { GoalScreen } from "./GoalScreen"
import { HomeScreen } from "./HomeScreen"
import { LaterScreen } from "./LaterScreen"
import { SignInScreen } from "./SignInScreen"
import { refusalText } from "./texts"
import { useFocusOnChange } from "./useFocusOnChange"

export function BlockerMap() {
  const state = useGoalStore()
  const { account, goals, refused, view, now } = state
  const page = account ? view.page : "sign-in"
  const goal = !page && view.cur ? goals[view.cur] : undefined
  useFocusOnChange(state.loaded ? (page ?? "goals") : undefined)

  function screen() {
    if (page === "sign-in") return <SignInScreen again={account?.email} />
    if (page && account)
      return (
        <AccountScreen
          account={account}
          parked={state.parked}
          start={page === "delete" ? "delete" : "overview"}
        />
      )
    if (!goal)
      return (
        <HomeScreen
          goals={goals}
          refused={refused}
          loaded={state.complete}
          draft={view.draft}
          now={now}
        />
      )
    const postponed = postponedStep(goal, view)
    if (postponed)
      return (
        <LaterScreen
          id={postponed}
          text={goal.nodes[postponed].t}
          draft={view.draft}
          now={now}
        />
      )
    const only = onlyStep(goal, view)
    if (only)
      return view.shrink ? (
        <SmallerScreen goal={goal} id={only} draft={view.draft} />
      ) : (
        <DoingScreen goal={goal} id={only} />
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

  const whyOnlyHere = goal && refusalText(refused[view.cur!])

  return (
    <main className="mx-auto max-w-[1100px] p-4">
      <header className="flex min-h-11 flex-wrap items-center gap-2">
        {state.loaded && account && (
          <>
            {page === "sign-in" ? (
              <Button
                key="back"
                variant="link"
                onClick={() => setView({ page: null })}
              >
                Back
              </Button>
            ) : goal || page ? (
              <Button key="home" variant="link" onClick={goHome}>
                All goals
              </Button>
            ) : (
              <Button key="account" variant="link" onClick={openAccount}>
                Account
              </Button>
            )}
            {!page && state.undo.length > 0 && (
              <Button variant="link" onClick={undo}>
                Undo
              </Button>
            )}
          </>
        )}
        <span role="status" className="ml-auto text-sm text-muted-foreground">
          {state.status}
        </span>
      </header>
      {state.loaded && (
        <>
          {account?.ended && !page && (
            <Alert
              role="status"
              className="my-2 flex max-w-[680px] flex-wrap items-center gap-2"
            >
              <span className="grow basis-60">
                Your sign-in has ended. Everything is still on this device, but
                it no longer syncs.
              </span>
              <Button
                variant="outline"
                // The notice has a text colour of its own, for its background.
                className="text-foreground"
                onClick={openSignIn}
              >
                Sign in again
              </Button>
            </Alert>
          )}
          {view.note && (
            <Alert role="status" className="my-2 max-w-[680px]">
              {view.note}
            </Alert>
          )}
          {whyOnlyHere && (
            <Alert role="status" className="my-2 max-w-[680px]">
              {whyOnlyHere}
            </Alert>
          )}
          {screen()}
        </>
      )}
    </main>
  )
}
