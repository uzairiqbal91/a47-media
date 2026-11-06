import type { Metadata } from 'next'
import type { ReactNode } from 'react'

// ENG-1461: sign-in, sign-up and the reset flow stay out of search. The pages say noindex themselves;
// robots.txt must not block `/auth`, or Google never reads the tag and the URL stays indexed from links.
export const metadata: Metadata = { robots: { index: false, follow: false } }

/** Adds no markup: it only carries the noindex metadata for the auth pages. */
export default function AuthRouteLayout({ children }: { children: ReactNode }) {
  return children
}
