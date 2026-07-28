import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import { extractVisualPalette } from '../visual-palette'

async function solid(red: number, green: number, blue: number): Promise<Buffer> {
  return sharp({
    create: {
      width: 64,
      height: 64,
      channels: 3,
      background: { r: red, g: green, b: blue },
    },
  })
    .png()
    .toBuffer()
}

describe('extractVisualPalette', () => {
  it('returns deterministic dominant colours with asset provenance', async () => {
    const inputs = [
      { assetId: 'asset-blue', buffer: await solid(0, 96, 224) },
      { assetId: 'asset-cream', buffer: await solid(240, 224, 192) },
    ]

    const first = await extractVisualPalette(inputs)
    const second = await extractVisualPalette([...inputs].reverse())

    expect(first).toEqual(second)
    expect(first.map((colour) => colour.hex)).toEqual(
      expect.arrayContaining(['#0060e0', '#ffe0c0']),
    )
    expect(first.find((colour) => colour.hex === '#0060e0')?.evidence).toEqual([
      { kind: 'image_pixels', sourceId: 'asset-blue', confidence: 'high' },
    ])
  })

  it('keeps a small saturated accent through the separate accent pass', async () => {
    const raw = Buffer.alloc(64 * 64 * 3, 224)
    // 16 pixels = 0.39% of the sample: visually small, but above the accent floor.
    for (let pixel = 0; pixel < 16; pixel += 1) {
      const offset = pixel * 3
      raw[offset] = 255
      raw[offset + 1] = 0
      raw[offset + 2] = 96
    }
    const buffer = await sharp(raw, { raw: { width: 64, height: 64, channels: 3 } })
      .png()
      .toBuffer()

    const palette = await extractVisualPalette([{ assetId: 'accent-card', buffer }])
    const accent = palette.find((colour) => colour.roleHint === 'accent')

    expect(accent?.hex).toBe('#ff0060')
    expect(accent?.pixelShare).toBeCloseTo(16 / (64 * 64))
    expect(accent?.evidence).toEqual([
      { kind: 'image_pixels', sourceId: 'accent-card', confidence: 'medium' },
    ])
  })

  it('returns no candidates for no images', async () => {
    await expect(extractVisualPalette([])).resolves.toEqual([])
  })
})
