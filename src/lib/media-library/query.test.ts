import { describe, expect, it } from 'vitest'
import { decodeCursor, encodeCursor, hasLibraryContinuation, parseMediaLibraryFilters } from './query'

describe('media-library query helpers', () => {
  it('encodes a filter-bound cursor and rejects incompatible cursors', () => {
    const filters = parseMediaLibraryFilters(new URLSearchParams('type=image&limit=120'))
    expect(filters).toMatchObject({ type: 'image', limit: 60, sort: 'newest' })
    const id = '11111111-1111-4111-8111-111111111111'
    const cursor = encodeCursor({ v: 1, positions: { image: { createdAt: '2026-08-01T00:00:00Z', id } }, fingerprint: filters.fingerprint })
    expect(decodeCursor(cursor, filters.fingerprint)?.positions.image?.id).toBe(id)
    expect(decodeCursor(cursor, 'wrong')).toBeNull()
    expect(decodeCursor(encodeCursor({ v: 1, positions: { image: { createdAt: 'not-a-date', id } }, fingerprint: filters.fingerprint }), filters.fingerprint)).toBeNull()
    expect(decodeCursor(encodeCursor({ v: 1, positions: { image: { createdAt: '2026-08-01T00:00:00Z', id: 'not-a-uuid' } }, fingerprint: filters.fingerprint }), filters.fingerprint)).toBeNull()
  })

  it('continues after a full source page contains no search or favorite matches', () => {
    expect(hasLibraryContinuation({ sourceHasMore: true, emitted: 0, unEmittedMatches: 0 })).toBe(true)
    expect(hasLibraryContinuation({ sourceHasMore: false, emitted: 0, unEmittedMatches: 0 })).toBe(false)
  })
})
