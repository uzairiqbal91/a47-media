import sharp from 'sharp'
import { describe, expect, it } from 'vitest'

import { extractCarouselStylizedTextLayer } from './extract-carousel-stylized-text-layer'

const canvas = { width: 1080, height: 1350 }
const box = { x: 0.1, y: 0.15, width: 0.8, height: 0.3 }

async function background() {
  return sharp({ create: { ...canvas, channels: 3, background: '#080b10' } }).png().toBuffer()
}

describe('extractCarouselStylizedTextLayer', () => {
  it('retains disconnected glyphs as one transparent movable layer', async () => {
    const clean = await background()
    const source = await sharp(clean).composite([{
      input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="864" height="405">
        <rect x="80" y="80" width="100" height="180" fill="#fff"/>
        <rect x="240" y="80" width="100" height="180" fill="#fff"/>
        <rect x="400" y="80" width="100" height="180" fill="#52c96d"/>
        <rect x="560" y="80" width="100" height="180" fill="#52c96d"/>
      </svg>`),
      left: 108,
      top: 203,
    }]).png().toBuffer()

    const result = await extractCarouselStylizedTextLayer({ source, cleanBackground: clean, box })
    expect(result.status).toBe('extracted')
    if (result.status !== 'extracted') return
    expect(result.diagnostics.retainedComponents).toBe(4)
    await expect(sharp(result.bytes).metadata()).resolves.toMatchObject({ width: 864, height: 405, hasAlpha: true })
  })

  it('rejects a crop that has no recoverable lettering', async () => {
    const clean = await background()
    const result = await extractCarouselStylizedTextLayer({ source: clean, cleanBackground: clean, box })
    expect(result).toMatchObject({ status: 'fallback', reasonCode: 'stylized_text_coverage_low' })
  })
})
