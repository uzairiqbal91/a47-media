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
  /** ENG-1986: the sign-in this token belongs to. A token from before families is its own family. */
  familyId: string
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
  /** ENG-1986: a new id for a fresh sign-in; the old token's family on a refresh. */
  familyId: string
}): Promise<string> {
  const token = randomToken()
  const supabase = await createServiceClient()
  const { error } = await supabase.from('mcp_oauth_refresh_tokens').insert({
    token_hash: sha256Hex(token),
    client_id: input.clientId,
    publisher_id: input.publisherId,
    scopes: input.scopes,
    resource: input.resource,
    family_id: input.familyId,
    expires_at: new Date(Date.now() + REFRESH_TOKEN_TTL_SECONDS * 1000).toISOString(),
  })
  if (error) throw new Error('mcp oauth refresh insert failed')
  return token
}

/** ENG-1986: a refresh token as stored, used or not, so the token route can check it before rotating. */
export type StoredRefreshToken = {
  id: string
  clientId: string
  publisherId: string
  revokedAt: string | null
  expiresAt: string
  /** The sign-in this token belongs to; its own id for a token from before families. */
  familyId: string
}

export async function findRefreshToken(refreshToken: string): Promise<StoredRefreshToken | null> {
  const supabase = await createServiceClient()
  const { data, error } = await supabase
    .from('mcp_oauth_refresh_tokens')
    .select('id, client_id, publisher_id, revoked_at, expires_at, family_id')
    .eq('token_hash', sha256Hex(refreshToken))
    .maybeSingle()
  if (error || !data) return null
  return {
    id: data.id,
    clientId: data.client_id,
    publisherId: data.publisher_id,
    revokedAt: data.revoked_at,
    expiresAt: data.expires_at,
    familyId: data.family_id ?? data.id,
  }
}

/**
 * ENG-1986: end ONE sign-in (a token family) after a stolen copy of one of its tokens came back.
 * The person's other sign-ins of the same app, and a fresh sign-in after this, are untouched, so an
 * old stolen token can't keep disconnecting them. A token from before families is matched by id.
 */
export async function revokeRefreshFamily(familyId: string): Promise<number> {
  const supabase = await createServiceClient()
  const { data, error } = await supabase
    .from('mcp_oauth_refresh_tokens')
    .update({ revoked_at: new Date().toISOString() })
    .or(`family_id.eq.${familyId},id.eq.${familyId}`)
    .is('revoked_at', null)
    .select('id')
  if (error) throw new Error('mcp oauth family revoke failed')
  return (data ?? []).length
}

/**
 * ENG-1986: end one app's access for one person. Every live refresh token that app holds for them is
 * revoked, so its next refresh fails; an access token it already has runs out within the hour.
 * Other people using the same app, and this person's other apps, are untouched. Returns how many.
 */
export async function revokeAppForPublisher(publisherId: string, clientId: string): Promise<number> {
  const supabase = await createServiceClient()
  const { data, error } = await supabase
    .from('mcp_oauth_refresh_tokens')
    .update({ revoked_at: new Date().toISOString() })
    .eq('publisher_id', publisherId)
    .eq('client_id', clientId)
    .is('revoked_at', null)
    .select('id')
  if (error) throw new Error('mcp oauth revoke failed')
  return (data ?? []).length
}

/** ENG-1986: one app connected to this person's account, for Settings › API & MCP. */
export type ConnectedApp = {
  clientId: string
  /** Who the app is, from where it sends people back (Claude, ChatGPT, Cursor…). Never the app's own claim. */
  label: string
  /** The name the app gave itself when it registered. Unverified; shown small. */
  claimedName: string
  connectedAt: string
  lastSignInAt: string
}

/** Apps holding a live refresh token for this person, newest sign-in first. */
export async function listConnectedApps(
  publisherId: string,
  labelFor: (redirectUris: string[]) => string,
): Promise<ConnectedApp[]> {
  const supabase = await createServiceClient()
  const now = new Date().toISOString()
  const { data: tokens, error } = await supabase
    .from('mcp_oauth_refresh_tokens')
    .select('id, client_id, created_at, family_id')
    .eq('publisher_id', publisherId)
    .is('revoked_at', null)
    .gt('expires_at', now)
  if (error) throw new Error('mcp oauth connected apps read failed')
  const live = (tokens ?? []) as Array<{ id: string; client_id: string; created_at: string; family_id: string | null }>
  if (live.length === 0) return []

  // Each refresh replaces the token, so a live token's own date is the LAST sign-in. "Connected" is
  // the first token of its sign-in (family). A token from before families falls back to its own date.
  const families = [...new Set(live.map((row) => row.family_id).filter((id): id is string => Boolean(id)))]
  const firstOfFamily = new Map<string, string>()
  if (families.length > 0) {
    const { data: history, error: historyError } = await supabase
      .from('mcp_oauth_refresh_tokens')
      .select('family_id, created_at')
      .eq('publisher_id', publisherId)
      .in('family_id', families)
    if (historyError) throw new Error('mcp oauth connected apps read failed')
    for (const row of (history ?? []) as Array<{ family_id: string; created_at: string }>) {
      const seen = firstOfFamily.get(row.family_id)
      if (!seen || row.created_at < seen) firstOfFamily.set(row.family_id, row.created_at)
    }
  }

  const byClient = new Map<string, { first: string; last: string }>()
  for (const row of live) {
    const connected = (row.family_id && firstOfFamily.get(row.family_id)) || row.created_at
    const seen = byClient.get(row.client_id)
    if (!seen) byClient.set(row.client_id, { first: connected, last: row.created_at })
    else {
      if (connected < seen.first) seen.first = connected
      if (row.created_at > seen.last) seen.last = row.created_at
    }
  }
  const { data: clients, error: clientError } = await supabase
    .from('mcp_oauth_clients')
    .select('client_id, client_name, redirect_uris')
    .in('client_id', [...byClient.keys()])
  if (clientError) throw new Error('mcp oauth connected apps read failed')
  const clientRows = (clients ?? []) as Array<{ client_id: string; client_name: string | null; redirect_uris: unknown }>
  return clientRows
    .map((client) => {
      const seen = byClient.get(client.client_id)!
      return {
        clientId: client.client_id,
        label: labelFor(asStringArray(client.redirect_uris)),
        claimedName: client.client_name ?? '',
        connectedAt: seen.first,
        lastSignInAt: seen.last,
      }
    })
    .sort((a, b) => b.lastSignInAt.localeCompare(a.lastSignInAt))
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
    .select('id, client_id, publisher_id, scopes, resource, family_id')
    .maybeSingle()
  if (error || !data) return null
  return {
    id: data.id,
    clientId: data.client_id,
    publisherId: data.publisher_id,
    scopes: asStringArray(data.scopes),
    resource: data.resource,
    familyId: data.family_id ?? data.id,
  }
}
