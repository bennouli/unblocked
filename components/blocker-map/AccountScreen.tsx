import { Fragment, useState } from "react"

import { Button } from "@/components/ui/button"
import { removeAccount, removeAccountWithCode, signOut } from "@/lib/account"
import { forgetParked, openSignIn, unsentOf } from "@/lib/goal-store"
import type { Account, CurrentAccount } from "@/lib/goal-storage"
import { askForCode, waysToSignIn } from "@/lib/server"

import { AppleButton } from "./AppleButton"
import { CodeForm } from "./CodeForm"
import { List, ListRow, Row, Subtitle, Text, Title } from "./parts"
import { goalCount } from "./texts"
import { useFocusOnChange } from "./useFocusOnChange"
import { useRequest } from "./useRequest"

type Step =
  | { at: "overview" | "delete" | "again" | "code" }
  | { at: "sign out"; unsent: number }
  | { at: "remove"; who: Account; unsent: number }

export function AccountScreen({
  account,
  parked,
  start = "overview",
}: {
  account: CurrentAccount
  /** Others who have goals on this device. */
  parked: Account[]
  /** Where to begin. "delete": they are back from Apple, where they signed in again for that. */
  start?: "overview" | "delete"
}) {
  const [step, setStep] = useState<Step>({ at: start })
  const { isBusy, problem, setProblem, run } = useRequest()
  useFocusOnChange(step)

  const go = (next: Step) => {
    setProblem(undefined)
    setStep(next)
  }
  const leave = (anyway: boolean) =>
    run<{ unsent: number }>(
      () => signOut(account, anyway),
      (result) => {
        if (result) go({ at: "sign out", unsent: result.unsent })
      }
    )
  /**
   * For a sign-in from more than a day ago the server wants a new one first. The user chooses how if there is a choice: a
   * code may not reach an address that Apple made up for them.
   */
  const remove = () =>
    run<{ next: "again" | "code" }>(
      async () => {
        const problem = await removeAccount(account)
        if (problem?.why !== "sign-in-too-old") return problem
        if ((await waysToSignIn())?.apple) return { next: "again" }
        return (await askForCode(account.email)) ?? { next: "code" }
      },
      (result) => {
        if (result) go({ at: result.next })
      }
    )
  const sendCode = () =>
    run(
      () => askForCode(account.email),
      () => go({ at: "code" })
    )
  const back = () => go({ at: "overview" })
  const whatWentWrong = <Text role="alert">{problem}</Text>
  const notSignedOut = (
    <Text role="alert">
      {problem && !account.ended && "You are still signed in. "}
      {problem}
    </Text>
  )

  function screen() {
    if (step.at === "sign out")
      return (
        <>
          <Title>Sign out without saving?</Title>
          <Text>
            {goalCount(step.unsent)}{" "}
            {step.unsent === 1 ? "has changes" : "have changes"} that are only
            on this device. Signing out removes them for good.
          </Text>
          <Row>
            <Button onClick={back}>Stay signed in</Button>
            <Button variant="outline" onClick={() => leave(true)}>
              {isBusy ? "Signing out…" : "Sign out anyway"}
            </Button>
          </Row>
          {notSignedOut}
        </>
      )

    if (step.at === "delete")
      return (
        <>
          <Title>Delete your account?</Title>
          <Text>
            This deletes {account.email} and all your goals, on every device.
            You can&apos;t undo it.
          </Text>
          <Row>
            <Button onClick={back}>Keep my account</Button>
            <Button variant="destructive" onClick={remove}>
              {isBusy ? "Deleting…" : "Delete everything"}
            </Button>
          </Row>
          {whatWentWrong}
        </>
      )

    if (step.at === "again")
      return (
        <>
          <Title>Is it you?</Title>
          <Text>
            You signed in a while ago. Sign in again, and then you can delete
            your account.
          </Text>
          <AppleButton to="delete" />
          <Row>
            <Button variant="outline" onClick={sendCode}>
              {isBusy ? "Sending…" : "Send me a code"}
            </Button>
            <Button variant="link" onClick={back}>
              Keep my account
            </Button>
          </Row>
          {whatWentWrong}
        </>
      )

    if (step.at === "code")
      return (
        <>
          <Title>Is it you?</Title>
          <Text>
            You signed in a while ago. Enter a new code, and your account and
            all your goals are deleted.
          </Text>
          <CodeForm
            email={account.email}
            button="Delete everything"
            destructive
            onCode={(code) => removeAccountWithCode(account, code)}
            back="Keep my account"
            onBack={back}
          />
        </>
      )

    if (step.at === "remove")
      return (
        <>
          <Title>Remove these goals from this device?</Title>
          <Text>
            {step.unsent
              ? `${goalCount(step.unsent)} of ${step.who.email} ${step.unsent === 1 ? "has changes" : "have changes"} that are only here. Removing them can't be undone.`
              : `The account of ${step.who.email} has them all. They stay there.`}
          </Text>
          <Row>
            <Button onClick={back}>Keep them</Button>
            <Button
              variant="outline"
              onClick={() => {
                forgetParked(step.who)
                back()
              }}
            >
              Remove them
            </Button>
          </Row>
        </>
      )

    return (
      <>
        <Title>Your account</Title>
        <Text>
          {account.ended
            ? `You were signed in as ${account.email}.`
            : `You are signed in as ${account.email}.`}{" "}
          Your goals are the same on every device where you sign in.
        </Text>
        <Row>
          {account.ended && <Button onClick={openSignIn}>Sign in again</Button>}
          <Button variant="outline" onClick={() => leave(false)}>
            {isBusy ? "Signing out…" : "Sign out"}
          </Button>
          <Button variant="link" onClick={() => go({ at: "delete" })}>
            Delete account
          </Button>
        </Row>
        {notSignedOut}
        <Text dim>Signing out removes your goals from this device.</Text>
        {parked.length > 0 && (
          <>
            <Subtitle>Also on this device</Subtitle>
            <Text dim>
              Goals of others who signed in here before. They go on when that
              person signs in again.
            </Text>
            <List>
              {parked.map((who) => (
                <ListRow key={who.id} text={who.email}>
                  <Button
                    variant="link"
                    onClick={() =>
                      go({ at: "remove", who, unsent: unsentOf(who) })
                    }
                  >
                    Remove
                  </Button>
                </ListRow>
              ))}
            </List>
          </>
        )}
      </>
    )
  }

  // Nothing of one step lives on in the next: a second press on "Sign out" must not hit "Sign out anyway".
  return <Fragment key={step.at}>{screen()}</Fragment>
}
