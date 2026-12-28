import { useState } from "react"

import { Button } from "@/components/ui/button"
import { askForCode, type Problem } from "@/lib/server"
import { CODE_LIMITS } from "@/worker/code-limits"

import { FieldForm } from "./FieldForm"
import { Row, Text } from "./parts"
import { useRequest } from "./useRequest"

/** The code from the mail, once it was sent. */
export function CodeForm({
  email,
  button,
  destructive,
  onCode,
  back,
  onBack,
}: {
  email: string
  button: string
  destructive?: boolean
  /** Uses the code, and says what went wrong. */
  onCode: (code: string) => Promise<Problem | null>
  back: string
  onBack: () => void
}) {
  const [code, setCode] = useState("")
  const [mails, setMails] = useState(1)
  const { isBusy, problem, setProblem, run } = useRequest()

  return (
    <>
      <Text role="status">
        We sent a {mails > 1 ? "new " : ""}code to {email}. It works for{" "}
        {CODE_LIMITS.validMinutes} minutes.
      </Text>
      <FieldForm
        // A new one for every mail takes the focus again.
        key={mails}
        label="Six-digit code"
        problem={problem}
        button={isBusy ? "One moment…" : button}
        destructive={destructive}
        inputMode="numeric"
        autoComplete="one-time-code"
        autoFocus
        value={code}
        // Pasted with the spaces or the words around it, too. Without a limit on the length, which would cut those off.
        onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
        onSend={() =>
          code.length === 6
            ? run(() => onCode(code))
            : setProblem("The code has six digits.")
        }
      />
      <Row>
        <Button
          variant="link"
          onClick={() =>
            run(
              () => askForCode(email),
              () => {
                setCode("")
                setMails(mails + 1)
              }
            )
          }
        >
          Send a new code
        </Button>
        <Button variant="link" onClick={onBack}>
          {back}
        </Button>
      </Row>
    </>
  )
}
