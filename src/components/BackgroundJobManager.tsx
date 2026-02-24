'use client'

import { useBackgroundJobPoller } from '@/hooks/useBackgroundJobPoller'

/**
 * Invisible component that runs background job polling.
 * Mount in dashboard layout so polling persists across page navigations.
 */
export function BackgroundJobManager() {
  useBackgroundJobPoller()
  return null
}
