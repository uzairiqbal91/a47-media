import type { Metadata, Viewport } from 'next'
import { Analytics } from '@vercel/analytics/next'
import { GoogleAnalytics } from '@/components/analytics/GoogleAnalytics'
import { fraunces, inter, newsreader } from './fonts'
import { isCreatorNewDirectionEnabled } from '@/lib/dashboard/creator-new-direction'
import { THEME_COLOR } from '@/lib/constants/theme-color'
import { SITE_DESCRIPTION, SITE_OG_IMAGE, SITE_TITLE, SITE_URL } from '@/lib/seo/site'
// Generated from tokens/a47.tokens.json (ENG-1459). Loaded before globals.css, which still holds the legacy editorial tokens.
import '@/styles/tokens.css'
import './globals.css'

// Fallback for every route without its own metadata (the app, auth, onboarding). The homepage and the
// site pages set their own; all of them share src/lib/seo/site.ts.
export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: SITE_TITLE,
  description: SITE_DESCRIPTION,
  authors: [{ name: 'A47 Media' }],
  openGraph: {
    title: SITE_TITLE,
    description: SITE_DESCRIPTION,
    type: 'website',
    locale: 'en_US',
    siteName: 'A47 Media',
    images: [SITE_OG_IMAGE],
  },
  twitter: {
    card: 'summary_large_image',
    title: SITE_TITLE,
    description: SITE_DESCRIPTION,
    images: [SITE_OG_IMAGE.url],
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
