import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { safeNextPath } from '@/lib/auth/safe-next-path'
import { MCP_OAUTH_AUTHORIZE_PATH } from '@/lib/mcp/oauth/constants'
import { authorizeRedirect } from '@/lib/mcp/oauth/authorize'
import { type ConsentPayload, readConsent } from '@/lib/mcp/oauth/crypto'
import { grantedMediaScopes } from '@/lib/mcp/oauth/scopes'
import { mcpIssuer } from '@/lib/mcp/oauth/metadata'
import { insertAuthorizationCode } from '@/lib/mcp/oauth/store'
import { requestOrigin } from '@/lib/net/request-origin'
import { forbidExternalUser } from '@/lib/workspace/mc-capability-gates'

export const dynamic = 'force-dynamic'

const SEE_OTHER = 303

function authorizeNext(payload: ConsentPayload): string {
  const params = new URLSearchParams({
    response_type: 'code',
    client_id: payload.clientId,
    redirect_uri: payload.redirectUri,
    code_challenge: payload.codeChallenge,
    code_challenge_method: 'S256',
    scope: payload.scopes.join(' '),
    resource: payload.resource,
  })
  if (payload.state) params.set('state', payload.state)
  return `${MCP_OAUTH_AUTHORIZE_PATH}?${params.toString()}`
}

export async function POST(request: Request) {
  const origin = requestOrigin(request)
  const form = await request.formData()
  const decision = form.get('decision')
  const payload = readConsent(typeof form.get('payload') === 'string' ? String(form.get('payload')) : null)
  if (!payload) {
    return new NextResponse('This sign-in request expired. Add the connector again.', { status: 400 })
  }

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) {
    const next = safeNextPath(authorizeNext(payload))
    return NextResponse.redirect(new URL(`/auth/login?next=${encodeURIComponent(next)}`, origin), SEE_OTHER)
  }

  if (decision !== 'allow') {
    return NextResponse.redirect(authorizeRedirect(payload.redirectUri, {
      error: 'access_denied',
      error_description: 'The user denied the request',
      state: payload.state,
      iss: mcpIssuer(origin),
    }), SEE_OTHER)
  }

  const externalDenial = await forbidExternalUser(user.id, 'own_account')
  if (externalDenial) return externalDenial

  const scopes = grantedMediaScopes(payload.scopes, form.get('create_media') === 'yes')
  if (!scopes) {
    return new NextResponse('This sign-in request expired. Add the connector again.', { status: 400 })
  }

  const code = await insertAuthorizationCode({
    clientId: payload.clientId,
    publisherId: user.id,
    scopes,
    redirectUri: payload.redirectUri,
    codeChallenge: payload.codeChallenge,
    resource: payload.resource,
  })

  return NextResponse.redirect(authorizeRedirect(payload.redirectUri, {
    code,
    state: payload.state,
    iss: mcpIssuer(origin),
  }), SEE_OTHER)
}
