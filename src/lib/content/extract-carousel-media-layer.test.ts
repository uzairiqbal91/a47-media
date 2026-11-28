import sharp from 'sharp'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReferenceSlideAnalysis } from './eval/carousel-reference-analysis'

const mocks = vi.hoisted(() => ({
  callOpenRouterVision: vi.fn(),
  callOpenRouterVisionWithFinishReason: vi.fn(),
  generateGraphicImage: vi.fn(),
}))
vi.mock('@/lib/ai/openrouter', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/ai/openrouter')>(),
  callOpenRouterVision: mocks.callOpenRouterVision,
  callOpenRouterVisionWithFinishReason: mocks.callOpenRouterVisionWithFinishReason,
}))
vi.mock('@/lib/ai/generate-graphic-image', () => ({ generateGraphicImage: mocks.generateGraphicImage }))

import {
  findRepeatedCarouselPictures,
  probeCarouselSlideMedia,
  probeCarouselSlideMediaAt,
  recoverPrimaryCarouselMediaLayer,
  repeatsWithoutPairs,
  settleDisputedPictureRepeats,
  slideMediaIsPicture,
  styleReferencesReadDrawn,
  styleSetDrawnByPage,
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
    mocks.generateGraphicImage.mockResolvedValue({ bytes: await uniform(background), model: 'gpt-image-2.5-flare' })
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
    expect(result.baseMethod).toBe('gpt-image-2.5-flare')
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
    mocks.generateGraphicImage.mockResolvedValue({ bytes: await uniform(background), model: 'gpt-image-2.5-flare' })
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

  it('staging 29 Sep — says whether a GENERATED picture would pass for a photograph (a photoreal train interior read as generated_illustration)', async () => {
    mocks.callOpenRouterVision.mockResolvedValueOnce(reply({ mediaType: 'generated_illustration', photoreal: true }))
    expect(await probeCarouselSlideMedia(await uniform())).toEqual({ status: 'found', mediaType: 'generated_illustration', confidence: 0.9, area: 1, photoreal: true })
    const [system, , shape] = mocks.callOpenRouterVision.mock.calls[0] as [string, unknown, string]
    expect(system).toContain('PHOTOREAL: true when a reader would take it for a real photograph')
    // Review round 1: the template offers both answers, never a literal `true` to copy.
    expect(shape).toContain('"photoreal":true|false')
    expect(shape).not.toContain('"photoreal":true,')
    mocks.callOpenRouterVision.mockResolvedValueOnce(reply({ mediaType: 'generated_illustration', photoreal: false }))
    expect(await probeCarouselSlideMedia(await uniform())).toMatchObject({ photoreal: false })
    // A detector that does not say leaves it unknown, never "reads as made".
    mocks.callOpenRouterVision.mockResolvedValueOnce(reply({ mediaType: 'generated_illustration' }))
    expect(await probeCarouselSlideMedia(await uniform())).not.toHaveProperty('photoreal')
    // Review round 2 — `photoreal: null` is unknown too: the rest of the reply still reads, so the
    // other picture checks still run (it used to fail the whole parse and leave the probe unavailable).
    mocks.callOpenRouterVision.mockResolvedValueOnce(reply({ mediaType: 'editorial_photo', photoreal: null }))
    const unknown = await probeCarouselSlideMedia(await uniform())
    expect(unknown).toEqual({ status: 'found', mediaType: 'editorial_photo', confidence: 0.9, area: 1 })
  })

  it('ENG-2233 — photographic findings: people or invented writing refuse; a place or the thing\'s own mark is a note; an unanswered place or sign still gets the note', async () => {
    const { photographicPictureFindings } = await import('./extract-carousel-media-layer')
    expect(photographicPictureFindings({ people: false, writing: false, signage: false, buildings: false })).toEqual({ flags: [], named: false })
    expect(photographicPictureFindings({ people: false, writing: false, signage: true, ownMark: true, buildings: false })).toEqual({ flags: [], named: true })
    expect(photographicPictureFindings({ people: false, writing: false, signage: false, buildings: true })).toEqual({ flags: [], named: true })
    // Signage not called the thing's own mark is invented writing (a screen of headlines).
    expect(photographicPictureFindings({ people: false, writing: false, signage: true, ownMark: false, buildings: false })).toEqual({ flags: ['writing'], named: false })
    expect(photographicPictureFindings({ people: true, writing: true, signage: false, buildings: false })).toEqual({ flags: ['people', 'writing'], named: false })
    // People and writing unanswered: no read at all. Place and sign unanswered: the note, conservatively.
    expect(photographicPictureFindings({ people: false })).toBeNull()
    expect(photographicPictureFindings({ people: false, writing: false })).toEqual({ flags: [], named: true })
  })

  it('ENG-985 — says whether the picture shows people or real-world signage; unknown or null stays unknown', async () => {
    mocks.callOpenRouterVision.mockResolvedValueOnce(reply({ mediaType: 'editorial_photo', photoreal: true, people: true, signage: false }))
    expect(await probeCarouselSlideMedia(await uniform())).toEqual({ status: 'found', mediaType: 'editorial_photo', confidence: 0.9, area: 1, photoreal: true, people: true, signage: false })
    const [system, , shape] = mocks.callOpenRouterVision.mock.calls[0] as [string, unknown, string]
    expect(system).toContain('PEOPLE: true when any person, face, figure, silhouette or human')
    expect(system).toContain('SIGNAGE: true when the picture itself shows a sign, a company or brand')
    expect(shape).toContain('"people":true|false,"signage":true|false')
    mocks.callOpenRouterVision.mockResolvedValueOnce(reply({ mediaType: 'editorial_photo', photoreal: true, people: null }))
    const unknown = await probeCarouselSlideMedia(await uniform())
    expect(unknown).toMatchObject({ status: 'found', photoreal: true })
    expect(unknown).not.toHaveProperty('people')
    expect(unknown).not.toHaveProperty('signage')
  })

  it('ENG-985 follow-up — the same probe call says whether the picture shows buildings or landmarks', async () => {
    mocks.callOpenRouterVision.mockResolvedValueOnce(reply({ mediaType: 'editorial_photo', photoreal: true, people: false, signage: false, buildings: true, writing: false }))
    expect(await probeCarouselSlideMedia(await uniform())).toEqual({ status: 'found', mediaType: 'editorial_photo', confidence: 0.9, area: 1, photoreal: true, people: false, signage: false, buildings: true, writing: false })
    expect(mocks.callOpenRouterVision).toHaveBeenCalledTimes(1)
    const [system, , shape] = mocks.callOpenRouterVision.mock.calls[0] as [string, unknown, string]
    expect(system).toContain('BUILDINGS: true when it shows a building, skyline, cityscape, landmark')
    expect(system).toContain('false when the place is drawn, sketched, inked or painted')
    expect(shape).toContain('"signage":true|false,"buildings":true|false')
    mocks.callOpenRouterVision.mockResolvedValueOnce(reply({ mediaType: 'editorial_photo', photoreal: true, buildings: null }))
    expect(await probeCarouselSlideMedia(await uniform())).not.toHaveProperty('buildings')
  })

  it('ENG-985 staging proof — a box side on Gemini\'s 0–1000 grid is read as thousandths in probe mode, not as unreadable', async () => {
    mocks.callOpenRouterVision.mockResolvedValueOnce(reply({ photoreal: true, people: true, box: { x: 0, y: 514, width: 1, height: 486 } }))
    expect(await probeCarouselSlideMedia(await uniform())).toMatchObject({ status: 'found', people: true, area: 0.486 })
    // Past the grid it is still refused.
    mocks.callOpenRouterVision.mockResolvedValueOnce(reply({ box: { x: 0, y: 1514, width: 1, height: 0.4 } }))
    expect(await probeCarouselSlideMedia(await uniform())).toMatchObject({ status: 'unavailable' })
    // A 0–100 percentage box is not guessed at: still unreadable, never a tiny box that flags nothing.
    mocks.callOpenRouterVision.mockResolvedValueOnce(reply({ box: { x: 0, y: 51, width: 100, height: 48.6 } }))
    expect(await probeCarouselSlideMedia(await uniform())).toMatchObject({ status: 'unavailable' })
  })

  it('ENG-2440 — asked about the brand\'s product, the same probe call says where it is; a missing, null or bad box costs nothing else', async () => {
    const can = { product: 'orange "Kettle & Co"\ncold brew can' }
    mocks.callOpenRouterVision.mockResolvedValueOnce(reply({ photoreal: true, product_box: { x: 0.35, y: 0.3, width: 0.3, height: 0.58 } }))
    expect(await probeCarouselSlideMedia(await uniform(), can)).toEqual({ status: 'found', mediaType: 'editorial_photo', confidence: 0.9, area: 1, photoreal: true, productBox: { x: 0.35, y: 0.3, width: 0.3, height: 0.58 } })
    expect(mocks.callOpenRouterVision).toHaveBeenCalledTimes(1)
    const [system, , shape] = mocks.callOpenRouterVision.mock.calls[0] as [string, unknown, string]
    expect(system).toContain('PRODUCT_BOX: the box of the product "orange Kettle & Co cold brew can" in the picture')
    expect(system).toContain('never the hand or person holding it')
    expect(system).toContain('every part of it shown apart from it (a lid, a cap, an insole')
    expect(shape).toContain('"product_box":{"x":0,"y":0,"width":1,"height":1}|null')
    // On Gemini's 0–1000 grid; and a box running past the slide's edge is cut at it.
    mocks.callOpenRouterVision.mockResolvedValueOnce(reply({ product_box: { x: 350, y: 300, width: 300, height: 800 } }))
    expect(await probeCarouselSlideMedia(await uniform(), can)).toMatchObject({ productBox: { x: 0.35, y: 0.3, width: 0.3, height: 0.7 } })
    for (const productBox of [null, undefined, { x: 0.2 }, { x: 0, y: 51, width: 100, height: 48.6 }, 'the can', { x: 1, y: 300, width: 400, height: 500 }]) {
      mocks.callOpenRouterVision.mockResolvedValueOnce(reply({ photoreal: true, product_box: productBox }))
      const probe = await probeCarouselSlideMedia(await uniform(), can)
      expect(probe, JSON.stringify(productBox)).toMatchObject({ status: 'found', photoreal: true })
      expect(probe).not.toHaveProperty('productBox')
    }
    // Not asked about a product: not asked for its box, and none is kept.
    mocks.callOpenRouterVision.mockClear()
    mocks.callOpenRouterVision.mockResolvedValueOnce(reply({ product_box: { x: 0.35, y: 0.3, width: 0.3, height: 0.58 } }))
    expect(await probeCarouselSlideMedia(await uniform())).not.toHaveProperty('productBox')
    const [plain, , plainShape] = mocks.callOpenRouterVision.mock.calls[0] as [string, unknown, string]
    expect(plain).not.toContain('PRODUCT_BOX')
    expect(plainShape).not.toContain('product_box')
  })

  it('the layer recovery is not asked whether its picture is photoreal', async () => {
    mocks.callOpenRouterVision.mockResolvedValue(JSON.stringify({ found: false, box: { x: 0, y: 0, width: 0, height: 0 } }))
    const clean = await uniform()
    await recoverPrimaryCarouselMediaLayer({ source: clean, cleanBackground: clean, sourceImageUrl: 'https://assets.example/slide.png', headline: 'A headline', analysis: analysed([]) })
    expect(mocks.callOpenRouterVision).toHaveBeenCalled()
    const [system, , shape] = mocks.callOpenRouterVision.mock.calls[0] as [string, unknown, string]
    expect(system).not.toContain('PHOTOREAL')
    expect(shape).not.toContain('photoreal')
    expect(shape).not.toContain('signage')
    expect(shape).not.toContain('buildings')
    expect(shape).not.toContain('product_box')
  })
})

