import sharp from 'sharp'
import { describe, expect, it } from 'vitest'

import { extractCarouselMediaAlpha } from './extract-carousel-media-alpha'

const canvas = { width: 1080, height: 1350 }
const box = { x: 0.2, y: 0.25, width: 0.6, height: 0.48 }
const bounds = { left: 216, top: 338, width: 648, height: 648 }

async function background() {
  return sharp({ create: { ...canvas, channels: 3, background: '#f4efe4' } }).png().toBuffer()
}

async function withSvg(svg: string) {
  return sharp(await background()).composite([{ input: Buffer.from(svg), left: bounds.left, top: bounds.top }]).png().toBuffer()
}

async function alphaAt(bytes: Buffer, x: number, y: number) {
  const raw = await sharp(bytes).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  return raw.data[(y * raw.info.width + x) * raw.info.channels + 3]
}

describe('extractCarouselMediaAlpha', () => {
  it('recovers a circular media layer with transparent corners', async () => {
    const present = await withSvg(`<svg xmlns="http://www.w3.org/2000/svg" width="648" height="648">
      <circle cx="324" cy="324" r="270" fill="#1769d2"/>
    </svg>`)
    const result = await extractCarouselMediaAlpha({ mediaPresent: present, mediaAbsent: await background(), box })
    expect(result.status).toBe('masked')
    if (result.status !== 'masked') return
    await expect(sharp(result.mediaBytes).metadata()).resolves.toMatchObject({ width: 648, height: 648, hasAlpha: true })
    await expect(alphaAt(result.mediaBytes, 0, 0)).resolves.toBeLessThan(10)
    await expect(alphaAt(result.mediaBytes, 324, 324)).resolves.toBeGreaterThan(245)
    expect(result.diagnostics.coverage).toBeGreaterThan(0.5)
    expect(result.diagnostics.clearCornerRatio).toBeGreaterThan(0.9)
  })

  it('recovers one connected irregular foreground without its old background', async () => {
    const present = await withSvg(`<svg xmlns="http://www.w3.org/2000/svg" width="648" height="648">
      <path d="M120 560 L180 260 L260 225 L290 75 L360 75 L390 225 L475 265 L530 560 L420 560 L390 390 L370 590 L270 590 L245 390 L220 560 Z" fill="#161d32"/>
    </svg>`)
    const result = await extractCarouselMediaAlpha({ mediaPresent: present, mediaAbsent: await background(), box })
    expect(result.status).toBe('masked')
    if (result.status !== 'masked') return
    expect(result.diagnostics.largestRegionRatio).toBeGreaterThan(0.99)
    await expect(alphaAt(result.mediaBytes, 10, 10)).resolves.toBeLessThan(10)
    await expect(alphaAt(result.mediaBytes, 324, 120)).resolves.toBeGreaterThan(245)
  })

  it('keeps a full rectangular panel on the existing opaque-crop fallback', async () => {
    const absent = await background()
    const present = await sharp(absent).composite([{
      input: await sharp({ create: { width: bounds.width, height: bounds.height, channels: 3, background: '#173b78' } }).png().toBuffer(),
      left: bounds.left,
      top: bounds.top,
    }]).png().toBuffer()
    const result = await extractCarouselMediaAlpha({ mediaPresent: present, mediaAbsent: absent, box })
    expect(result).toMatchObject({ status: 'fallback', reasonCode: 'alpha_mask_rectangular' })
  })
})
