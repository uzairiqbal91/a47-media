/**
 * Studio API keys (ENG-369 Slice A). Same shapes as closed PR #990, so its routes drop in unchanged.
 * `api_keys` stores only the SHA-256 of the key; the browser sees the raw key once, at mint.
 */

export const STUDIO_API_KEY_PREFIX = 'a47_live_'
export const STUDIO_API_KEY_DISPLAY_PREFIX_LENGTH = 12
export const STUDIO_API_KEY_SCOPES = ['images:*', 'videos:*', 'credits:read'] as const

export type StudioApiKeyScope = (typeof STUDIO_API_KEY_SCOPES)[number]

/** A row as GET /api/api-keys returns it. No hash, no secret. */
export type StudioApiKeyPublic = {
  id: string
  name: string
  prefix: string
  scopes: string[]
  last_used_at: string | null
  created_at: string
  revoked_at: string | null
}

export type StudioApiKeyAuth = {
  keyId: string
  publisherId: string
  scopes: string[]
}
