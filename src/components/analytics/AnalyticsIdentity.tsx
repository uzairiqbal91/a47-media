'use client'

import { useEffect } from 'react'
import { identifyUser } from '@/lib/analytics/gtag'
import { AdSignupClaim } from './AdSignupClaim'

/**
 * Rendered by the logged-in layouts, which already know the user and the staff flag. Runs before
 * the root layout's tag script is injected, so the first page_view of a session carries both.
 */
export function AnalyticsIdentity({ userId, isStaff }: { userId: string; isStaff: boolean }) {
  useEffect(() => {
    identifyUser(userId, isStaff)
  }, [userId, isStaff])

  // ENG-2212: every signed-in layout renders this, so it is also where a ChatGPT ad click is claimed.
  return <AdSignupClaim />
}
