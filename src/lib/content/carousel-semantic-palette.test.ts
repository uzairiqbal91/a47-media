import { describe, expect, it } from 'vitest'
import sharp from 'sharp'
import { extractCarouselSemanticPalette } from './carousel-semantic-palette'

async function fixture(svg: string): Promise<Buffer> {
  return sharp(Buffer.from(svg)).png().toBuffer()
}

describe('extractCarouselSemanticPalette', () => {
  it('rejects a dominant photographic colour as the graphic accent', async () => {
    const buffer = await fixture(`
      <svg width="1080" height="1350" xmlns="http://www.w3.org/2000/svg">
        <rect width="1080" height="900" fill="#a96f50"/>
        <rect y="900" width="1080" height="450" fill="#050505"/>
        <rect x="70" y="970" width="880" height="68" fill="#ffffff"/>
        <rect x="180" y="1060" width="720" height="60" fill="#ffffff"/>
      </svg>
    `)

    const result = await extractCarouselSemanticPalette(buffer, {
      graphicRegionStart: 900 / 1350,
    })

    expect(result.graphic.background.value).toBe('#050505')
    expect(result.graphic.foreground.value).toBe('#ffffff')
    expect(result.graphic.accent.value).toBe('#ffffff')
    expect(result.graphic.accent.source).toBe('foreground_fallback')
    expect(result.photo.some((color) => color.value === '#a96f50')).toBe(true)
    expect(result.rejectedPhotoColors.some((color) => color.value === '#a96f50')).toBe(true)
  })

  it('keeps a repeated teal graphic highlight as the accent', async () => {
    const buffer = await fixture(`
      <svg width="1080" height="1350" xmlns="http://www.w3.org/2000/svg">
        <rect width="1080" height="860" fill="#a96f50"/>
        <rect y="860" width="1080" height="490" fill="#050505"/>
        <rect x="70" y="930" width="640" height="68" fill="#ffffff"/>
        <rect x="70" y="1020" width="820" height="72" fill="#00b889"/>
        <rect x="170" y="1140" width="740" height="28" fill="#ffffff"/>
      </svg>
    `)

    const result = await extractCarouselSemanticPalette(buffer, {
      graphicRegionStart: 860 / 1350,
    })

    expect(result.graphic.accent.value).toBe('#00b889')
    expect(result.graphic.accent.source).toBe('graphic_region')
    expect(result.graphic.accent.confidence).toBeGreaterThan(0.7)
  })

  it('returns safe contrast ratios for resolved graphic tokens', async () => {
    const buffer = await fixture(`
      <svg width="1080" height="1350" xmlns="http://www.w3.org/2000/svg">
        <rect width="1080" height="900" fill="#777777"/>
        <rect y="900" width="1080" height="450" fill="#050505"/>
        <rect x="80" y="980" width="900" height="70" fill="#ffffff"/>
      </svg>
    `)

    const result = await extractCarouselSemanticPalette(buffer, {
      graphicRegionStart: 900 / 1350,
    })

    expect(result.contrast.foregroundOnBackground).toBeGreaterThan(7)
    expect(result.contrast.accentOnBackground).toBeGreaterThan(7)
  })
})
