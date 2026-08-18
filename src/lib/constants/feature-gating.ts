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
]
