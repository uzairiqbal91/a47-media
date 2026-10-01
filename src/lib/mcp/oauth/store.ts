import { createServiceClient } from '@/lib/supabase/server'
import {
  AUTH_CODE_TTL_SECONDS,
  REFRESH_TOKEN_TTL_SECONDS,
} from '@/lib/mcp/oauth/constants'
import { randomToken, sha256Hex } from '@/lib/mcp/oauth/crypto'

export type McpOAuthClient = {
  clientId: string
  clientName: string
  redirectUris: string[]
  tokenEndpointAuthMethod: string
  clientSecretHash: string | null
  revokedAt: string | null
}

export type AuthorizationCodeRow = {
  clientId: string
  publisherId: string
  scopes: string[]
  redirectUri: string
  codeChallenge: string
  resource: string
}

export type RefreshTokenRow = {
  id: string
  clientId: string
  publisherId: string
  scopes: string[]
  resource: string
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value.filter((item): item is string => typeof item === 'string')
}

export async function insertClient(input: {
  clientName: string
  redirectUris: string[]
  tokenEndpointAuthMethod: string
  clientSecretHash: string | null
}): Promise<McpOAuthClient> {
  const supabase = await createServiceClient()
  const { data, error } = await supabase
    .from('mcp_oauth_clients')
    .insert({
      client_name: input.clientName,
      redirect_uris: input.redirectUris,
      token_endpoint_auth_method: input.tokenEndpointAuthMethod,
      client_secret_hash: input.clientSecretHash,
    })
    .select('client_id, client_name, redirect_uris, token_endpoint_auth_method, client_secret_hash, revoked_at')
    .maybeSingle()
  if (error || !data) throw new Error('mcp oauth client insert failed')
  return {
    clientId: data.client_id,
    clientName: data.client_name,
    redirectUris: asStringArray(data.redirect_uris),
    tokenEndpointAuthMethod: data.token_endpoint_auth_method,
    clientSecretHash: data.client_secret_hash,
    revokedAt: data.revoked_at,
  }
}

export async function findClient(clientId: string): Promise<McpOAuthClient | null> {
  const supabase = await createServiceClient()
  const { data, error } = await supabase
    .from('mcp_oauth_clients')
    .select('client_id, client_name, redirect_uris, token_endpoint_auth_method, client_secret_hash, revoked_at')
    .eq('client_id', clientId)
    .maybeSingle()
  if (error || !data || data.revoked_at) return null
  return {
    clientId: data.client_id,
    clientName: data.client_name,
    redirectUris: asStringArray(data.redirect_uris),
    tokenEndpointAuthMethod: data.token_endpoint_auth_method,
    clientSecretHash: data.client_secret_hash,
    revokedAt: data.revoked_at,
  }
}

export async function insertAuthorizationCode(input: {
  clientId: string
  publisherId: string
  scopes: string[]
  redirectUri: string
  codeChallenge: string
  resource: string
}): Promise<string> {
  const code = randomToken()
  const supabase = await createServiceClient()
  const { error } = await supabase.from('mcp_oauth_authorization_codes').insert({
    code_hash: sha256Hex(code),
    client_id: input.clientId,
    publisher_id: input.publisherId,
    scopes: input.scopes,
    redirect_uri: input.redirectUri,
    code_challenge: input.codeChallenge,
    resource: input.resource,
    expires_at: new Date(Date.now() + AUTH_CODE_TTL_SECONDS * 1000).toISOString(),
  })
  if (error) throw new Error('mcp oauth code insert failed')
  return code
}

export async function consumeAuthorizationCode(code: string): Promise<AuthorizationCodeRow | null> {
  const supabase = await createServiceClient()
  const { data, error } = await supabase
    .from('mcp_oauth_authorization_codes')
    .update({ used_at: new Date().toISOString() })
    .eq('code_hash', sha256Hex(code))
    .is('used_at', null)
    .gt('expires_at', new Date().toISOString())
    .select('client_id, publisher_id, scopes, redirect_uri, code_challenge, resource')
    .maybeSingle()
  if (error || !data) return null
  return {
    clientId: data.client_id,
    publisherId: data.publisher_id,
    scopes: asStringArray(data.scopes),
    redirectUri: data.redirect_uri,
    codeChallenge: data.code_challenge,
    resource: data.resource,
  }
}

export async function insertRefreshToken(input: {
  clientId: string
  publisherId: string
  scopes: string[]
  resource: string
}): Promise<string> {
  const token = randomToken()
  const supabase = await createServiceClient()
  const { error } = await supabase.from('mcp_oauth_refresh_tokens').insert({
    token_hash: sha256Hex(token),
    client_id: input.clientId,
    publisher_id: input.publisherId,
    scopes: input.scopes,
    resource: input.resource,
    expires_at: new Date(Date.now() + REFRESH_TOKEN_TTL_SECONDS * 1000).toISOString(),
  })
  if (error) throw new Error('mcp oauth refresh insert failed')
  return token
}

export async function rotateRefreshToken(refreshToken: string): Promise<RefreshTokenRow | null> {
  const supabase = await createServiceClient()
  const now = new Date().toISOString()
  const { data, error } = await supabase
    .from('mcp_oauth_refresh_tokens')
    .update({ revoked_at: now })
    .eq('token_hash', sha256Hex(refreshToken))
    .is('revoked_at', null)
    .gt('expires_at', now)
    .select('id, client_id, publisher_id, scopes, resource')
    .maybeSingle()
  if (error || !data) return null
  return {
    id: data.id,
    clientId: data.client_id,
    publisherId: data.publisher_id,
    scopes: asStringArray(data.scopes),
    resource: data.resource,
  }
}
