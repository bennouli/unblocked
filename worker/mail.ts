import { CODE_LIMITS } from "./code-limits"

const APP_NAME = "Unblocked"

/** How a code gets to its address. worker/site.ts decides it; there is no third way. */
export type CodeDelivery =
  { to: "mailbox"; through: SendEmail; from: string } | { to: "terminal" }

/**
 * The one place that mail is sent from, and the one place that writes a code to the log. The request has been answered by
 * then, so a mail that can't be sent is only logged, and only as far as is safe.
 */
export async function sendSignInCode(
  delivery: CodeDelivery,
  { email, code }: { email: string; code: string }
) {
  if (delivery.to === "terminal") {
    console.info(`Sign-in code for ${email}: ${code}`)
    return
  }
  try {
    await delivery.through.send({
      to: email,
      from: { name: APP_NAME, email: delivery.from },
      // With the code, so that a notification shows it.
      subject: `Your sign-in code for ${APP_NAME}: ${code}`,
      text: [
        `Your sign-in code for ${APP_NAME} is ${code}.`,
        `It is valid for ${CODE_LIMITS.validMinutes} minutes. If you did not ask for it, you can ignore this mail.`,
      ].join("\n\n"),
    })
  } catch (failure) {
    console.error(`Sending a sign-in code failed${nameOf(failure)}`)
  }
}

/**
 * The mail service's name for what went wrong, such as E_DAILY_LIMIT_EXCEEDED. Nothing else of a failure is logged: it
 * may repeat the address or the mail.
 */
function nameOf(failure: unknown) {
  const name = String((failure as { code?: unknown } | null)?.code)
  return /^E_[A-Z_]+$/.test(name) ? `: ${name}` : ""
}
