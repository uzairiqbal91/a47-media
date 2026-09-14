/**
 * Composite (created_at, id) keyset pagination for newest-first lists.
 *
 * OFFSET pages walk every skipped row. A validated `(created_at, id)` cursor
 * seeks the next page. Timestamps and UUIDs are checked before they enter a
 * PostgREST filter (`critical-invariants.md`).
 *
 * Encoding stays `base64(created_at|id)` so existing content-feed cursors keep working.
 */

const KEYSET_TIMESTAMP =
  /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?)(Z|[+-]\d{2}:\d{2})$/
const KEYSET_UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export type KeysetIdColumn = 'id' | 'news_id'

export type CreatedAtIdCursor = {
  createdAt: string
  id: string
}

export function canonicalizeKeysetTimestamp(value: string): string | null {
  const match = KEYSET_TIMESTAMP.exec(value)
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

export function decodeCreatedAtIdCursor(value: string | null | undefined): CreatedAtIdCursor | null {
  if (!value) return null
  try {
    const decoded = Buffer.from(value, 'base64').toString('utf8')
    const sep = decoded.indexOf('|')
    if (sep <= 0 || sep === decoded.length - 1) return null
    const createdAt = canonicalizeKeysetTimestamp(decoded.slice(0, sep))
    const id = decoded.slice(sep + 1)
    if (!createdAt || !KEYSET_UUID.test(id)) return null
    return { createdAt, id }
  } catch {
    return null
  }
}

export function encodeCreatedAtIdCursor(cursor: CreatedAtIdCursor): string | null {
  const createdAt = canonicalizeKeysetTimestamp(cursor.createdAt)
  if (!createdAt || !KEYSET_UUID.test(cursor.id)) return null
  return Buffer.from(`${createdAt}|${cursor.id}`).toString('base64')
}

/** PostgREST `or` for newest-first `(created_at DESC, id DESC)` seek. */
export function createdAtIdKeysetDescOr(
  cursor: CreatedAtIdCursor,
  idColumn: KeysetIdColumn = 'id',
): string {
  return `created_at.lt.${cursor.createdAt},and(created_at.eq.${cursor.createdAt},${idColumn}.lt.${cursor.id})`
}

type KeysetChain = {
  or: (expression: string) => KeysetChain
  order: (column: string, options: { ascending: boolean }) => KeysetChain
}

export function applyCreatedAtIdKeysetDesc<Q extends KeysetChain>(
  query: Q,
  cursor: CreatedAtIdCursor | null,
  idColumn: KeysetIdColumn = 'id',
): Q {
  let next: KeysetChain = query
    .order('created_at', { ascending: false })
    .order(idColumn, { ascending: false })
  if (cursor) {
    next = next.or(createdAtIdKeysetDescOr(cursor, idColumn))
  }
  return next as Q
}
