'use client'

import { useEffect } from 'react'
import { identifyUser } from '@/lib/analytics/gtag'
import { AdSignupClaim } from './AdSignupClaim'

/**
 * Rendered by the logged-in layouts, which already know the user and the staff flag. Runs before
 * the root layout's tag script is injected, so the first page_view of a session carries both.
 */
export function AnalyticsIdentity({
  userId,
  isStaff,
  plan = null,
  freeUsageBlocked = false,
}: {
  userId: string
  isStaff: boolean
  /** ENG-2252: the usage plan (free, editor, none…), so GA can split the journey by plan. */
  plan?: string | null
  freeUsageBlocked?: boolean
}) {
  useEffect(() => {
    identifyUser(userId, isStaff, { plan, freeUsageBlocked })
  }, [userId, isStaff, plan, freeUsageBlocked])

  // ENG-2212: every signed-in layout renders this, so it is also where a ChatGPT ad click is claimed.
  return <AdSignupClaim />
}
