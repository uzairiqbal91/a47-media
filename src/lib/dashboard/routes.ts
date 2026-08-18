export const DEFAULT_DASHBOARD_ROUTE = '/dashboard'

/** Home is a prefix of every other dashboard URL, so it must match exactly. */
export function isDashboardRouteActive(pathname: string | null, href: string): boolean {
  if (!pathname) return false
  if (href === DEFAULT_DASHBOARD_ROUTE) return pathname === href
  return pathname === href || pathname.startsWith(`${href}/`)
}
