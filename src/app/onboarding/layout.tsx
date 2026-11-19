import type { Metadata } from 'next'
import type { ReactNode } from 'react'
import { AdSignupClaim } from '@/components/analytics/AdSignupClaim'

// ENG-1461: onboarding is for signed-in accounts only, so it stays out of search.
export const metadata: Metadata = { robots: { index: false, follow: false } }

export default function OnboardingLayout({ children }: { children: ReactNode }) {
  // ENG-2212: a new account lands here first, so a ChatGPT ad click is claimed here too.
  return (
    <>
      {children}
      <AdSignupClaim />
    </>
  )
}
