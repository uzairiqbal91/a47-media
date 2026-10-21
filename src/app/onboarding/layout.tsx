import type { Metadata } from 'next'
import type { ReactNode } from 'react'

// ENG-1461: onboarding is for signed-in accounts only, so it stays out of search.
export const metadata: Metadata = { robots: { index: false, follow: false } }

export default function OnboardingLayout({ children }: { children: ReactNode }) {
  return children
}
