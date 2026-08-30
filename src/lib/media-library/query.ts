import { mediaTypes, type MediaLibraryCursor, type MediaLibraryFilters, type MediaType } from './types'

const MAX_CURSOR_BYTES = 4096
export function parseMediaLibraryFilters(params: URLSearchParams): MediaLibraryFilters {
  const rawType = params.get('type') ?? 'all'; const type = mediaTypes.includes(rawType as MediaType) ? rawType as MediaType : rawType === 'all' ? 'all' : 'all'
  const sort = params.get('sort') === 'oldest' ? 'oldest' : 'newest'; const favorite = params.get('favorite') === 'true'
  const query = (params.get('query') ?? '').trim().slice(0, 120); const requested = Number(params.get('limit') ?? 30)
  const limit = Number.isFinite(requested) ? Math.min(60, Math.max(1, Math.floor(requested))) : 30
  const fingerprint = JSON.stringify({ type, favorite, query: query.toLowerCase(), sort })
  return { type, favorite, query, sort, limit, fingerprint }
}
export const encodeCursor = (cursor: MediaLibraryCursor) => Buffer.from(JSON.stringify(cursor)).toString('base64url')
export function decodeCursor(value: string | null, fingerprint: string): MediaLibraryCursor | null {
  if (!value || value.length > MAX_CURSOR_BYTES) return value ? null : { v: 1, positions: {}, fingerprint }
  try { const parsed = JSON.parse(Buffer.from(value, 'base64url').toString('utf8')) as MediaLibraryCursor
    if (parsed.v !== 1 || parsed.fingerprint !== fingerprint || !parsed.positions || typeof parsed.positions !== 'object') return null
    for (const [type, position] of Object.entries(parsed.positions)) if (!mediaTypes.includes(type as MediaType) || !position || typeof position.createdAt !== 'string' || typeof position.id !== 'string') return null
    return parsed
  } catch { return null }
}
