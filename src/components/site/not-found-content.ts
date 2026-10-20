import type { Metadata } from 'next'
import { DEFAULT_DASHBOARD_ROUTE } from '@/lib/dashboard/routes'

// The 404 in the landing look (ENG-1410, Fish's pick A, 20 Oct).
// Copy is Fish's, word for word.
export const NOT_FOUND_COPY = {
  headline: 'We can’t find the page.',
  body: 'The link may be old or mistyped.',
} as const

export type NotFoundAction = { label: string; href: string; primary: boolean }

// Signed out: one rust button home (Fish dropped Start For Free). Signed in: Home and Library.
export const NOT_FOUND_ACTIONS: { signedOut: NotFoundAction[]; signedIn: NotFoundAction[] } = {
  signedOut: [{ label: 'Back to home', href: '/', primary: true }],
  signedIn: [
    { label: 'Go to Home', href: DEFAULT_DASHBOARD_ROUTE, primary: true },
    { label: 'Open Library', href: '/dashboard/library', primary: false },
  ],
}

// Absolute title so a parent template cannot append a second "| A47 Media".
// googleBot is set too: the root layout's googlebot tag would otherwise tell
// Google to index this page even when the generic robots tag says noindex.
export const NOT_FOUND_METADATA: Metadata = {
  title: { absolute: 'Page not found | A47 Media' },
  robots: {
    index: false,
    follow: false,
    googleBot: { index: false, follow: false },
  },
}
