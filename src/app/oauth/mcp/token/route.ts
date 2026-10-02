import { corsEmpty, oauthError } from '@/lib/mcp/oauth/http'
import { issueTokens, parseTokenForm } from '@/lib/mcp/oauth/token'
import { requestOrigin } from '@/lib/net/request-origin'

export const dynamic = 'force-dynamic'

export function OPTIONS() {
  return corsEmpty()
}

export async function POST(request: Request) {
  const contentType = request.headers.get('content-type') ?? ''
  if (!contentType.includes('application/x-www-form-urlencoded')) {
    return oauthError('invalid_request', 'token requests must use application/x-www-form-urlencoded', 415)
  }
  const body = await request.formData()
  const params = new URLSearchParams()
  for (const [key, value] of body.entries()) {
    if (typeof value === 'string') params.set(key, value)
  }
  try {
    const result = await issueTokens(
      parseTokenForm(params, request.headers.get('authorization')),
      requestOrigin(request),
    )
    if ('error' in result) return oauthError(result.error, result.errorDescription, result.status)
    return Response.json(result, {
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Cache-Control': 'no-store',
        Pragma: 'no-cache',
      },
    })
  } catch {
    console.error('[oauth/mcp/token] failed')
    return oauthError('server_error', 'token request failed', 500)
  }
}
