import { useEffect, useState } from "react"

import { Button } from "@/components/ui/button"
import { signIn } from "@/lib/account"
import { askForCode, waysToSignIn } from "@/lib/server"

import { AppleButton } from "./AppleButton"
import { CodeForm } from "./CodeForm"
import { FieldForm } from "./FieldForm"
import { Row, Text, Title } from "./parts"
import { problemText } from "./texts"
import { useFocusOnChange } from "./useFocusOnChange"
import { useRequest } from "./useRequest"

/** An email address, then the code that was sent there. Or Apple, where the server has that. */
export function SignInScreen({
  again,
}: {
  /** The address of whoever was signed in until their session ended. */
  again?: string
}) {
  const [email, setEmail] = useState(again ?? "")
  const [step, setStep] = useState<"address" | "another" | "code">("address")
  // Without an answer the form stays: sending it will tell.
  const [ways, setWays] = useState({ email: true, apple: false })
  const isPossible = ways.email
  const { isBusy, problem, setProblem, run } = useRequest()
  useFocusOnChange(isPossible)

  const look = () => waysToSignIn().then((found) => found && setWays(found))
  useEffect(() => void look(), [])

  if (!isPossible)
    return (
      <>
        <Title>Sign in</Title>
        <Text>{problemText({ why: "unavailable" })}</Text>
        <Row>
          <Button variant="outline" onClick={look}>
            Try again
          </Button>
        </Row>
      </>
    )

  if (step === "code")
    return (
      <>
        <Title>Check your mail</Title>
        <CodeForm
          email={email}
          button="Sign in"
          onCode={(code) => signIn(email, code)}
          back="Use another address"
          onBack={() => setStep("another")}
        />
      </>
    )

  return (
    <>
      <Title>{again ? "Sign in again" : "Sign in"}</Title>
      <Text>
        {again
          ? `Sign in as ${again} and everything goes on as before. With another address you get to that account, and the goals of this one wait on this device.`
          : "Your goals are kept in your account and are the same on all your devices. If you're new here, this makes you one."}
      </Text>
      <FieldForm
        label="Email address"
        problem={problem}
        button={isBusy ? "Sending…" : "Send me a code"}
        // The browser leaves out the spaces around it.
        type="email"
        autoComplete="email"
        placeholder="you@example.com"
        // They came back to change it.
        autoFocus={step === "another"}
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        onSend={() =>
          email
            ? run(
                () => askForCode(email),
                () => setStep("code")
              )
            : setProblem(problemText({ why: "not-an-address" }))
        }
      />
      <Text dim>You don&apos;t need a password.</Text>
      {ways.apple && <AppleButton to="sign-in" />}
    </>
  )
}
