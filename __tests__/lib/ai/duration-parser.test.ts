/**
 * Tests for `parseDurationSeconds` in `src/lib/ai/duration-parser.ts`.
 *
 * Pins the duration resolution used by the video content generator
 * (src/lib/content/generate-video.ts) when building the worker payload.
 */
import { describe, it, expect } from 'vitest'
import { parseDurationSeconds } from '@/lib/ai/duration-parser'

describe('parseDurationSeconds — numeric fields', () => {
  it('prefers numeric duration_seconds', () => {
    expect(parseDurationSeconds({ duration_seconds: 90, duration: '5 minutes' })).toBe(90)
  })

  it('uses duration_max when both min and max are present', () => {
    expect(parseDurationSeconds({ duration_min: 30, duration_max: 60 })).toBe(60)
  })

  it('uses duration_max alone', () => {
    expect(parseDurationSeconds({ duration_max: 45 })).toBe(45)
  })

  it('uses duration_min alone', () => {
    expect(parseDurationSeconds({ duration_min: 20 })).toBe(20)
  })
})

describe('parseDurationSeconds — string parsing', () => {
  it('parses explicit minutes', () => {
    expect(parseDurationSeconds({ duration: '2 minutes' })).toBe(120)
    expect(parseDurationSeconds({ duration: '3 min' })).toBe(180)
  })

  it('parses explicit seconds', () => {
    expect(parseDurationSeconds({ duration: '60 seconds' })).toBe(60)
    expect(parseDurationSeconds({ duration: '45s' })).toBe(45)
  })

  it('averages a range (treated as seconds)', () => {
    expect(parseDurationSeconds({ duration: '30-60' })).toBe(45)
  })

  it('treats a bare number as seconds', () => {
    expect(parseDurationSeconds({ duration: '45' })).toBe(45)
  })

  it('prefers minutes over a bare-number match in the same string', () => {
    expect(parseDurationSeconds({ duration: '2 minute clip' })).toBe(120)
  })
})

describe('parseDurationSeconds — defaults', () => {
  it('defaults to 60 for empty spec', () => {
    expect(parseDurationSeconds({})).toBe(60)
  })

  it('defaults to 60 for an unparseable duration string', () => {
    expect(parseDurationSeconds({ duration: 'a while' })).toBe(60)
  })
})
