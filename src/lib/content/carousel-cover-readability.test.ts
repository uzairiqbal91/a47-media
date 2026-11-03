import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { COVER_READABILITY_MEASURE_MIN_MS, coverWordsHardToRead, type CoverReadabilityLook } from '@/lib/content/carousel-cover-readability'
import type { MeasuredLine } from '@/lib/brand/text-contrast'

const png = Buffer.from('cover')
type Measure = (png: Buffer, lines: string[], options?: Record<string, unknown>) => Promise<MeasuredLine[] | null>

describe('ENG-1804 — words on a painted cover too close in colour to what is behind them', () => {
  beforeEach(() => { vi.stubEnv('OPENROUTER_API_KEY', 'test-key') })
  afterEach(() => vi.unstubAllEnvs())

  it('holds only words MEASURED below their bar; a word that clears is dropped, one that cannot be measured is recorded', async () => {
    const look = vi.fn<CoverReadabilityLook>(async () => ['drives face', 'and', 'Blue Line', 'over the crowd'])
    const measure = vi.fn<Measure>(async (_png, lines) => lines.map((line) => ({
      line,
      contrast: line === 'Blue Line' ? 9.1 : line === 'over the crowd' ? null : 1.9,
      bar: 3,
    })))
    const result = await coverWordsHardToRead(png, { timeoutMs: 20_000, look, measure })
    expect(result).toEqual({ status: 'checked', looked: ['drives face', 'and', 'Blue Line', 'over the crowd'], hardToRead: ['drives face', 'and'], unmeasured: ['over the crowd'] })
    // One attempt each, the carousel's own cost tag, and the look leaves the measure its share of the time.
    expect(measure.mock.calls[0][2]).toMatchObject({ maxRetries: 1, tag: 'carousel.cover-readable-locate', requireFinished: true })
    expect(look.mock.calls[0][1].timeoutMs).toBe(20_000 - COVER_READABILITY_MEASURE_MIN_MS)
  })

  it('a clean look needs no measure', async () => {
    const measure = vi.fn<Measure>()
    expect(await coverWordsHardToRead(png, { timeoutMs: 20_000, look: async () => [], measure })).toEqual({ status: 'checked', looked: [], hardToRead: [], unmeasured: [] })
    expect(measure).not.toHaveBeenCalled()
  })

  it('review: a finding look that fails is no verdict — never a hold on the look\'s word alone', async () => {
    const result = await coverWordsHardToRead(png, { timeoutMs: 20_000, look: async () => ['drives face'], measure: async () => null })
    expect(result).toMatchObject({ status: 'unavailable' })
  })

  it('review: both looks share one ceiling; with too little left after the look, nothing is measured or held', async () => {
    let clock = 0
    const measure = vi.fn<Measure>()
    const result = await coverWordsHardToRead(png, {
      timeoutMs: 20_000,
      now: () => clock,
      look: async () => { clock += 20_000 - COVER_READABILITY_MEASURE_MIN_MS + 1; return ['drives face'] },
      measure,
    })
    expect(result).toMatchObject({ status: 'unavailable' })
    expect(measure).not.toHaveBeenCalled()
  })

  it('the measure is given the time left, never more', async () => {
    let clock = 0
    const measure = vi.fn<Measure>(async () => [])
    await coverWordsHardToRead(png, { timeoutMs: 20_000, now: () => clock, look: async () => { clock += 5_000; return ['x'] }, measure })
    expect(measure.mock.calls[0][2]).toMatchObject({ timeoutMs: 15_000 })
  })

  it('a look that cannot be read, or that throws, is no verdict; no key is no call', async () => {
    expect(await coverWordsHardToRead(png, { timeoutMs: 20_000, look: async () => null })).toMatchObject({ status: 'unavailable' })
    expect(await coverWordsHardToRead(png, { timeoutMs: 20_000, look: async () => { throw new Error('boom') } })).toEqual({ status: 'unavailable', reason: 'boom' })
    vi.stubEnv('OPENROUTER_API_KEY', '')
    expect(await coverWordsHardToRead(png, { timeoutMs: 20_000 })).toEqual({ status: 'unavailable', reason: 'vision not configured' })
  })
})
