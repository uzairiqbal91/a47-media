/** ENG-1132 — a slide with no picture takes the page in the brand's own type. */
import { describe, expect, it } from 'vitest'

describe('ENG-1132 — a picture-less slide takes the page', () => {
  it('keeps the brand slots\' type and colour, raises the sizes as far as the page box holds, and spans the page', async () => {
    const { textOnlyPageSlots } = await import('../render-html-carousel')
    const headline = { presence: 'required', box: { x: 0.25, y: 0.22, width: 0.5, height: 0.06 }, align: 'left', verticalAlign: 'top', targetLines: 1, minLines: 1, maxLines: 2, minWords: 2, maxWords: 8, overflow: 'rewrite', typography: { family: 'serif', sizePx: 30, weight: 700, lineHeight: 1.1, letterSpacingEm: 0, color: '#b5532a' } } as const
    const body = { ...headline, box: { x: 0.2, y: 0.4, width: 0.6, height: 0.12 }, maxLines: 3, targetLines: 2, typography: { family: 'sans', sizePx: 16, weight: 500, lineHeight: 1.3, letterSpacingEm: 0, color: '#2b2b2b' } } as const
    const page = textOnlyPageSlots(headline as never, body as never)
    expect(page.headline.typography).toMatchObject({ family: 'serif', color: '#b5532a', weight: 700, sizePx: 76 })
    expect(page.body.typography).toMatchObject({ family: 'sans', color: '#2b2b2b', sizePx: 38 })
    expect(page.headline.box.width).toBeGreaterThan(0.8)
    expect(page.body.box.y).toBeGreaterThan(page.headline.box.y + page.headline.box.height - 0.001)
    // Review of PR 1489 — a big brand headline is raised only as far as four lines still fit its box
    // (0.30 × 1440 px ÷ (4 × 1.1) = 98 px on the 3:4 page), so it can never spill down into the body.
    const big = textOnlyPageSlots({ ...headline, typography: { ...headline.typography, sizePx: 90 } } as never, body as never)
    expect(big.headline.typography!.sizePx).toBe(98)
    // Round 2 — a brand size already bigger than the box allows is brought down to fit, not kept.
    const huge = textOnlyPageSlots({ ...headline, maxLines: 5, typography: { ...headline.typography, sizePx: 110 } } as never, body as never)
    expect(5 * huge.headline.typography!.sizePx * 1.1).toBeLessThanOrEqual(0.3 * 1440)
    const lines = big.headline.maxLines
    expect(lines * big.headline.typography!.sizePx * big.headline.typography!.lineHeight).toBeLessThanOrEqual(big.headline.box.height * 1440)
  })
})
