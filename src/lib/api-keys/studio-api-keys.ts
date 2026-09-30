import { createHash, randomBytes } from 'node:crypto'
import {
  STUDIO_API_KEY_DISPLAY_PREFIX_LENGTH,
  STUDIO_API_KEY_PREFIX,
  STUDIO_API_KEY_SCOPES,
  type StudioApiKeyPublic,
} from '@/lib/api-keys/types'

export { STUDIO_API_KEY_SCOPES }

export function generateStudioApiKey(): { rawKey: string; prefix: string; keyHash: string } {
  const rawKey = `${STUDIO_API_KEY_PREFIX}${randomBytes(32).toString('base64url')}`
  return {
    rawKey,
    prefix: rawKey.slice(0, STUDIO_API_KEY_DISPLAY_PREFIX_LENGTH),
    keyHash: createHash('sha256').update(rawKey, 'utf8').digest('hex'),
  }
}

export function publicApiKeyRow(row: StudioApiKeyPublic): StudioApiKeyPublic {
  return {
    id: row.id,
    name: row.name,
    prefix: row.prefix,
    scopes: row.scopes,
    last_used_at: row.last_used_at,
    created_at: row.created_at,
    revoked_at: row.revoked_at,
  }
}
