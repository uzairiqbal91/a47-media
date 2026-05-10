/**
 * Tests for `src/lib/clients/sanitize-transcript.ts` (U6).
 *
 * Pure functions — no mocks needed. We assert the regex coverage against
 * the formats we actually see in the wild (Otter, Zoom, Fireflies) plus
 * the helpers around it.
 */
import { describe, it, expect } from 'vitest'
import {
  sanitizeTranscript,
  estimateTokens,
  TRANSCRIPT_TOKEN_LIMIT,
} from '@/lib/clients/sanitize-transcript'

describe('sanitizeTranscript', () => {
  it('strips HH:MM timestamps', () => {
    const input = '12:34 — Sarah talked about brand voice.'
    const { cleaned } = sanitizeTranscript(input)
    expect(cleaned).not.toContain('12:34')
    expect(cleaned).toContain('brand voice')
  })

  it('strips HH:MM:SS timestamps', () => {
    const input = '01:23:45 — discussion started.'
    const { cleaned } = sanitizeTranscript(input)
    expect(cleaned).not.toContain('01:23:45')
    expect(cleaned).toContain('discussion started')
  })

  it('strips ISO 8601 timestamps', () => {
    const input = '2026-05-11T14:23:00.123Z\nWe talked about pricing.'
    const { cleaned } = sanitizeTranscript(input)
    expect(cleaned).not.toContain('2026-05-11T14:23:00')
    expect(cleaned).toContain('pricing')
  })

  it('strips Otter-style "John Smith:" speaker labels', () => {
    const input = `John Smith: We're focused on founders.
Jane Doe: That's our main audience too.`
    const { cleaned } = sanitizeTranscript(input)
    expect(cleaned).not.toMatch(/^John Smith:/m)
    expect(cleaned).not.toMatch(/^Jane Doe:/m)
    expect(cleaned).toContain('focused on founders')
    expect(cleaned).toContain('main audience')
  })

  it('strips Zoom "Speaker 1:" speaker labels', () => {
    const input = `Speaker 1: Hello there.
Speaker 2: Hi back.`
    const { cleaned } = sanitizeTranscript(input)
    expect(cleaned).not.toMatch(/^Speaker \d+:/m)
    expect(cleaned).toContain('Hello there')
    expect(cleaned).toContain('Hi back')
  })

  it('strips Fireflies "(1) Speaker:" paragraph numbers', () => {
    const input = `(1) Sarah: We aim for clarity.
(2) Mike: And short sentences.`
    const { cleaned } = sanitizeTranscript(input)
    expect(cleaned).not.toMatch(/\(\d+\)/)
    expect(cleaned).not.toMatch(/^Sarah:/m)
    expect(cleaned).toContain('clarity')
    expect(cleaned).toContain('short sentences')
  })

  it('collapses runs of blank lines', () => {
    const input = 'first\n\n\n\n\nlast'
    const { cleaned } = sanitizeTranscript(input)
    // exactly two newlines between (one blank line)
    expect(cleaned).toBe('first\n\nlast')
  })

  it('reports original/cleaned length deltas + reductionPercent', () => {
    const input = '12:34 — hello world.'
    const { originalLength, cleanedLength, reductionPercent } =
      sanitizeTranscript(input)
    expect(originalLength).toBe(input.length)
    expect(cleanedLength).toBeLessThan(originalLength)
    expect(reductionPercent).toBeGreaterThan(0)
  })

  it('returns 0% reduction for an empty string without dividing by zero', () => {
    const { cleaned, originalLength, cleanedLength, reductionPercent } =
      sanitizeTranscript('')
    expect(cleaned).toBe('')
    expect(originalLength).toBe(0)
    expect(cleanedLength).toBe(0)
    expect(reductionPercent).toBe(0)
  })
})

describe('estimateTokens', () => {
  it('returns ceil(length / 4)', () => {
    expect(estimateTokens('')).toBe(0)
    expect(estimateTokens('a')).toBe(1)
    expect(estimateTokens('abcd')).toBe(1)
    expect(estimateTokens('abcde')).toBe(2)
    expect(estimateTokens('a'.repeat(100))).toBe(25)
  })
})

describe('TRANSCRIPT_TOKEN_LIMIT', () => {
  it('is 25000', () => {
    expect(TRANSCRIPT_TOKEN_LIMIT).toBe(25_000)
  })
})
