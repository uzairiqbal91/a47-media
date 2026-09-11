import sharp from 'sharp'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReferenceSlideAnalysis } from './eval/carousel-reference-analysis'

const mocks = vi.hoisted(() => ({
  callOpenRouterVision: vi.fn(),
  generateGraphicImage: vi.fn(),
}))
vi.mock('@/lib/ai/openrouter', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/ai/openrouter')>(),
  callOpenRouterVision: mocks.callOpenRouterVision,
}))
vi.mock('@/lib/ai/generate-graphic-image', () => ({ generateGraphicImage: mocks.generateGraphicImage }))

import { recoverPrimaryCarouselMediaLayer } from './extract-carousel-media-layer'

function analysed(components: ReferenceSlideAnalysis['components']): ReferenceSlideAnalysis {
  return {
    version: 1,
    position: 2,
    status: 'analysed',
    slideType: 'image_text_split',
    warnings: [],
    components,
  }
}

async function uniform(color = '#f7f2e8') {
  return sharp({ create: { width: 1080, height: 1350, channels: 3, background: color } }).png().toBuffer()
}

describe('recoverPrimaryCarouselMediaLayer', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubEnv('OPENROUTER_API_KEY', 'test-key')
  })
  afterEach(() => vi.unstubAllEnvs())

  it('extracts an existing figure and removes it from a uniform clean background', async () => {
    const clean = await uniform()
    const source = await sharp(clean).composite([{
      input: await sharp({ create: { width: 648, height: 405, channels: 3, background: '#123c7a' } }).png().toBuffer(),
      left: 216,
      top: 810,
    }]).png().toBuffer()
    const result = await recoverPrimaryCarouselMediaLayer({
      source,
      cleanBackground: source,
      sourceImageUrl: 'https://assets.example/slide.png',
      headline: 'Example',
      analysis: analysed([{
        role: 'figure',
        box: { x: 0.2, y: 0.6, width: 0.6, height: 0.3 },
        evidence: { source: 'vision_classification', confidence: 0.93 },
      }]),
    })
    expect(result.status).toBe('extracted')
    if (result.status !== 'extracted') return
    expect(result.baseMethod).toBe('deterministic_patch')
    expect(result.mediaMethod).toBe('rectangular_crop')
    expect(result.reasonCodes).toEqual(['alpha_mask_rectangular'])
    await expect(sharp(result.mediaBytes).metadata()).resolves.toMatchObject({ width: 648, height: 405 })
    expect(mocks.callOpenRouterVision).not.toHaveBeenCalled()
    expect(mocks.generateGraphicImage).not.toHaveBeenCalled()
  })

  it('rejects a media box that contains required editable copy', async () => {
    const source = await uniform()
    const result = await recoverPrimaryCarouselMediaLayer({
      source,
      cleanBackground: source,
      sourceImageUrl: 'https://assets.example/slide.png',
      headline: 'Example',
      analysis: analysed([{
        role: 'media',
        box: { x: 0.1, y: 0.1, width: 0.8, height: 0.6 },
        evidence: { source: 'vision_classification', confidence: 0.95 },
      }, {
        role: 'headline',
        box: { x: 0.2, y: 0.2, width: 0.5, height: 0.12 },
        evidence: { source: 'ocr_geometry', confidence: 0.95 },
        text: 'Editable headline',
      }]),
    })
    expect(result).toMatchObject({ status: 'fallback', reasonCodes: ['media_overlaps_editable_copy'] })
  })

  it('retries a rejected broad media box with the focused scanner', async () => {
    const source = await uniform()
    mocks.callOpenRouterVision.mockResolvedValue(JSON.stringify({
      found: true,
      mediaType: 'editorial_photo',
      box: { x: 0.58, y: 0.18, width: 0.34, height: 0.68 },
      confidence: 0.94,
      fit: 'cover',
      evidence: 'A bounded portrait occupies the right side without covering the copy.',
    }))
    const result = await recoverPrimaryCarouselMediaLayer({
      source,
      cleanBackground: source,
      sourceImageUrl: 'https://assets.example/slide.png',
      headline: 'Example',
      analysis: analysed([{
        role: 'media',
        box: { x: 0, y: 0, width: 1, height: 1 },
        evidence: { source: 'vision_classification', confidence: 0.98 },
      }, {
        role: 'headline',
        box: { x: 0.08, y: 0.22, width: 0.42, height: 0.24 },
        evidence: { source: 'ocr_geometry', confidence: 0.95 },
        text: 'Editable headline',
      }]),
    })
    expect(mocks.callOpenRouterVision).toHaveBeenCalledTimes(1)
    expect(result.status).toBe('extracted')
    if (result.status !== 'extracted') return
    expect(result.candidate).toMatchObject({
      source: 'gemini_recovery',
      box: { x: 0.58, y: 0.18, width: 0.34, height: 0.68 },
    })
  })

  it('uses the focused Gemini recovery only when the broad scan missed media', async () => {
    const source = await uniform()
    mocks.callOpenRouterVision.mockResolvedValue(JSON.stringify({
      found: true,
      mediaType: 'chart',
      box: { x: 0.15, y: 0.58, width: 0.7, height: 0.3 },
      confidence: 0.91,
      fit: 'contain',
      evidence: 'A bounded chart panel occupies the lower half.',
    }))
    const result = await recoverPrimaryCarouselMediaLayer({
      source,
      cleanBackground: source,
      sourceImageUrl: 'https://assets.example/slide.png',
      headline: 'Example',
      analysis: analysed([]),
    })
    expect(result.status).toBe('extracted')
    expect(mocks.callOpenRouterVision).toHaveBeenCalledTimes(1)
    if (result.status === 'extracted') {
      expect(result.candidate).toMatchObject({ mediaType: 'chart', source: 'gemini_recovery', fit: 'contain' })
    }
  })

  it('reports a focused detector failure instead of treating it as no media', async () => {
    const source = await uniform()
    mocks.callOpenRouterVision.mockRejectedValue(new Error('invalid API response'))

    const result = await recoverPrimaryCarouselMediaLayer({
      source,
      cleanBackground: source,
      sourceImageUrl: 'https://assets.example/slide.png',
      headline: 'Example',
      analysis: analysed([]),
    })

    expect(result).toMatchObject({ status: 'fallback', reasonCodes: ['media_detector_failed'] })
    expect(mocks.callOpenRouterVision).toHaveBeenCalledTimes(1)
  })

  it('retries a transient focused detector failure once', async () => {
    const source = await uniform()
    mocks.callOpenRouterVision
      .mockRejectedValueOnce(new Error('request timed out'))
      .mockResolvedValueOnce(JSON.stringify({
        found: true,
        mediaType: 'chart',
        box: { x: 0.15, y: 0.58, width: 0.7, height: 0.3 },
        confidence: 0.91,
        fit: 'contain',
        evidence: 'A bounded chart panel occupies the lower half.',
      }))

    const result = await recoverPrimaryCarouselMediaLayer({
      source,
      cleanBackground: source,
      sourceImageUrl: 'https://assets.example/slide.png',
      headline: 'Example',
      analysis: analysed([]),
    })

    expect(result.status).toBe('extracted')
    expect(mocks.callOpenRouterVision).toHaveBeenCalledTimes(2)
  })
})
