import type { ComponentType } from "react"

/** Gives a screen the margins and the width that BlockerMap gives it. */
export const inPage = (Story: ComponentType) => (
  <main className="mx-auto max-w-[1100px] p-4">
    <Story />
  </main>
)
