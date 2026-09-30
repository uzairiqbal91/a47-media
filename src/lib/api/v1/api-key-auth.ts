import { createHash, timingSafeEqual } from 'node:crypto'
import { createServiceClient } from '@/lib/supabase/server'

export const MEDIA_READ_SCOPE = 'media:read'
export const MEDIA_WRITE_SCOPE = 'media:write'

export type PersonalApiKey = {
  publisherId: string
  scopes: string[]
  keyHash: string
}

function sha256Hex(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}

/** The shared machine secret is not a personal key, even if someone sends it as Bearer. */
function isMasterLensExportToken(token: string): boolean {
  const expected = process.env.MASTER_LENS_EXPORT_TOKEN
  if (!expected) return false
  const left = Buffer.from(token)
  const right = Buffer.from(expected)
  if (left.length !== right.length) return false
  return timingSafeEqual(left, right)
}

/**
 * Hash the Bearer token and look up a live `api_keys` row.
 * The MCP call has no Supabase session, so this uses the service role.
 * RLS would hide every row from an anonymous client.
 * The person is `publisher_id` on that row. A header or tool argument is never consulted.
 */
export async function authenticatePersonalApiKey(
  bearerToken: string | undefined,
): Promise<PersonalApiKey | null> {
  if (!bearerToken) return null
  if (isMasterLensExportToken(bearerToken)) return null

  const keyHash = sha256Hex(bearerToken)
  const supabase = await createServiceClient()
  const { data, error } = await supabase
    .from('api_keys')
    .select('publisher_id, scopes, revoked_at')
    .eq('key_hash', keyHash)
    .is('revoked_at', null)
    .maybeSingle()

  if (error || !data || data.revoked_at) {
    if (error) console.error('[api/mcp] api key lookup failed')
    return null
  }

  const scopes = data.scopes ?? []
  if (!scopes.includes(MEDIA_READ_SCOPE)) return null

  const { error: touchError } = await supabase.rpc('touch_api_key_last_used', {
    p_key_hash: keyHash,
  })
  if (touchError) console.error('[api/mcp] api key last-used update failed')

  return { publisherId: data.publisher_id, scopes, keyHash }
}