describe('ENG-1501 — which slides repeat a picture subject, every slide against every other?', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubEnv('OPENROUTER_API_KEY', 'test-key')
  })
  afterEach(() => vi.unstubAllEnvs())

  const stop = (content: string, finishReason: string | null = 'stop') => ({ content, finishReason })
  const deck = async (positions: number[]) => Promise.all(positions.map(async (position) => ({ position, png: await uniform() })))

  it('one call on every slide, labelled by position; groups read off the reply, kept to the slides shown', async () => {
    mocks.callOpenRouterVisionWithFinishReason.mockResolvedValueOnce(stop(JSON.stringify({ repeats: [
      { slides: [5, 1, 4, 5], subject: 'a batter raising his bat' },
      { slides: [2, 3], subject: 'cricket kit' },
      // A group of one, and a slide that was never shown: no repeat.
      { slides: [6], subject: 'a stadium' },
      { slides: [2, 9], subject: 'a trophy' },
    ], unrelated: [{ slide: 6, picture: 'a mountain path' }, { slide: 6 }, { slide: 9, picture: 'never shown' }],
    pictures: [{ slide: 2, shows: 'cricket kit on grass' }, { slide: 1, shows: ' a batter ' }, { slide: 3, shows: '' }, { slide: 9, shows: 'never shown' }] })))
    expect(await findRepeatedCarouselPictures(await deck([1, 2, 3, 4, 5, 6]))).toEqual({
      status: 'checked',
      repeats: [
        { positions: [1, 4, 5], subject: 'a batter raising his bat' },
        { positions: [2, 3], subject: 'cricket kit' },
      ],
      unrelated: [{ position: 6, picture: 'a mountain path' }],
      pictures: [{ position: 1, shows: 'a batter' }, { position: 2, shows: 'cricket kit on grass' }],
    })
    const [system, images, shape, options] = mocks.callOpenRouterVisionWithFinishReason.mock.calls[0] as [string, Array<{ label?: string }>, string, Record<string, unknown>]
    expect(system).toContain('Two slides repeat when their pictures show the SAME main')
    expect(shape).toContain('"repeats"')
    expect(shape).toContain('"unrelated"')
    expect(system).toContain('list each slide whose picture has NOTHING to do with them')
    expect(images.map((image) => image.label)).toEqual(['Slide 1:', 'Slide 2:', 'Slide 3:', 'Slide 4:', 'Slide 5:', 'Slide 6:'])
    expect(options).toMatchObject({ model: 'anthropic/claude-sonnet-4.5', maxTokens: 3072, reasoning: { effort: 'low', exclude: true }, tag: 'carousel.picture-repeats' })
    expect(system).toContain('First describe each slide\'s picture in a few words')
  })

  it('ENG-2241 — the third look: only an explicit "not the same" clears a pair, and it sends only the slides in question', async () => {
    mocks.callOpenRouterVisionWithFinishReason.mockResolvedValueOnce(stop(JSON.stringify({ pairs: [{ slides: [1, 2], same: false }, { slides: [5, 1], same: true }, { slides: [2, 5] }] })))
    expect(await settleDisputedPictureRepeats(await deck([1, 2, 3, 5]), [[1, 2], [1, 5], [2, 5], [3, 5]])).toEqual({ status: 'checked', same: [[1, 5], [2, 5], [3, 5]] })
    const [prompt, images, shape, options] = mocks.callOpenRouterVisionWithFinishReason.mock.calls.at(-1)!
    expect(prompt).toContain('When unsure, "same": true.')
    expect((images as unknown[]).length).toBe(4)
    expect(shape).toContain('Pairs: [1,2], [1,5], [2,5], [3,5]')
    expect(options).toMatchObject({ model: 'anthropic/claude-sonnet-4.5', maxRetries: 0, tag: 'carousel.picture-repeats-tiebreak' })
    mocks.callOpenRouterVisionWithFinishReason.mockResolvedValueOnce(stop(JSON.stringify({ pairs: [{ slides: [2, 1], same: false }] })))
    expect(await settleDisputedPictureRepeats(await deck([1, 2, 3]), [[1, 2]])).toEqual({ status: 'checked', same: [] })
    expect((mocks.callOpenRouterVisionWithFinishReason.mock.calls.at(-1)![1] as unknown[]).length).toBe(2)
  })

  it('ENG-2241 — a third look that is cut off, unreadable or refused settles nothing', async () => {
    mocks.callOpenRouterVisionWithFinishReason.mockResolvedValueOnce(stop('{"pairs":[', 'length'))
    expect(await settleDisputedPictureRepeats(await deck([1, 2]), [[1, 2]])).toMatchObject({ status: 'unavailable' })
    mocks.callOpenRouterVisionWithFinishReason.mockResolvedValueOnce(stop('nope'))
    expect(await settleDisputedPictureRepeats(await deck([1, 2]), [[1, 2]])).toMatchObject({ status: 'unavailable' })
    mocks.callOpenRouterVisionWithFinishReason.mockRejectedValueOnce(new Error('503'))
    expect(await settleDisputedPictureRepeats(await deck([1, 2]), [[1, 2]])).toMatchObject({ status: 'unavailable' })
  })

  it('ENG-2241 (production c231cce6) — a group that lost a pair is its remaining pairs; one that lost none is untouched', () => {
    const groups = [{ positions: [1, 2, 6], subject: 'bottle' }, { positions: [3, 4], subject: 'mug' }]
    expect(repeatsWithoutPairs(groups, [[2, 1]])).toEqual([{ positions: [1, 6], subject: 'bottle' }, { positions: [2, 6], subject: 'bottle' }, { positions: [3, 4], subject: 'mug' }])
    expect(repeatsWithoutPairs(groups, [])).toEqual(groups)
    expect(repeatsWithoutPairs([{ positions: [1, 2] }], [[1, 2]])).toEqual([])
  })

  it('no repeats is a verdict; an unreadable, cut-off or unkeyed check is unavailable, never "no repeats"', async () => {
    mocks.callOpenRouterVisionWithFinishReason.mockResolvedValueOnce(stop(JSON.stringify({ repeats: [] })))
    expect(await findRepeatedCarouselPictures(await deck([1, 2]))).toEqual({ status: 'checked', repeats: [], unrelated: [], pictures: [] })
    mocks.callOpenRouterVisionWithFinishReason.mockResolvedValueOnce(stop('they look alike'))
    expect(await findRepeatedCarouselPictures(await deck([1, 2]))).toMatchObject({ status: 'unavailable' })
    mocks.callOpenRouterVisionWithFinishReason.mockResolvedValueOnce(stop('{"repeats":[{"slides":[1,2', 'length'))
    expect(await findRepeatedCarouselPictures(await deck([1, 2]))).toEqual({ status: 'unavailable', reason: 'repeat check unfinished (finish_reason=length)' })
    vi.stubEnv('OPENROUTER_API_KEY', '')
    expect(await findRepeatedCarouselPictures(await deck([1, 2]))).toMatchObject({ status: 'unavailable' })
    expect(mocks.callOpenRouterVisionWithFinishReason).toHaveBeenCalledTimes(3)
  })

  it('ENG-1579 — in the same call, one new subject per repeated or off-copy slide, all different; a thing for a photographic deck', async () => {
    mocks.callOpenRouterVisionWithFinishReason.mockResolvedValueOnce(stop(JSON.stringify({
      repeats: [{ slides: [2, 3], subject: 'gold coins' }],
      pictures: [{ slide: 2, shows: 'gold coins' }, { slide: 3, shows: 'gold coins' }],
      instead: [{ slide: 3, subject: ' a brass gavel ' }, { slide: 2, subject: 'a ledger' }, { slide: 3, subject: 'a second one' }, { slide: 2 }, { slide: 9, subject: 'never shown' }],
    })))
    expect(await findRepeatedCarouselPictures(await deck([1, 2, 3]), { thingsOnly: true })).toEqual({
      status: 'checked',
      repeats: [{ positions: [2, 3], subject: 'gold coins' }],
      unrelated: [],
      pictures: [{ position: 2, shows: 'gold coins' }, { position: 3, shows: 'gold coins' }],
      instead: [{ position: 2, subject: 'a ledger' }, { position: 3, subject: 'a brass gavel' }],
    })
    expect(mocks.callOpenRouterVisionWithFinishReason).toHaveBeenCalledTimes(1)
    const [system, , shape] = mocks.callOpenRouterVisionWithFinishReason.mock.calls[0] as [string, unknown, string]
    expect(system).toContain('for EVERY slide in a repeat group and every unrelated slide, name ONE new picture subject')
    expect(system).toContain('AND from every other new subject you name')
    // ENG-2233 — the real thing the slide names, not a symbolic prop.
    expect(system).toContain('another view of the named product, vehicle, object, building, place or scene its words are about')
    expect(shape).toContain('"instead"')
    mocks.callOpenRouterVisionWithFinishReason.mockResolvedValueOnce(stop(JSON.stringify({ repeats: [] })))
    await findRepeatedCarouselPictures(await deck([1, 2]))
    expect(mocks.callOpenRouterVisionWithFinishReason.mock.calls[1][0]).not.toContain('no people, no writing')
  })

  it('ENG-1579 (review) — a malformed suggestion list never costs the verdict: the repeat groups still come back', async () => {
    const groups = { repeats: [{ slides: [2, 3], subject: 'gold coins' }], pictures: [{ slide: 2, shows: 'gold coins' }] }
    const expected = { status: 'checked', repeats: [{ positions: [2, 3], subject: 'gold coins' }], unrelated: [], pictures: [{ position: 2, shows: 'gold coins' }] }
    mocks.callOpenRouterVisionWithFinishReason.mockResolvedValueOnce(stop(JSON.stringify({ ...groups, instead: null })))
    expect(await findRepeatedCarouselPictures(await deck([1, 2, 3]))).toEqual(expected)
    mocks.callOpenRouterVisionWithFinishReason.mockResolvedValueOnce(stop(JSON.stringify({ ...groups, instead: [{ slide: '3', subject: 'a gavel' }, { slide: 2, subject: 'a ledger' }] })))
    expect(await findRepeatedCarouselPictures(await deck([1, 2, 3]))).toEqual({ ...expected, instead: [{ position: 2, subject: 'a ledger' }] })
    mocks.callOpenRouterVisionWithFinishReason.mockResolvedValueOnce(stop(JSON.stringify({ ...groups, instead: [{ slide: 3, subject: 'x'.repeat(250) }] })))
    expect(await findRepeatedCarouselPictures(await deck([1, 2, 3]))).toEqual(expected)
    mocks.callOpenRouterVisionWithFinishReason.mockResolvedValueOnce(stop(JSON.stringify({ ...groups, instead: 'a gavel' })))
    expect(await findRepeatedCarouselPictures(await deck([1, 2, 3]))).toEqual(expected)
  })

  it('ENG-1822 — asked for lettering too: slides in another typeface family than slide 1, never slide 1, each once; larger thumbnails', async () => {
    mocks.callOpenRouterVisionWithFinishReason.mockResolvedValueOnce(stop(JSON.stringify({ repeats: [], type_mismatch: [{ slide: 3, note: 'serif body' }, { slide: 1 }, { slide: 3 }, { slide: 9 }] })))
    const got = await findRepeatedCarouselPictures(await deck([1, 2, 3]), { typeCheck: true })
    expect(got).toMatchObject({ status: 'checked', typeMismatch: [{ position: 3, note: 'serif body' }] })
    const [system, , shape] = mocks.callOpenRouterVisionWithFinishReason.mock.calls[0] as [string, unknown, string]
    expect(system).toContain('look only at the LETTERING')
    expect(shape).toContain('"type_mismatch"')
    // Not asked: no lettering rule, no field, and an unexpected field is ignored.
    mocks.callOpenRouterVisionWithFinishReason.mockResolvedValueOnce(stop(JSON.stringify({ repeats: [], type_mismatch: [{ slide: 2 }] })))
    const plain = await findRepeatedCarouselPictures(await deck([1, 2]))
    expect(plain).not.toHaveProperty('typeMismatch')
    expect(mocks.callOpenRouterVisionWithFinishReason.mock.calls[1][0]).not.toContain('LETTERING')
  })

  it('ENG-1822 — a malformed lettering list never costs the picture verdict', async () => {
    mocks.callOpenRouterVisionWithFinishReason.mockResolvedValueOnce(stop(JSON.stringify({ repeats: [{ slides: [1, 2], subject: 'coins' }], type_mismatch: 'nope' })))
    expect(await findRepeatedCarouselPictures(await deck([1, 2]), { typeCheck: true })).toMatchObject({ status: 'checked', repeats: [{ positions: [1, 2], subject: 'coins' }] })
  })

  it('a single slide has nothing to repeat: no call', async () => {
    expect(await findRepeatedCarouselPictures(await deck([1]))).toEqual({ status: 'checked', repeats: [], unrelated: [], pictures: [] })
    expect(mocks.callOpenRouterVisionWithFinishReason).not.toHaveBeenCalled()
  })
})

