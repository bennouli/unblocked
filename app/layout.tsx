import type { Metadata, Viewport } from "next"
import { Atkinson_Hyperlegible } from "next/font/google"

import { RegisterServiceWorker } from "@/components/RegisterServiceWorker"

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
  // The name under the icon on an iPhone's home screen.
  appleWebApp: { title: "Unblocked" },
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
