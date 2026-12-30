import { useLayoutEffect, useRef } from "react"

/**
 * Puts the focus on the heading when one screen takes the place of another: the button that brought the user there is
 * gone, and without this so is their place on the page. Not at first, and not if something on the new screen has the
 * focus. While there is no screen yet, it is undefined.
 */
export function useFocusOnChange(screen: unknown) {
  const before = useRef(screen)
  useLayoutEffect(() => {
    const was = before.current
    before.current = screen
    if (was === undefined || was === screen) return
    if (!document.activeElement || document.activeElement === document.body)
      document.querySelector<HTMLElement>("main h1")?.focus()
  }, [screen])
}
