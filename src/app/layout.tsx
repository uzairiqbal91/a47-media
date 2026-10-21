import type { Metadata, Viewport } from 'next'
import { Analytics } from '@vercel/analytics/next'
import { GoogleAnalytics } from '@/components/analytics/GoogleAnalytics'
import { fraunces, inter, newsreader } from './fonts'
import { isCreatorNewDirectionEnabled } from '@/lib/dashboard/creator-new-direction'
import { THEME_COLOR } from '@/lib/constants/theme-color'
import './globals.css'

export const metadata: Metadata = {
  title: 'A47 Media — The agentic newsroom for digital publishers',
  description: 'A47 runs your newsroom on six AI agents — source to verified, on-brand, multi-format story at $0.20 each, with no editors in the loop.',
  keywords: 'agentic newsroom, AI newsroom, AI publishing, AI for media, vertical AI, news verification, AI fact-checking, multi-format publishing',
  authors: [{ name: 'A47 Media' }],
  openGraph: {
    title: 'A47 Media — The agentic newsroom for digital publishers',
    description: 'A47 runs your newsroom on six AI agents — source to verified, on-brand, multi-format story at $0.20 each, with no editors in the loop.',
    type: 'website',
    locale: 'en_US',
    siteName: 'A47 Media',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'A47 Media — The agentic newsroom for digital publishers',
    description: 'Six AI agents run your newsroom — source to verified, on-brand, multi-format story at $0.20 each.',
  },
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      'max-video-preview': -1,
      'max-image-preview': 'large',
      'max-snippet': -1,
    },
  },
}

/**
 * Next already emits `width=device-width, initial-scale=1` as its baseline, so this
 * export exists for the two things it does NOT emit: `viewport-fit=cover`, without
 * which `env(safe-area-inset-*)` resolves to 0 on a notched device and the bottom
 * tab bar sits under the home indicator, and the theme colour an installed launch
 * paints its system chrome with (matching the mobile header's ink bar).
 *
 * Deliberately no `maximumScale` / `userScalable: false` — blocking pinch-zoom
 * would defeat the accessibility intent behind the product's touch-target rule.
 */
export const viewport: Viewport = {
  viewportFit: 'cover',
  themeColor: THEME_COLOR,
}

export default function RootLayout({
  children,
}: {
  children: React.ReactNode
}) {
  // The dashboard boot script sets data-sidebar-collapsed on <html> before hydrate
  // when the nav is stored closed. Without this, React reports a mismatch and
  // the dev overlay covers the bottom of the rail.
  return (
    <html
      lang="en"
      suppressHydrationWarning
      className={`${newsreader.variable} ${inter.variable}${isCreatorNewDirectionEnabled() ? ` ${fraunces.variable} theme-a47` : ''}`}
    >
      <body className={`${inter.className} antialiased`}>
        {children}
        <Analytics />
        <GoogleAnalytics />
      </body>
    </html>
  )
}
