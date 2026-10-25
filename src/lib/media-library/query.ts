import { mediaTypes, type MediaLibraryCursor, type MediaLibraryFilters, type MediaType, type SocialLibraryFilter } from './types'

const MAX_CURSOR_BYTES = 4096
const LIBRARY_TIMESTAMP = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?)(Z|[+-]\d{2}:\d{2})$/
const LIBRARY_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

export const isLibraryItemId = (value: string) => LIBRARY_UUID.test(value)

export function canonicalizeLibraryTimestamp(value: string): string | null {
  const match = LIBRARY_TIMESTAMP.exec(value)
  if (!match) return null
  const [, instant, offset] = match
  if (offset === 'Z' || offset === '+00:00' || offset === '-00:00') {
    const canonical = `${instant}Z`
    return Number.isNaN(Date.parse(canonical)) ? null : canonical
  }
  const parsed = Date.parse(value)
  if (Number.isNaN(parsed)) return null
  return new Date(parsed).toISOString()
}

export function parseMediaLibraryFilters(params: URLSearchParams): MediaLibraryFilters {
  const rawType = params.get('type') ?? 'all'; const type = mediaTypes.includes(rawType as MediaType) ? rawType as MediaType : rawType === 'all' ? 'all' : 'all'
  const sort = params.get('sort') === 'oldest' ? 'oldest' : 'newest'; const favorite = params.get('favorite') === 'true'
  const query = (params.get('query') ?? '').trim().slice(0, 120); const requested = Number(params.get('limit') ?? 30)
  const limit = Number.isFinite(requested) ? Math.min(60, Math.max(1, Math.floor(requested))) : 30
  const rawSocial = params.get('social')
  const social: SocialLibraryFilter = rawSocial === 'posted' || rawSocial === 'not-posted' || rawSocial === 'drafts' ? rawSocial : 'all'
  const fingerprint = JSON.stringify({ type, favorite, query: query.toLowerCase(), sort, ...(social !== 'all' ? { social } : {}) })
  return { type, favorite, query, sort, social, limit, fingerprint }
}
export const encodeCursor = (cursor: MediaLibraryCursor) => Buffer.from(JSON.stringify(cursor)).toString('base64url')
export const hasLibraryContinuation = ({ sourceHasMore, emitted, unEmittedMatches }: { sourceHasMore: boolean; emitted: number; unEmittedMatches: number }) => sourceHasMore || unEmittedMatches > emitted
export function decodeCursor(value: string | null, fingerprint: string): MediaLibraryCursor | null {
  if (!value || value.length > MAX_CURSOR_BYTES) return value ? null : { v: 1, positions: {}, fingerprint }
  try { const parsed = JSON.parse(Buffer.from(value, 'base64url').toString('utf8')) as MediaLibraryCursor
    if (parsed.v !== 1 || parsed.fingerprint !== fingerprint || !parsed.positions || typeof parsed.positions !== 'object') return null
    const positions: MediaLibraryCursor['positions'] = {}
    for (const [type, position] of Object.entries(parsed.positions)) {
      if (!mediaTypes.includes(type as MediaType) || !position || typeof position.createdAt !== 'string' || typeof position.id !== 'string') return null
      const createdAt = canonicalizeLibraryTimestamp(position.createdAt)
      if (!createdAt || !LIBRARY_UUID.test(position.id)) return null
      positions[type as MediaType] = { createdAt, id: position.id }
    }
    return { v: 1, positions, fingerprint: parsed.fingerprint }
  } catch { return null }
}
