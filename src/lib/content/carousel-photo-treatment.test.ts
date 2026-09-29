import { describe, expect, it } from 'vitest'
import sharp from 'sharp'
import { applyPhotoTreatment, measurePhotoTreatment } from '@/lib/content/carousel-photo-treatment'

async function gradient(
  from: [number, number, number],
  to: [number, number, number],
  width = 120,
  height = 90,
): Promise<Buffer> {
  const raw = Buffer.alloc(width * height * 3)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const t = x / (width - 1)
      const o = (y * width + x) * 3
      raw[o] = Math.round(from[0] + (to[0] - from[0]) * t)
      raw[o + 1] = Math.round(from[1] + (to[1] - from[1]) * t)
      raw[o + 2] = Math.round(from[2] + (to[2] - from[2]) * t)
    }
  }
  return sharp(raw, { raw: { width, height, channels: 3 } }).png().toBuffer()
}

async function quadrants(): Promise<Buffer> {
  const width = 120, height = 90
  const raw = Buffer.alloc(width * height * 3)
  const colours: Array<[number, number, number]> = [[220, 40, 40], [40, 200, 60], [40, 60, 220], [230, 200, 40]]
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const c = colours[(x < width / 2 ? 0 : 1) + (y < height / 2 ? 0 : 2)]
      const o = (y * width + x) * 3
      raw[o] = c[0]; raw[o + 1] = c[1]; raw[o + 2] = c[2]
    }
  }
  return sharp(raw, { raw: { width, height, channels: 3 } }).png().toBuffer()
}

describe('ENG-762 (6) — the reference photo tint', () => {
  it('a one-hue (duotone) photo is detected with its shadow and highlight; a colourful photo is not', async () => {
    const purple = await measurePhotoTreatment(await gradient([40, 20, 120], [200, 190, 250]))
    expect(purple.type).toBe('duotone')
    if (purple.type === 'duotone') {
      expect(purple.hue).toBeGreaterThan(220)
      expect(purple.hue).toBeLessThan(290)
      expect(purple.shadow).toMatch(/^#[0-9a-f]{6}$/)
      expect(purple.highlight).toMatch(/^#[0-9a-f]{6}$/)
    }
    const natural = await measurePhotoTreatment(await quadrants())
    expect(natural.type).toBe('none')
    const grey = await measurePhotoTreatment(await gradient([20, 20, 20], [235, 235, 235]))
    expect(grey.type).toBe('none')
  })

  it('applying a duotone maps luminance onto the shadow→highlight ramp; none leaves the photo untouched', async () => {
    const photo = await quadrants()
    const tinted = await applyPhotoTreatment(photo, { type: 'duotone', shadow: '#1a0a4a', highlight: '#d8d0ff', hue: 255, confidence: 0.95 })
    const { data, info } = await sharp(tinted).raw().toBuffer({ resolveWithObject: true })
    expect(info.channels).toBe(3)
    for (let i = 0; i < data.length; i += 3) {
      // Every pixel sits between the ramp's ends, channel by channel.
      expect(data[i]).toBeGreaterThanOrEqual(0x1a); expect(data[i]).toBeLessThanOrEqual(0xd8)
      expect(data[i + 2]).toBeGreaterThanOrEqual(0x4a); expect(data[i + 2]).toBeLessThanOrEqual(0xff)
    }
    expect(await applyPhotoTreatment(photo, { type: 'none', confidence: 1 })).toBe(photo)
  })
})

describe('ENG-891 — a black-and-white photo spot (Archive Editorial)', () => {
  it('is measured only when asked for, and applied as greyscale', async () => {
    const grey = await gradient([20, 20, 20], [235, 235, 235])
    expect((await measurePhotoTreatment(grey)).type).toBe('none')
    const measured = await measurePhotoTreatment(grey, undefined, { monochrome: true })
    expect(measured.type).toBe('monochrome')
    expect((await measurePhotoTreatment(await quadrants(), undefined, { monochrome: true })).type).toBe('none')
    const treated = await applyPhotoTreatment(await quadrants(), measured)
    const { data, info } = await sharp(treated).raw().toBuffer({ resolveWithObject: true })
    expect(info.channels).toBe(3)
    for (let i = 0; i < data.length; i += 3) {
      expect(data[i]).toBe(data[i + 1])
      expect(data[i + 1]).toBe(data[i + 2])
    }
  })
})

describe('ENG-765 — which slides take the reference tint', () => {
  it('a real photo always; a generated picture only on a photographic deck; a text card never', async () => {
    const { takesReferenceTint } = await import('@/lib/content/carousel-photo-treatment')
    expect(takesReferenceTint('real_photo', undefined)).toBe(true)
    expect(takesReferenceTint('real_photo', 'illustrations_only')).toBe(true)
    expect(takesReferenceTint('ai_fallback', 'real_photos')).toBe(true)
    expect(takesReferenceTint('ai_fallback', 'real_photos_with_people')).toBe(true)
    expect(takesReferenceTint('ai_fallback', undefined)).toBe(false)
    expect(takesReferenceTint('ai_fallback', 'illustrations_only')).toBe(false)
    expect(takesReferenceTint('typographic_fallback', 'real_photos')).toBe(false)
  })
})
