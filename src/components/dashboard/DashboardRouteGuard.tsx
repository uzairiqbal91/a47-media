'use client'

import { usePathname, useRouter } from 'next/navigation'
import { useEffect } from 'react'
import { ALLOWED_ROUTES_FOR_GATED_USERS } from '@/lib/constants/feature-gating'

interface DashboardRouteGuardProps {
  isUnlocked: boolean
}

/**
 * Client-side route guard that redirects non-whitelisted users
 * away from gated routes to /dashboard/ai-videos.
 */
export function DashboardRouteGuard({ isUnlocked }: DashboardRouteGuardProps) {
  const pathname = usePathname()
  const router = useRouter()

  useEffect(() => {
    if (isUnlocked) return

    const isAllowed = ALLOWED_ROUTES_FOR_GATED_USERS.some(
      route => pathname === route || pathname.startsWith(route + '/')
    )

    if (!isAllowed) {
      router.replace('/dashboard/ai-videos')
    }
  }, [pathname, isUnlocked, router])

  return null
}
