import { corsEmpty, corsJson, oauthError } from '@/lib/mcp/oauth/http'
import { registerClient } from '@/lib/mcp/oauth/register'

export const dynamic = 'force-dynamic'

export function OPTIONS() {
  return corsEmpty()
}

export async function POST(request: Request) {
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
