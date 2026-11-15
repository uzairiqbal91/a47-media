import { checkDbRateLimit } from '@/lib/api/db-rate-limit'
import { corsEmpty, corsJson, oauthError } from '@/lib/mcp/oauth/http'
import { registerClient } from '@/lib/mcp/oauth/register'

export const dynamic = 'force-dynamic'

/**
 * ENG-1986: registration needs no sign-in, so it is rate limited per network address. Generous on
 * purpose: Claude's and ChatGPT's servers register for many people from shared addresses, so this
 * only stops a flood. The shared limiter fails open, so a limiter outage never blocks connecting.
 */
export const REGISTER_RATE_LIMITS = [
  { windowSeconds: 60, max: 30 },
  { windowSeconds: 3600, max: 300 },
] as const

export function registerRateLimitKey(headers: Headers): string {
  const address = headers.get('x-forwarded-for')?.split(',')[0]?.trim() || headers.get('x-real-ip')?.trim() || 'unknown'
  return `mcp-oauth-register:${address}`
}

export function OPTIONS() {
  return corsEmpty()
}

export async function POST(request: Request) {
  const limit = await checkDbRateLimit(registerRateLimitKey(request.headers), [...REGISTER_RATE_LIMITS])
  if (!limit.allowed) {
    return corsJson(
      { error: 'temporarily_unavailable', error_description: 'Too many app registrations. Try again later.' },
      429,
      { 'Retry-After': String(limit.retryAfterSec) },
    )
  }
  let body: unknown
  try {
    body = await request.json()
  } catch {
    return oauthError('invalid_client_metadata', 'JSON body is required', 400)
  }
  if (!body || typeof body !== 'object') {
    return oauthError('invalid_client_metadata', 'JSON object is required', 400)
  }
  try {
    const result = await registerClient(body)
    if (!result.ok) return oauthError(result.error, result.errorDescription, result.status)
    return corsJson(result.body, 201)
  } catch {
    console.error('[oauth/mcp/register] failed')
    return oauthError('server_error', 'registration failed', 500)
  }
}
