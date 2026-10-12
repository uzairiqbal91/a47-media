import { describe, expect, it } from 'vitest'
import { canonicalizeLibraryTimestamp, decodeCursor, encodeCursor, hasLibraryContinuation, parseMediaLibraryFilters } from './query'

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

  it('binds posting filters to cursors without changing existing all-media cursors', () => {
    const all = parseMediaLibraryFilters(new URLSearchParams())
    const drafts = parseMediaLibraryFilters(new URLSearchParams('social=drafts'))
    const posted = parseMediaLibraryFilters(new URLSearchParams('social=posted'))
    const cursor = encodeCursor({ v: 1, positions: {}, fingerprint: drafts.fingerprint })
    expect(decodeCursor(cursor, posted.fingerprint)).toBeNull()
    expect(decodeCursor(cursor, all.fingerprint)).toBeNull()
    expect(parseMediaLibraryFilters(new URLSearchParams('social=unexpected')).fingerprint).toBe(all.fingerprint)
  })

  it('canonicalizes PostgREST timestamptz offsets and rejects garbage', () => {
    const filters = parseMediaLibraryFilters(new URLSearchParams('type=image'))
    const id = '11111111-1111-4111-8111-111111111111'
    const offset = encodeCursor({ v: 1, positions: { image: { createdAt: '2026-08-01T00:00:00.123456+00:00', id } }, fingerprint: filters.fingerprint })
    expect(decodeCursor(offset, filters.fingerprint)?.positions.image?.createdAt).toBe('2026-08-01T00:00:00.123456Z')
    expect(canonicalizeLibraryTimestamp('2026-08-01T00:00:00Z')).toBe('2026-08-01T00:00:00Z')
    expect(canonicalizeLibraryTimestamp('2026-08-01T00:00:00.123456+00:00')).toBe('2026-08-01T00:00:00.123456Z')
    expect(canonicalizeLibraryTimestamp('2026-08-01T05:30:00+05:30')).toBe('2026-08-01T00:00:00.000Z')
    expect(canonicalizeLibraryTimestamp('not-a-date')).toBeNull()
    expect(canonicalizeLibraryTimestamp('2026-08-01T00:00:00')).toBeNull()
  })

  it('continues after a full source page contains no search or favorite matches', () => {
    expect(hasLibraryContinuation({ sourceHasMore: true, emitted: 0, unEmittedMatches: 0 })).toBe(true)
    expect(hasLibraryContinuation({ sourceHasMore: false, emitted: 0, unEmittedMatches: 0 })).toBe(false)
  })
})
