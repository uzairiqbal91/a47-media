import { DEFAULT_DASHBOARD_ROUTE } from '@/lib/dashboard/routes'

/**
 * Routes accessible to non-whitelisted (gated) users.
 * All other /dashboard/* routes are blocked for users with full_platform_access = false.
 */
export const ALLOWED_ROUTES_FOR_GATED_USERS = [
  DEFAULT_DASHBOARD_ROUTE,
  '/dashboard/ai-videos',
  '/dashboard/ai-avatars',
  '/dashboard/ai-images',
  '/dashboard/ai-voice',
  '/dashboard/library',
  '/dashboard/story-studio',
  '/dashboard/reels',
  '/dashboard/settings',
  '/dashboard/help',
  // One-off exception: a single shared article detail page. `/dashboard/articles`
  // as a whole stays gated — only this exact news_id is reachable. Matching is
  // exact-path (see DashboardRouteGuard), so no other article slips through.
  '/dashboard/articles/b16deb59-2f3f-a4b8-a269-3600530696b6',
]
