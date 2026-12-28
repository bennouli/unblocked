"use client"

import { useEffect } from "react"

/** Makes the app open without a network. Only in production: `next dev` replaces its files all the time. */
export function RegisterServiceWorker() {
  useEffect(() => {
    if (process.env.NODE_ENV !== "production") return
    // Missing on plain http, except on localhost.
    if (!("serviceWorker" in navigator)) return
    navigator.serviceWorker
      .register(new URL("../lib/service-worker.js", import.meta.url), {
        scope: "/",
        updateViaCache: "none",
      })
      .catch((error) => console.error("No offline support:", error))
  }, [])
  return null
}
