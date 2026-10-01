import { getRequestHost } from '@/lib/net/request-host'

type HeaderBag = { get(name: string): string | null }

function originFromHeaders(headers: HeaderBag): string {
  const host = getRequestHost(headers)
  if (!host) return 'https://a47media.com'
  const forwarded = headers.get('x-forwarded-proto')?.split(',')[0]?.trim()
  const local = host.startsWith('localhost') || host.startsWith('127.0.0.1')
  const proto = forwarded || (local ? 'http' : 'https')
  return `${proto}://${host}`
}

/** Public origin of this request. Host-aware so staging and prod keep separate MCP resource URLs. */
export function requestOrigin(request: Request): string {
  return originFromHeaders(request.headers)
}

export function originFromHeaderList(headers: HeaderBag): string {
  return originFromHeaders(headers)
}
