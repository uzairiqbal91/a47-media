import sharp from 'sharp'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReferenceSlideAnalysis } from './eval/carousel-reference-analysis'

const mocks = vi.hoisted(() => ({ generateGraphicImage: vi.fn() }))
vi.mock('@/lib/ai/generate-graphic-image', () => ({ generateGraphicImage: mocks.generateGraphicImage }))

import { createCarouselCleanPlate, createDeterministicCarouselPatch } from './create-carousel-clean-plate'

function analysis(box = { x: 0.2, y: 0.2, width: 0.4, height: 0.1 }): ReferenceSlideAnalysis {
  return {
    version: 1, position: 1, status: 'analysed', slideType: 'text_only', warnings: [],
    components: [{
      role: 'headline', box, text: 'Example headline',
      evidence: { source: 'ocr_geometry', confidence: 0.95 },
    }],
  }
}

describe('createCarouselCleanPlate', () => {
  beforeEach(() => vi.clearAllMocks())

  it('removes copy deterministically on a uniform background without calling an image model', async () => {
    const source = await sharp({ create: { width: 1080, height: 1350, channels: 3, background: '#f5f0e5' } })
      .png().toBuffer()
    const result = await createCarouselCleanPlate({
      source, sourceImageUrl: 'https://assets.example/slide.png', headline: 'Example headline', analysis: analysis(),
    })
    expect(result.method).toBe('deterministic_patch')
    expect(result.reasonCodes).toEqual([])
    expect(mocks.generateGraphicImage).not.toHaveBeenCalled()
    await expect(sharp(result.bytes).metadata()).resolves.toMatchObject({ width: 1080, height: 1350 })
  })

  it('uses GPT Image 2 for a complex photographic region without downgrading a successful clean plate', async () => {
    const noise = Buffer.alloc(1080 * 1350 * 3)
    for (let index = 0; index < noise.length; index += 1) noise[index] = index % 251
    const source = await sharp(noise, { raw: { width: 1080, height: 1350, channels: 3 } }).png().toBuffer()
    mocks.generateGraphicImage.mockResolvedValue({ bytes: source })
    const result = await createCarouselCleanPlate({
      source, sourceImageUrl: 'https://assets.example/slide.png', headline: 'Example headline', analysis: analysis(),
    })
    expect(result.method).toBe('gpt-image-2')
    expect(result.reasonCodes).toEqual([])
    expect(mocks.generateGraphicImage).toHaveBeenCalledWith(expect.objectContaining({
      model: 'gpt-image-2', referenceImageUrls: ['https://assets.example/slide.png'],
    }))
  })

  it('rejects deterministic solid patches across a gradient', async () => {
    const source = await sharp(Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1350"><defs><linearGradient id="g"><stop stop-color="#06163c"/><stop offset="1" stop-color="#174fbe"/></linearGradient></defs><rect width="1080" height="1350" fill="url(#g)"/></svg>',
    )).png().toBuffer()
    await expect(createDeterministicCarouselPatch(source, [{ x: 0.2, y: 0.2, width: 0.5, height: 0.2 }]))
      .resolves.toBeNull()
  })

  it('rejects deterministic cleanup when a text mask overlaps protected media', async () => {
    const source = await sharp({ create: { width: 1080, height: 1350, channels: 3, background: '#f5f0e5' } })
      .png().toBuffer()
    await expect(createDeterministicCarouselPatch(
      source,
      [{ x: 0.2, y: 0.2, width: 0.5, height: 0.2 }],
      [{ x: 0.45, y: 0.25, width: 0.3, height: 0.3 }],
    )).resolves.toBeNull()
  })

  it('removes a detected divider from a flat background so reconstruction can restore it once', async () => {
    const source = await sharp(Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1350"><rect width="1080" height="1350" fill="#f5f0e5"/><rect x="86" y="675" width="454" height="8" fill="#e6bd32"/></svg>',
    )).png().toBuffer()
    const headline = analysis({ x: 0.08, y: 0.18, width: 0.5, height: 0.08 })
    const result = await createCarouselCleanPlate({
      source,
      sourceImageUrl: 'https://assets.example/slide.png',
      headline: 'Example headline',
      analysis: {
        ...headline,
        components: [
          ...headline.components,
          {
            role: 'divider',
            box: { x: 0.08, y: 0.5, width: 0.42, height: 0.006 },
            fillColor: '#e6bd32',
            evidence: { source: 'vision_classification', confidence: 0.9 },
          },
        ],
      },
    })
    expect(result.method).toBe('deterministic_patch')
    const { data, info } = await sharp(result.bytes).raw().toBuffer({ resolveWithObject: true })
    const offset = (Math.round(0.503 * info.height) * info.width + Math.round(0.29 * info.width)) * info.channels
    expect(data[offset + 2]).toBeGreaterThan(180)
    expect(data[offset]).toBeGreaterThan(200)
  })
})
