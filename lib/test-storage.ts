// The browser's storage, in memory, with everything that can go wrong with it. For tests. Not part of the app.
import * as goalStorage from "./goal-storage"

/** What all tabs of one browser share. */
export function createTestBrowser() {
  const saved = new Map<string, string>()
  return {
    saved,
    /** Nothing more goes in. */
    full: false,
    /** Every access throws. */
    blocked: false,
  }
}
export type TestBrowser = ReturnType<typeof createTestBrowser>

/** One tab's access to it. After `writesLeft` more writes the tab is gone: nothing that it does counts any more. */
export function createTestTab(browser: TestBrowser) {
  const { saved } = browser
  const tab = { writesLeft: Infinity, changed: [] as string[] }
  const access = () => {
    if (browser.blocked) throw new Error("SecurityError")
  }
  const written = (key: string, write: () => void) => {
    access()
    if (tab.writesLeft <= 0) return
    write()
    tab.writesLeft--
    tab.changed.push(key)
  }
  const localStorage = {
    get length() {
      access()
      return saved.size
    },
    key: (i: number) => [...saved.keys()][i] ?? null,
    getItem: (key: string) => {
      access()
      return saved.get(key) ?? null
    },
    setItem: (key: string, value: string) =>
      written(key, () => {
        if (browser.full && value.length > (saved.get(key)?.length ?? -1))
          throw new Error("QuotaExceededError")
        saved.set(key, value)
      }),
    removeItem: (key: string) => {
      if (saved.has(key)) written(key, () => saved.delete(key))
      else access()
    },
  }
  return Object.assign(tab, {
    isGone: () => tab.writesLeft <= 0,
    /** lib/goal-storage.ts itself, in this tab. */
    storage: Object.fromEntries(
      Object.entries(goalStorage).map(([name, does]) => [
        name,
        (...args: never[]) => {
          Object.assign(globalThis, { localStorage })
          return (does as (...args: never[]) => unknown)(...args)
        },
      ])
    ) as typeof goalStorage,
  })
}
