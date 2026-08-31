import { describe, it, expect } from 'vitest'
import {
  getFreeformTextMaxTokens,
  FREEFORM_TEXT_MAX_TOKENS_CEILING,
  FREEFORM_TEXT_MIN_TOKENS,
  MAX_FUNDABLE_WORDS,
  WRITER_MAX_TOKENS_PER_WORD_OBSERVED,
  WRITER_TOKEN_HEADROOM,
} from '@/lib/ai/text-prompts'
import { INTENT_BOUNDS } from '@/lib/content/format-intent'

describe('getFreeformTextMaxTokens (#369)', () => {
  it('defaults to the standard 8192 with no word target', () => {
    expect(getFreeformTextMaxTokens()).toBe(8192)
    expect(getFreeformTextMaxTokens(undefined)).toBe(8192)
    expect(getFreeformTextMaxTokens(0)).toBe(8192)
    expect(getFreeformTextMaxTokens(-10)).toBe(8192)
  })

  it('applies the floor for tiny targets', () => {
    expect(getFreeformTextMaxTokens(1)).toBe(FREEFORM_TEXT_MIN_TOKENS)
    expect(getFreeformTextMaxTokens(100)).toBe(FREEFORM_TEXT_MIN_TOKENS)
  })

  it('scales with the word target between the clamps', () => {
    const rate = WRITER_MAX_TOKENS_PER_WORD_OBSERVED * WRITER_TOKEN_HEADROOM
    expect(getFreeformTextMaxTokens(1000)).toBe(Math.ceil(1000 * rate))
    expect(getFreeformTextMaxTokens(2000)).toBe(Math.ceil(2000 * rate))
  })

  it('caps at the ceiling', () => {
    expect(getFreeformTextMaxTokens(20_000)).toBe(FREEFORM_TEXT_MAX_TOKENS_CEILING)
  })
})

describe('the writer budget funds the tail, not the mean (ENG-366)', () => {
  it('REGRESSION — a 700-word request funds well past the length that truncated a live run', () => {
    // The failure this exists for, in full: on 2026-08-21 a Daman Markets (prod) run asked for a
    // 700-word article. The old budget computed ceil(700 * 1.6) + 1200 = 2320. The writer finished
    // at EXACTLY 2320 completion tokens with `finishReason: 'length'`, the run went to `failed`
    // with no content_output at all, and the operator saw the request simply not work. Three more
    // Daman runs died the same way on 2026-08-17.
    //
    // The cause was not the arithmetic being wrong on average — it was right on average, which is
    // the bug. Recorded completions for 700-word requests span 1,567 to 2,209, so a cap sitting on
    // the mean truncates the top of that spread as a matter of routine.
    const budget = getFreeformTextMaxTokens(700)

    expect(budget).toBeGreaterThan(2320) // the length that actually truncated
    expect(budget).toBeGreaterThan(2209 * 1.4) // and comfortably past the largest recorded success
  })

  it('funds the observed worst-case tokens-per-word with headroom left over, at every real size', () => {
    // 3.16 tokens/word is the highest ratio any recorded writer call reached (2,209 tokens against
    // a 700-word request). Asserting per size rather than once: the floor and the ceiling each
    // reshape the curve, and a regression that only bit inside one of those bands would otherwise
    // pass.
    for (const words of [400, 600, 700, 800, 1200, 2000]) {
      const needed = words * WRITER_MAX_TOKENS_PER_WORD_OBSERVED
      expect(getFreeformTextMaxTokens(words)).toBeGreaterThanOrEqual(needed)
    }
  })

  it('keeps the honored word bound and the budget in step, by derivation rather than by comment', () => {
    // These were two independent literals (INTENT_BOUNDS.maxWords = 9000, and `1.6 * w + 1200`)
    // whose agreement lived only in a comment that said they were "consistent". Nothing enforced
    // it, so raising the budget's rate would have left the bound promising a length the budget
    // could no longer pay for — a prompt asking for N words against a cap that cannot reach N.
    //
    // Assert the RELATIONSHIP, not the numbers, so a future re-measurement of either constant
    // cannot leave this behind (same rule as lens-assembly.test.ts).
    expect(INTENT_BOUNDS.maxWords).toBe(MAX_FUNDABLE_WORDS)

    // At the bound the budget does NOT clamp: the longest request we honor is fully funded...
    expect(getFreeformTextMaxTokens(MAX_FUNDABLE_WORDS)).toBeLessThanOrEqual(
      FREEFORM_TEXT_MAX_TOKENS_CEILING,
    )
    expect(getFreeformTextMaxTokens(MAX_FUNDABLE_WORDS)).toBeGreaterThan(
      FREEFORM_TEXT_MAX_TOKENS_CEILING - Math.ceil(
        WRITER_MAX_TOKENS_PER_WORD_OBSERVED * WRITER_TOKEN_HEADROOM,
      ),
    )
    // ...and one word past it, it would — which is precisely why the bound sits here.
    expect(getFreeformTextMaxTokens(MAX_FUNDABLE_WORDS + 1)).toBe(FREEFORM_TEXT_MAX_TOKENS_CEILING)
  })
})
