import type { Metadata } from 'next'
import type { ReactNode } from 'react'
import { isCreatorNewDirectionEnabled } from '@/lib/dashboard/creator-new-direction'
import { NewDirectionProvider } from '@/lib/dashboard/new-direction-context'

// ENG-1461: sign-in, sign-up and the reset flow stay out of search. robots.txt only stops the crawl;
// a blocked URL can still be indexed from links, so the pages say noindex themselves.
export const metadata: Metadata = { robots: { index: false, follow: false } }

/** Adds no markup: it only tells the (client) auth pages whether the A47 look is on. */
export default function AuthRouteLayout({ children }: { children: ReactNode }) {
  return <NewDirectionProvider value={isCreatorNewDirectionEnabled()}>{children}</NewDirectionProvider>
}
