/**
 * ENG-1877 (prod, 4 Nov: a Fix-slides repaint set slide 2's body in the cover's condensed all-caps
 * headline face; the check compared it with slide 1's "headline or body", matched the headline, and
 * never listed it) — the deck check compares headline with headline and body with body.
 */
import { describe, expect, it } from 'vitest'

import { TYPE_CHECK_RULE } from '@/lib/content/extract-carousel-media-layer'

describe('the deck check\'s lettering rule', () => {
  it('compares each part with the same part of slide 1, never with either', () => {
    expect(TYPE_CHECK_RULE).toContain('HEADLINE with slide 1\'s HEADLINE')
    expect(TYPE_CHECK_RULE).toContain('BODY (the smaller running text) with slide 1\'s\nBODY')
    expect(TYPE_CHECK_RULE).not.toMatch(/slide 1's headline or body/i)
  })

  it('names a body set in the headline\'s display face as a different family', () => {
    expect(TYPE_CHECK_RULE).toMatch(/A body set in the headline's display face/)
    // Case alone is no longer waved through: a body turned to all-caps display type is the prod failure.
    expect(TYPE_CHECK_RULE).not.toMatch(/colour, case/)
  })
})
