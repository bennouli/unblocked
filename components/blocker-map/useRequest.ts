import { useRef, useState } from "react"

import type { Problem } from "@/lib/server"

import { problemText } from "./texts"

/** One request at a time, whether it is on its way, and what went wrong with the last one. */
export function useRequest() {
  const [isBusy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string>()
  // A second click comes before the next render.
  const busy = useRef(false)

  /** Tells what went wrong, or does `next`. */
  async function run<T extends object>(
    request: () => Promise<Problem | T | null>,
    next: (result: T | null) => void = () => {}
  ) {
    if (busy.current) return
    busy.current = true
    setBusy(true)
    setProblem(undefined)
    const result = await request()
    busy.current = false
    setBusy(false)
    if (result && "why" in result) setProblem(problemText(result))
    else next(result as T | null)
  }

  return { isBusy, problem, setProblem, run }
}
