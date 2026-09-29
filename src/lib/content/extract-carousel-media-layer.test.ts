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

import {
  probeCarouselSlideMedia,
  probeCarouselSlideMediaAt,
  recoverPrimaryCarouselMediaLayer,
  slideMediaIsPicture,
} from './extract-carousel-media-layer'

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

  it('does not reject a picture because an emblem printed inside it was detected as a logo', async () => {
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
      }, {
        role: 'logo',
        box: { x: 0.45, y: 0.7, width: 0.1, height: 0.08 },
        evidence: { source: 'vision_classification', confidence: 0.9 },
      }]),
    })
    expect(result.status).toBe('extracted')
  })

  it('widens a box that cuts through the artwork and keeps the rest of the base untouched', async () => {
    const background = '#f7f2e8'
    const source = await sharp(Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1350"><rect width="1080" height="1350" fill="${background}"/><rect x="40" y="40" width="40" height="40" fill="#d0021b"/><ellipse cx="540" cy="650" rx="200" ry="250" fill="#123c7a"/></svg>`,
    )).png().toBuffer()
    mocks.generateGraphicImage.mockResolvedValue({ bytes: await uniform(background) })
    const result = await recoverPrimaryCarouselMediaLayer({
      source,
      cleanBackground: source,
      sourceImageUrl: 'https://assets.example/slide.png',
      headline: 'Example',
      analysis: analysed([{
        role: 'media',
        // Stops at y=810px while the artwork continues to y=900px.
        box: { x: 0.28, y: 0.3, width: 0.44, height: 0.3 },
        evidence: { source: 'vision_classification', confidence: 0.93 },
      }]),
    })
    expect(result.status).toBe('extracted')
    if (result.status !== 'extracted') return
    expect(result.baseMethod).toBe('gpt-image-2')
    expect(result.mediaMethod).toBe('alpha_matte')
    expect(result.reasonCodes).toEqual([])
    expect(result.candidate.box.y + result.candidate.box.height).toBeGreaterThan(900 / 1350)
    // The red mark in the corner is outside the picture, so the base keeps the original pixels.
    const { data, info } = await sharp(result.baseBackgroundBytes).raw().toBuffer({ resolveWithObject: true })
    const offset = (60 * info.width + 60) * info.channels
    expect([data[offset], data[offset + 1], data[offset + 2]]).toEqual([208, 2, 27])
  })

  it('flags artwork that still runs past the widened box', async () => {
    const background = '#f7f2e8'
    const source = await sharp(Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1350"><rect width="1080" height="1350" fill="${background}"/><ellipse cx="540" cy="700" rx="200" ry="560" fill="#123c7a"/></svg>`,
    )).png().toBuffer()
    mocks.generateGraphicImage.mockResolvedValue({ bytes: await uniform(background) })
    const result = await recoverPrimaryCarouselMediaLayer({
      source,
      cleanBackground: source,
      sourceImageUrl: 'https://assets.example/slide.png',
      headline: 'Example',
      analysis: analysed([{
        role: 'media',
        box: { x: 0.28, y: 0.4, width: 0.44, height: 0.25 },
        evidence: { source: 'vision_classification', confidence: 0.93 },
      }]),
    })
    expect(result.status).toBe('extracted')
    if (result.status !== 'extracted') return
    expect(result.reasonCodes).toEqual(['media_edge_clipped'])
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

describe('ENG-889 — probeCarouselSlideMedia: what picture does a whole slide carry?', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubEnv('OPENROUTER_API_KEY', 'test-key')
  })
  afterEach(() => vi.unstubAllEnvs())

  const reply = (value: Record<string, unknown>) => JSON.stringify({
    found: true, mediaType: 'editorial_photo', box: { x: 0, y: 0, width: 1, height: 1 }, confidence: 0.9, fit: 'cover', evidence: 'photo', ...value,
  })

  it('counts a full-bleed photograph as the slide\'s picture — the layer recovery would call it background', async () => {
    mocks.callOpenRouterVision.mockResolvedValue(reply({}))
    const probe = await probeCarouselSlideMedia(await uniform(), { timeoutMs: 12_000 })
    expect(probe).toEqual({ status: 'found', mediaType: 'editorial_photo', confidence: 0.9, area: 1 })
    expect(slideMediaIsPicture(probe)).toBe(true)
    const [system, , , options] = mocks.callOpenRouterVision.mock.calls[0] as [string, unknown, string, Record<string, unknown>]
    expect(system).toContain('A full-bleed photograph, illustration or artwork filling the slide behind the copy DOES count')
    expect(options).toMatchObject({ timeout: 12_000, maxRetries: 1 })
  })

  it('a chart, a decorative mark or a tiny inset is not a picture; "none" and a failed read are told apart', async () => {
    mocks.callOpenRouterVision.mockResolvedValueOnce(reply({ mediaType: 'chart' }))
    expect(slideMediaIsPicture(await probeCarouselSlideMedia(await uniform()))).toBe(false)
    mocks.callOpenRouterVision.mockResolvedValueOnce(reply({ box: { x: 0.4, y: 0.4, width: 0.1, height: 0.1 } }))
    expect(slideMediaIsPicture(await probeCarouselSlideMedia(await uniform()))).toBe(false)
    mocks.callOpenRouterVision.mockResolvedValueOnce(JSON.stringify({ found: false, mediaType: 'decorative', box: { x: 0, y: 0, width: 0.1, height: 0.1 }, confidence: 0, fit: 'cover', evidence: 'none' }))
    expect(await probeCarouselSlideMedia(await uniform())).toEqual({ status: 'none' })
    mocks.callOpenRouterVision.mockRejectedValueOnce(new Error('timeout'))
    expect(await probeCarouselSlideMedia(await uniform())).toEqual({ status: 'unavailable', reason: 'timeout' })
  })

  it('a reply it cannot read is unavailable, never "no picture" — only a plain found:false is none', async () => {
    mocks.callOpenRouterVision.mockResolvedValueOnce('I think this slide has a photo.')
    expect(await probeCarouselSlideMedia(await uniform())).toMatchObject({ status: 'unavailable' })
    mocks.callOpenRouterVision.mockResolvedValueOnce(reply({ mediaType: 'photograph' }))
    expect(await probeCarouselSlideMedia(await uniform())).toMatchObject({ status: 'unavailable' })
    // A "no picture" whose placeholder box is malformed is still a "no picture".
    mocks.callOpenRouterVision.mockResolvedValueOnce(JSON.stringify({ found: false, box: { x: 0, y: 0, width: 0, height: 0 } }))
    expect(await probeCarouselSlideMedia(await uniform())).toEqual({ status: 'none' })
  })

  it('without a key it reads nothing and fetches nothing', async () => {
    vi.stubEnv('OPENROUTER_API_KEY', '')
    expect(await probeCarouselSlideMediaAt('https://assets.example/style.png')).toMatchObject({ status: 'unavailable' })
    expect(mocks.callOpenRouterVision).not.toHaveBeenCalled()
  })
})
