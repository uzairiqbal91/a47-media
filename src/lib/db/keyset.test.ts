import { describe, expect, it } from 'vitest'
import {
  applyCreatedAtIdKeysetDesc,
  canonicalizeKeysetTimestamp,
  createdAtIdKeysetDescOr,
  decodeCreatedAtIdCursor,
  encodeCreatedAtIdCursor,
} from './keyset'

const ID = 'dddddddd-dddd-dddd-dddd-dddddddddddd'

describe('canonicalizeKeysetTimestamp', () => {
  it('accepts Z and +00:00 PostgREST timestamptz forms', () => {
    expect(canonicalizeKeysetTimestamp('2026-08-01T00:00:00Z')).toBe('2026-08-01T00:00:00Z')
    expect(canonicalizeKeysetTimestamp('2026-08-01T00:00:00.123456+00:00')).toBe(
      '2026-08-01T00:00:00.123456Z',
    )
    expect(canonicalizeKeysetTimestamp('2026-08-01T05:30:00+05:30')).toBe('2026-08-01T00:00:00.000Z')
  })

  it('rejects missing timezone and garbage', () => {
    expect(canonicalizeKeysetTimestamp('2026-08-01T00:00:00')).toBeNull()
    expect(canonicalizeKeysetTimestamp('not-a-date')).toBeNull()
    expect(canonicalizeKeysetTimestamp("2026-08-01T00:00:00Z,id.eq.x);drop")).toBeNull()
  })
})

describe('created_at|id cursor codec', () => {
  it('round-trips a canonical cursor and keeps the content-feed base64 shape', () => {
    const encoded = encodeCreatedAtIdCursor({ createdAt: '2026-08-18T00:00:00.000Z', id: ID })
    expect(encoded).toBe(Buffer.from(`2026-08-18T00:00:00.000Z|${ID}`).toString('base64'))
    expect(decodeCreatedAtIdCursor(encoded)).toEqual({
      createdAt: '2026-08-18T00:00:00.000Z',
      id: ID,
    })
  })

  it('decodes an in-flight +00:00 cursor that the old regex would drop', () => {
    const raw = Buffer.from(`2026-08-18T00:00:00+00:00|${ID}`).toString('base64')
    expect(decodeCreatedAtIdCursor(raw)).toEqual({
      createdAt: '2026-08-18T00:00:00Z',
      id: ID,
    })
  })

  it('returns null for invalid tokens so callers skip the filter', () => {
    expect(decodeCreatedAtIdCursor(null)).toBeNull()
    expect(decodeCreatedAtIdCursor('%%%')).toBeNull()
    expect(decodeCreatedAtIdCursor(Buffer.from('not-a-date|not-a-uuid').toString('base64'))).toBeNull()
    expect(encodeCreatedAtIdCursor({ createdAt: 'nope', id: ID })).toBeNull()
    expect(encodeCreatedAtIdCursor({ createdAt: '2026-08-18T00:00:00Z', id: 'not-a-uuid' })).toBeNull()
  })
})

describe('createdAtIdKeysetDescOr', () => {
  it('builds a composite newest-first seek, never a bare created_at.lt', () => {
    const cursor = { createdAt: '2026-08-18T00:00:00Z', id: ID }
    expect(createdAtIdKeysetDescOr(cursor)).toBe(
      `created_at.lt.2026-08-18T00:00:00Z,and(created_at.eq.2026-08-18T00:00:00Z,id.lt.${ID})`,
    )
    expect(createdAtIdKeysetDescOr(cursor, 'news_id')).toBe(
      `created_at.lt.2026-08-18T00:00:00Z,and(created_at.eq.2026-08-18T00:00:00Z,news_id.lt.${ID})`,
    )
  })
})

describe('applyCreatedAtIdKeysetDesc', () => {
  it('orders created_at, id DESC and applies the seek only when a cursor is present', () => {
    const calls: string[] = []
    const query = {
      or(expression: string) {
        calls.push(`or:${expression}`)
        return this
      },
      order(column: string, options: { ascending: boolean }) {
        calls.push(`order:${column}:${options.ascending ? 'asc' : 'desc'}`)
        return this
      },
    }

    applyCreatedAtIdKeysetDesc(query, null)
    expect(calls).toEqual(['order:created_at:desc', 'order:id:desc'])

    applyCreatedAtIdKeysetDesc(query, { createdAt: '2026-08-18T00:00:00Z', id: ID }, 'news_id')
    expect(calls.slice(2)).toEqual([
      'order:created_at:desc',
      'order:news_id:desc',
      `or:${createdAtIdKeysetDescOr({ createdAt: '2026-08-18T00:00:00Z', id: ID }, 'news_id')}`,
    ])
  })
})
