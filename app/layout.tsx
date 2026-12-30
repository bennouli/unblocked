import type { Metadata, Viewport } from "next"
import { Atkinson_Hyperlegible } from "next/font/google"

import { RegisterServiceWorker } from "@/components/RegisterServiceWorker"
import { STARTUP_IMAGES } from "@/lib/startup-images"

import "./globals.css"

const atkinson = Atkinson_Hyperlegible({
  variable: "--font-atkinson",
  weight: ["400", "700"],
  subsets: ["latin"],
})

export const metadata: Metadata = {
  title: "What's stopping me",
  description:
    "A blocker map for one goal at a time. Answer “What's stopping you?” until you reach steps you could do today, then start one while the rest is hidden.",
  appleWebApp: {
    // The name under the icon on an iPhone's home screen.
    title: "Unblocked",
    startupImage: STARTUP_IMAGES.map(({ url, media }) => ({ url, media })),
  },
  // Without it, iOS ignores the startup images. Next.js only writes the newer name, mobile-web-app-capable.
  other: { "apple-mobile-web-app-capable": "yes" },
}

// The title bar of the installed app: --background of globals.css.
export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#fff" },
    { media: "(prefers-color-scheme: dark)", color: "#121212" },
  ],
}

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${atkinson.variable} antialiased`}>
      <body>
        {children}
        <RegisterServiceWorker />
      </body>
    </html>
  )
}
