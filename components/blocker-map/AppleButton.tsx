import { Button } from "@/components/ui/button"
import { goToApple } from "@/lib/account"
import type { AppleReturn } from "@/lib/address-bar"

import black from "./continue-with-apple-black.png"
import white from "./continue-with-apple-white.png"
import { Row, Text } from "./parts"
import { useRequest } from "./useRequest"

/**
 * Leaves for Apple, and comes back through lib/goal-store.ts. The button is a picture of Apple's: its rules allow only
 * black or white, and only its own logo. The pictures are from https://appleid.cdn-apple.com/appleid/button with height=46,
 * width=240, border_radius=4, type=continue, scale=3 and locale=en_GB, once for each colour.
 */
export function AppleButton({ to }: { to: AppleReturn["to"] }) {
  const { problem, run } = useRequest()
  return (
    <>
      <Row>
        <Button
          variant="ghost"
          className="min-h-0 border-0 p-0"
          onClick={() => run(() => goToApple(to))}
        >
          <picture>
            <source
              media="(prefers-color-scheme: dark)"
              srcSet={white.src}
              width={240}
              height={46}
            />
            <img
              src={black.src}
              width={240}
              height={46}
              alt="Continue with Apple"
            />
          </picture>
        </Button>
      </Row>
      <Text role="alert">{problem}</Text>
    </>
  )
}
