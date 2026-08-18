'use client'

import { usePathname, useRouter } from 'next/navigation'
import { useEffect } from 'react'
import { ALLOWED_ROUTES_FOR_GATED_USERS } from '@/lib/constants/feature-gating'
import { DEFAULT_DASHBOARD_ROUTE } from '@/lib/dashboard/routes'

interface DashboardRouteGuardProps {
  isUnlocked: boolean
}

/**
 * Client-side route guard that redirects non-whitelisted users
 * away from gated routes to the default dashboard route.
 */
export function DashboardRouteGuard({ isUnlocked }: DashboardRouteGuardProps) {
  const pathname = usePathname()
  const router = useRouter()

  useEffect(() => {
    if (isUnlocked) return

    const isAllowed = ALLOWED_ROUTES_FOR_GATED_USERS.some(
      (route) => pathname === route || (
        route !== DEFAULT_DASHBOARD_ROUTE && pathname.startsWith(`${route}/`)
      )
    )

    if (!isAllowed) {
      router.replace(DEFAULT_DASHBOARD_ROUTE)
    }
  }, [pathname, isUnlocked, router])

  return null
}
