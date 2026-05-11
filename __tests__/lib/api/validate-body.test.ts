/**
 * Tests for `src/lib/api/validate-body.ts` (B3 / api-007).
 *
 * Covers the four single-field helpers + the canonical invalid_body response
 * shape. Keeps body validation uniform across Clients routes.
 */
import { describe, it, expect } from 'vitest'
import {
  requireString,
  requireNumber,
  requireUuid,
  requireObject,
  invalidBodyResponse,
} from '@/lib/api/validate-body'

describe('requireString', () => {
  it('returns ok with the value for a non-empty string', () => {
    const r = requireString({ name: 'Acme' }, 'name')
    expect(r).toEqual({ ok: true, value: 'Acme' })
  })
  it('rejects when the field is missing', () => {
    const r = requireString({}, 'name')
    expect(r.ok).toBe(false)
  })
  it('rejects when the field is the wrong type', () => {
    const r = requireString({ name: 42 }, 'name')
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error).toMatch(/string/)
  })
  it('respects the min option', () => {
    const r = requireString({ name: 'a' }, 'name', { min: 3 })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error).toMatch(/at least 3/)
  })
  it('respects the max option', () => {
    const r = requireString({ name: 'abcdef' }, 'name', { max: 3 })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error).toMatch(/at most 3/)
  })
})

describe('requireNumber', () => {
  it('returns ok for finite numbers', () => {
    const r = requireNumber({ n: 42 }, 'n')
    expect(r).toEqual({ ok: true, value: 42 })
  })
  it('rejects NaN', () => {
    const r = requireNumber({ n: Number.NaN }, 'n')
    expect(r.ok).toBe(false)
  })
  it('rejects Infinity', () => {
    const r = requireNumber({ n: Number.POSITIVE_INFINITY }, 'n')
    expect(r.ok).toBe(false)
  })
  it('rejects strings shaped like numbers', () => {
    const r = requireNumber({ n: '42' }, 'n')
    expect(r.ok).toBe(false)
  })
})

describe('requireUuid', () => {
  it('accepts a valid v4-shaped uuid', () => {
    const r = requireUuid(
      { id: '11111111-1111-1111-1111-111111111111' },
      'id',
    )
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.value).toBe('11111111-1111-1111-1111-111111111111')
  })
  it('rejects non-uuid strings', () => {
    const r = requireUuid({ id: 'not-a-uuid' }, 'id')
    expect(r.ok).toBe(false)
  })
  it('rejects empty strings', () => {
    const r = requireUuid({ id: '' }, 'id')
    expect(r.ok).toBe(false)
  })
  it('rejects non-string values', () => {
    const r = requireUuid({ id: 42 }, 'id')
    expect(r.ok).toBe(false)
  })
})

describe('requireObject', () => {
  it('accepts plain objects', () => {
    const r = requireObject({ patch: { a: 1 } }, 'patch')
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.value).toEqual({ a: 1 })
  })
  it('rejects arrays', () => {
    const r = requireObject({ patch: [1, 2] }, 'patch')
    expect(r.ok).toBe(false)
  })
  it('rejects null', () => {
    const r = requireObject({ patch: null }, 'patch')
    expect(r.ok).toBe(false)
  })
  it('rejects strings', () => {
    const r = requireObject({ patch: 'x' }, 'patch')
    expect(r.ok).toBe(false)
  })
})

describe('invalidBodyResponse', () => {
  it('returns 400 with the canonical invalid_body envelope', async () => {
    const res = invalidBodyResponse({
      missing: ['a'],
      wrong_type: ['b'],
    })
    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body).toEqual({
      error: 'invalid_body',
      details: { missing: ['a'], wrong_type: ['b'] },
    })
  })
  it('omits optional message when not provided', async () => {
    const res = invalidBodyResponse({})
    const body = await res.json()
    expect(body.details).toEqual({ missing: [], wrong_type: [] })
  })
  it('includes message when provided', async () => {
    const res = invalidBodyResponse({ message: 'custom reason' })
    const body = await res.json()
    expect(body.details.message).toBe('custom reason')
  })
})
