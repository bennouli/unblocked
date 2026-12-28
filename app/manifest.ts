import type { MetadataRoute } from "next"

// A static export needs it said.
export const dynamic = "force-static"

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "Unblocked",
    short_name: "Unblocked",
    description: "A blocker map for one goal at a time.",
    lang: "en",
    start_url: "/",
    display: "standalone",
    // The light theme: a manifest takes one color. app/layout.tsx sets the color of the title bar per theme.
    background_color: "#ffffff",
    theme_color: "#ffffff",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
      {
        src: "/icon-maskable-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
    ],
  }
}
