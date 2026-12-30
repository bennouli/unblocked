import type { NextConfig } from "next"
import { PHASE_DEVELOPMENT_SERVER } from "next/constants"

const shared: NextConfig = {
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
}

export default function config(phase: string): NextConfig {
  // A static export can't have rewrites. There the Worker answers /api itself (wrangler.jsonc, which has the port too).
  if (phase === PHASE_DEVELOPMENT_SERVER)
    return {
      ...shared,
      rewrites: async () => [
        {
          source: "/api/:path*",
          destination: "http://127.0.0.1:8787/api/:path*",
        },
      ],
    }
  return { ...shared, output: "export" }
}
