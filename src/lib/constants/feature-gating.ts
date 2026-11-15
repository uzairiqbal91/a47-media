import { CREATOR_ROUTE_PREFIXES, DEFAULT_DASHBOARD_ROUTE } from '@/lib/dashboard/routes'

/**
 * Routes accessible to non-whitelisted (gated) users.
 * All other /dashboard/* routes are blocked for users with full_platform_access = false.
 */
export const ALLOWED_ROUTES_FOR_GATED_USERS = [
  DEFAULT_DASHBOARD_ROUTE,
  ...CREATOR_ROUTE_PREFIXES,
  '/dashboard/library',
  '/dashboard/settings',
  '/dashboard/help',
  '/dashboard/showcase-review',
  // ENG-2108: a customer's brands made in chat (the page lists only their own).
  '/dashboard/brands',
]
