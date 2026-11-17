import { DEFAULT_DASHBOARD_ROUTE } from '@/lib/dashboard/routes'

export function safeNextPath(value: string | null | undefined): string {
  if (!value || value.includes('\\') || value.includes('#') || /%2f|%5c/i.test(value)) {
    return DEFAULT_DASHBOARD_ROUTE
  }
  try {
    const parsed = new URL(value, 'https://a47.local')
    if (parsed.origin !== 'https://a47.local') return DEFAULT_DASHBOARD_ROUTE
    const path = parsed.pathname
    if (path === '/oauth/mcp/authorize') return `${path}${parsed.search}`
    // The public Mission Control demo: sign-up / log-in from its popup come back with the popup open.
    if (path === '/mission-control/demo') return `${path}${parsed.search}`
    // About us "Create Video": sign up, then straight into Video Studio. Exact path, no query.
    if (path === '/dashboard/ai-videos') return path
    // The /mcp page's "Start free" (ENG-2143): sign up, then the Settings screen that connects Claude or ChatGPT.
    // Exact path; the only query kept is the API & MCP tab.
    if (path === '/dashboard/settings') return parsed.searchParams.get('tab') === 'api' ? `${path}?tab=api` : path
    if (path !== '/mission-control/preview' && !path.startsWith('/mission-control/preview/')) {
      return DEFAULT_DASHBOARD_ROUTE
    }
    return `${path}${parsed.search}`
  } catch {
    return DEFAULT_DASHBOARD_ROUTE
  }
}
