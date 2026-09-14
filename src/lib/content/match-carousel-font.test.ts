import { describe, expect, it } from 'vitest'
import { loadCarouselFontCandidates, scoreCarouselFontMasks } from './match-carousel-font'

describe('carousel visual font scoring', () => {
  it('gives identical glyph masks the highest score', () => {
    const source = Buffer.from([0, 255, 255, 0, 255, 0, 0, 255])
    const different = Buffer.from([255, 0, 0, 255, 0, 255, 255, 0])
    expect(scoreCarouselFontMasks(source, source)).toBe(1)
    expect(scoreCarouselFontMasks(source, different)).toBe(0)
  })

  it('scores partial glyph overlap between an exact and unrelated match', () => {
    const source = Buffer.from([0, 255, 255, 255, 0, 0])
    const partial = Buffer.from([0, 255, 255, 0, 0, 0])
    expect(scoreCarouselFontMasks(source, partial)).toBeCloseTo(0.8)
  })

  it('loads the approved bundled Canva-native face for condensed headlines', async () => {
    const candidates = await loadCarouselFontCandidates({ category: 'condensed_sans' })
    expect(candidates).toHaveLength(1)
    expect(candidates[0]).toMatchObject({
      family: 'Bebas Neue', weight: 400, source: 'bundled', licensed: true,
    })
    expect(candidates[0].data.length).toBeGreaterThan(0)
  })
})
