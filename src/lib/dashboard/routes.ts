export const DEFAULT_DASHBOARD_ROUTE = '/dashboard'

export const CREATOR_ROUTE_PREFIXES = [
  '/dashboard/create',
  '/dashboard/ai-images',
  '/dashboard/ai-videos',
  '/dashboard/power-studio',
  '/dashboard/ai-voice',
  '/dashboard/ai-audio',
] as const

export function isCreateRoute(pathname: string | null): boolean {
  return Boolean(pathname && CREATOR_ROUTE_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
  ))
}

/** Home is a prefix of every other dashboard URL, so it must match exactly. */
export function isDashboardRouteActive(pathname: string | null, href: string): boolean {
  if (!pathname) return false
  if (href === DEFAULT_DASHBOARD_ROUTE) return pathname === href
  if (isCreateRoute(href)) return isCreateRoute(pathname)
  return pathname === href || pathname.startsWith(`${href}/`)
}