describe('ENG-2233 PR B — a style set whose pictures are all drawings', () => {
  const drawn = { status: 'found' as const, mediaType: 'generated_illustration' as const, box: { x: 0, y: 0, width: 1, height: 0.6 }, area: 0.6, confidence: 0.9, fit: 'cover' as const, evidence: '', photoreal: false }
  it('reads drawn only when every reference read with a picture is artwork no reader would take for a photo', () => {
    expect(styleReferencesReadDrawn([drawn])).toBe(true)
    expect(styleReferencesReadDrawn([drawn, { status: 'none' }, { status: 'unavailable', reason: 'timeout' }])).toBe(true)
    expect(styleReferencesReadDrawn([drawn, { ...drawn, mediaType: 'editorial_photo', photoreal: true }])).toBe(false)
    // "Generated" but photoreal, or not said: not a drawing.
    expect(styleReferencesReadDrawn([{ ...drawn, photoreal: true }])).toBe(false)
    expect(styleReferencesReadDrawn([{ ...drawn, photoreal: undefined }])).toBe(false)
    // Nothing read with a picture: no verdict, photographic as before.
    expect(styleReferencesReadDrawn([])).toBe(false)
    expect(styleReferencesReadDrawn([{ status: 'none' }, { ...drawn, confidence: 0.2 }])).toBe(false)
  })
})

