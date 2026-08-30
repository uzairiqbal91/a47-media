import { describe, expect, it } from 'vitest'
import { decodeCursor, encodeCursor, parseMediaLibraryFilters } from './query'

describe('media-library query helpers', () => {
  it('encodes a filter-bound cursor and rejects incompatible cursors', () => {
    const filters = parseMediaLibraryFilters(new URLSearchParams('type=image&limit=120'))
    expect(filters).toMatchObject({ type: 'image', limit: 60, sort: 'newest' })
    const cursor = encodeCursor({ v: 1, positions: { image: { createdAt: '2026-08-01T00:00:00Z', id: 'a' } }, fingerprint: filters.fingerprint })
    expect(decodeCursor(cursor, filters.fingerprint)?.positions.image?.id).toBe('a')
    expect(decodeCursor(cursor, 'wrong')).toBeNull()
  })
})
