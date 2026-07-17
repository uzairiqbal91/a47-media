import { describe, it, expect } from 'vitest'
import { getFreeformTextMaxTokens } from '@/lib/ai/text-prompts'

describe('getFreeformTextMaxTokens (#369)', () => {
  it('defaults to the standard 8192 with no word target', () => {
    expect(getFreeformTextMaxTokens()).toBe(8192)
    expect(getFreeformTextMaxTokens(undefined)).toBe(8192)
    expect(getFreeformTextMaxTokens(0)).toBe(8192)
    expect(getFreeformTextMaxTokens(-10)).toBe(8192)
  })

  it('applies the 2048 floor for tiny targets', () => {
    // 1 word -> ceil(1.6) + 1200 = 1202, clamped up to 2048
    expect(getFreeformTextMaxTokens(1)).toBe(2048)
    expect(getFreeformTextMaxTokens(100)).toBe(2048)
  })

  it('scales with the word target between the clamps', () => {
    // 1000 words -> 1600 + 1200 = 2800
    expect(getFreeformTextMaxTokens(1000)).toBe(2800)
    // 5000 words -> 8000 + 1200 = 9200
    expect(getFreeformTextMaxTokens(5000)).toBe(9200)
  })

  it('caps at 16384 — and the executor word cap keeps prompts inside it', () => {
    expect(getFreeformTextMaxTokens(20_000)).toBe(16_384)
    // INTENT_BOUNDS.maxWords (9000) is the executor intake cap: 9000 words ->
    // 14400 + 1200 = 15600, still under the 16384 ceiling, so a maximally long
    // honored request never instructs the model past its own output budget.
    expect(getFreeformTextMaxTokens(9000)).toBe(15_600)
    expect(getFreeformTextMaxTokens(9000)).toBeLessThan(16_384)
  })
})