describe('ENG-2231 staging (Design 13 Dark Line-Art Explainer) — a photo cover, line-art inside pages', () => {
  // The four reads stored on staging (variants 260feea5 / ecc03f81 / a94c91e8): the cover reference is a
  // photograph, the inside references are line art; the third has no picture.
  const box = { x: 0, y: 0, width: 1, height: 0.6 }
  const cover = { status: 'found' as const, mediaType: 'editorial_photo' as const, box, area: 0.77, confidence: 0.94, fit: 'cover' as const, evidence: '', photoreal: true }
  const lineArt = (area: number) => ({ status: 'found' as const, mediaType: 'generated_illustration' as const, box, area, confidence: 0.95, fit: 'cover' as const, evidence: '', photoreal: false })
  const probes = new Map<string, Parameters<typeof styleReferencesReadDrawn>[0][number] | null>([
    ['cover.jpg', cover],
    ['inside-2.jpg', lineArt(0.4074)],
    ['inside-3.jpg', { status: 'none' }],
    ['inside-4.jpg', lineArt(0.2898)],
  ])

  it('the inside pages read drawn; the cover keeps its photograph', () => {
    // The whole-set rule (what staging ran) reads the set photographic.
    expect(styleReferencesReadDrawn([...probes.values()].filter((probe) => probe !== null))).toBe(false)
    expect(styleSetDrawnByPage({ probes, coverUrl: 'cover.jpg' })).toEqual({ cover: false, inside: true, read: 4, drawnUrls: ['inside-2.jpg', 'inside-4.jpg'] })
  })

  it('a whole-drawn set is drawn throughout; an inside photo keeps the inside photographic', () => {
    const allDrawn = new Map([...probes].map(([url, probe]) => [url, url === 'cover.jpg' ? lineArt(0.7) : probe]))
    expect(styleSetDrawnByPage({ probes: allDrawn, coverUrl: 'cover.jpg' })).toMatchObject({ cover: true, inside: true })
    const insidePhoto = new Map([...probes, ['inside-4.jpg', { ...cover, area: 0.4 }]])
    expect(styleSetDrawnByPage({ probes: insidePhoto, coverUrl: 'cover.jpg' })).toMatchObject({ cover: false, inside: false })
  })

  it('too few references read gives no verdict', () => {
    const unread = new Map([...probes].map(([url, probe]) => [url, url === 'inside-2.jpg' ? probe : null]))
    expect(styleSetDrawnByPage({ probes: unread, coverUrl: 'cover.jpg' })).toMatchObject({ cover: false, inside: false })
  })
})
