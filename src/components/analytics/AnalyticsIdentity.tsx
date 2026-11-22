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
  plan,
  freeUsageBlocked,
}: {
  userId: string
  isStaff: boolean
  /**
   * ENG-2252: the usage plan (free, editor, none…) and whether the free-plan gate blocked the
   * account. Layouts that don't know them omit both, and GA keeps what it already has.
   */
  plan?: string | null
  freeUsageBlocked?: boolean
}) {
  const known = plan !== undefined && freeUsageBlocked !== undefined
  useEffect(() => {
    identifyUser(userId, isStaff, known ? { plan: plan ?? null, freeUsageBlocked: freeUsageBlocked === true } : undefined)
  }, [userId, isStaff, known, plan, freeUsageBlocked])

  // ENG-2212: every signed-in layout renders this, so it is also where a ChatGPT ad click is claimed.
  return <AdSignupClaim />
}
