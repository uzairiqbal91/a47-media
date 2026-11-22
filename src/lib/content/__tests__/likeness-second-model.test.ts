/**
 * ENG-2231 PR B (Andre, 22 Nov) — a likeness of a named real person that its image model refuses is tried ONCE on
 * one other model (Nano Banana Pro after Flare, else Flare; never Seedream). Refused again, or with no time for the
 * second, the picture shows no person and the slide carries the note `ai_person_likeness_refused`, never the hold.
 * Every other picture keeps ENG-615: a refusal is never sent to another vendor.
 */
import sharp from 'sharp'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ generateGraphicImage: vi.fn(), checkGeneratedFigure: vi.fn(), isSeedreamConfigured: vi.fn(), probe: vi.fn() }))
vi.mock('@/lib/content/extract-carousel-media-layer', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/content/extract-carousel-media-layer')>()),
  probeCarouselSlideMedia: (...args: unknown[]) => mocks.probe(...args),
}))
vi.mock('@/lib/ai/generate-graphic-image', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/ai/generate-graphic-image')>()),
  generateGraphicImage: mocks.generateGraphicImage,
}))
vi.mock('@/lib/content/generated-figure-check', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/content/generated-figure-check')>()),
  checkGeneratedFigure: mocks.checkGeneratedFigure,
}))
vi.mock('@/lib/ai/seedream', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/ai/seedream')>()),
  isSeedreamConfigured: mocks.isSeedreamConfigured,
}))

import { resolveAiAsset } from '../render-html-carousel'
import { withoutRefusedLikeness } from '../render-ai-reference-carousel'
import { AI_PERSON_LIKENESS_CODE, AI_PERSON_LIKENESS_REFUSED_CODE } from '../no-photo-picture-subject'
import { slidePhotoReasons } from '../piece-review-sources'
import { rescueSlidePicture } from '../carousel-rescue-picture'
import { isImageRefusal, likenessRefusal, likenessSecondModel, likenessSecondModelFits, LIKENESS_SECOND_MODEL_USAGE_TAG } from '@/lib/ai/likeness-second-model'
import { FALLBACK_RUNG_RESERVE_MS, MIN_LADDER_RUNG_MS } from '@/lib/ai/graphic-ladder-limits'
import type { CarouselRenderSlide } from '../carousel-render-contract'

const BASE = {
  position: 3,
  total: 9,
  articleTitle: 'Al Ittihad Road upgrade targets shorter Dubai-Sharjah journeys',
  headline: 'Not your whole Dubai-Sharjah drive',
  body: 'The three-minute target is for key routes in the project area.',
  brandContext: 'Black and red editorial look.',
  referenceImageUrls: ['https://cdn.example/brand-1.jpg'],
  fallbackReason: 'no_eligible_real_image' as const,
  candidateCount: 0,
  model: 'gpt-image-2.5-flare' as const,
}
const LIKENESS = { personLikeness: ['Mattar Al Tayer'], personConfirmed: true, pictureRegister: 'photographic' as const }

function refusal(model: string, message = 'rejected by the safety system'): Error {
  return Object.assign(new Error(message), { name: 'GraphicModerationError', model })
}

async function painted(): Promise<Buffer> {
  return sharp({ create: { width: 400, height: 500, channels: 3, background: '#444444' } }).png().toBuffer()
}

const generated = async (model: string) => ({ bytes: await painted(), contentType: 'image/png', model, referenceTrace: [], fellBackFrom: [] })

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

beforeEach(() => {
  vi.stubEnv('OPENROUTER_API_KEY', 'test-key')
  mocks.isSeedreamConfigured.mockReset().mockReturnValue(false)
  mocks.generateGraphicImage.mockReset()
  mocks.checkGeneratedFigure.mockReset().mockResolvedValue({ status: 'clear', confidence: 0.9 })
  mocks.probe.mockReset().mockResolvedValue({ status: 'found', mediaType: 'stock_photo', photoreal: true, confidence: 0.9, area: 0.9, people: false, signage: false, buildings: false, writing: false })
})

describe('the helpers', () => {
  it('the second model: Nano Banana Pro after Flare, Flare after anything else, never Seedream', () => {
    expect(likenessSecondModel('gpt-image-2.5-flare')).toBe('nano-banana-pro')
    expect(likenessSecondModel('nano-banana-pro')).toBe('gpt-image-2.5-flare')
    expect(likenessSecondModel('seedream')).toBe('gpt-image-2.5-flare')
    expect(likenessSecondModel(undefined)).toBe('gpt-image-2.5-flare')
  })

  it('one refusal reading: the ladder\'s and the edit fallback\'s (Gemini PROHIBITED_CONTENT, a content filter, copyright)', () => {
    expect(isImageRefusal(refusal('gpt-image-2.5-flare'))).toBe(true)
    expect(isImageRefusal(new Error('Gemini finishReason PROHIBITED_CONTENT'))).toBe(true)
    expect(isImageRefusal(new Error('blocked by the content filter'))).toBe(true)
    expect(isImageRefusal(new Error('may be related to copyright restrictions'))).toBe(true)
    expect(isImageRefusal(new Error('fetch failed: ECONNRESET'))).toBe(false)
    expect(isImageRefusal(new Error('Seedream API error 503'))).toBe(false)
  })

  it('which model refused is read from the error, never guessed from the request', () => {
    expect(likenessRefusal(refusal('nano-banana-pro'))).toEqual({ refusedBy: 'nano-banana-pro', refusedModels: ['nano-banana-pro'] })
    // A ladder that failed on every rung: only the rung whose own error reads as a refusal counts.
    const exhausted = Object.assign(new Error('Image generation failed on every configured provider'), {
      name: 'GraphicLadderExhaustedError',
      fellBackFrom: [{ model: 'gpt-image-2.5-flare', error: 'timeout after 90 s' }, { model: 'nano-banana-pro', error: 'finishReason PROHIBITED_CONTENT' }],
    })
    expect(likenessRefusal(exhausted)).toEqual({ refusedBy: 'nano-banana-pro', refusedModels: ['nano-banana-pro'] })
    // An outage is never a refusal, whatever the request.
    expect(likenessRefusal(Object.assign(new Error('all failed'), { fellBackFrom: [{ model: 'gpt-image-2.5-flare', error: 'fetch failed' }] }))).toBeNull()
    // A bare error counts only on a paint pinned to one model.
    expect(likenessRefusal(new Error('PROHIBITED_CONTENT'))).toBeNull()
    expect(likenessRefusal(new Error('PROHIBITED_CONTENT'), 'nano-banana-pro')).toEqual({ refusedBy: 'nano-banana-pro', refusedModels: ['nano-banana-pro'] })
  })

  it('the second model starts only with a real rung (and what must follow it) left', () => {
    expect(likenessSecondModelFits(MIN_LADDER_RUNG_MS)).toBe(true)
    expect(likenessSecondModelFits(MIN_LADDER_RUNG_MS - 1)).toBe(false)
    expect(likenessSecondModelFits(MIN_LADDER_RUNG_MS + 9_999, 10_000)).toBe(false)
  })
})

describe('resolveAiAsset — a refused likeness', () => {
  it('Flare refuses: Nano Banana Pro alone (no ladder) makes it, still held, and the record names both', async () => {
    mocks.generateGraphicImage
      .mockRejectedValueOnce(refusal('gpt-image-2.5-flare'))
      .mockResolvedValueOnce(await generated('nano-banana-pro'))
    const result = await resolveAiAsset({ ...BASE, ...LIKENESS })
    expect(mocks.generateGraphicImage).toHaveBeenCalledTimes(2)
    const second = mocks.generateGraphicImage.mock.calls[1][0]
    expect(second).toMatchObject({ model: 'nano-banana-pro', fallbackModels: [], usageTag: LIKENESS_SECOND_MODEL_USAGE_TAG })
    expect(String(second.prompt)).toContain('Mattar Al Tayer')
    expect(result.resolvedImageUrl).toMatch(/^data:image\/png/)
    expect(result.asset.reasonCodes).toContain(AI_PERSON_LIKENESS_CODE)
    expect(result.asset.reasonCodes).not.toContain(AI_PERSON_LIKENESS_REFUSED_CODE)
    expect(result.asset.likenessModelFallback).toEqual({ refused_by: 'gpt-image-2.5-flare', made_by: 'nano-banana-pro' })
    expect(result.asset.generationModel).toBe('nano-banana-pro')
  })

  it('a Gemini PROHIBITED_CONTENT answer counts as a refusal too', async () => {
    mocks.generateGraphicImage
      .mockRejectedValueOnce(new Error('nano-banana-pro: finishReason PROHIBITED_CONTENT'))
      .mockResolvedValueOnce(await generated('gpt-image-2.5-flare'))
    const result = await resolveAiAsset({ ...BASE, ...LIKENESS, model: 'nano-banana-pro' })
    expect(mocks.generateGraphicImage.mock.calls[1][0]).toMatchObject({ model: 'gpt-image-2.5-flare', fallbackModels: [] })
    expect(result.asset.reasonCodes).toContain(AI_PERSON_LIKENESS_CODE)
  })

  it('both refuse: a picture with NO person, under the figure ban, with the refusal note and no hold', async () => {
    mocks.generateGraphicImage
      .mockRejectedValueOnce(refusal('gpt-image-2.5-flare'))
      .mockRejectedValueOnce(refusal('nano-banana-pro'))
      .mockResolvedValueOnce(await generated('gpt-image-2.5-flare'))
    const result = await resolveAiAsset({ ...BASE, ...LIKENESS, pictureWanted: 'a real photo of Mattar Al Tayer' })
    expect(mocks.generateGraphicImage).toHaveBeenCalledTimes(3)
    const third = mocks.generateGraphicImage.mock.calls[2][0]
    // The no-person picture goes to the slide's own model, not the second one, and asks for nobody.
    expect(third.usageTag).not.toBe(LIKENESS_SECOND_MODEL_USAGE_TAG)
    expect(String(third.prompt)).not.toContain('a real photo of Mattar Al Tayer')
    expect(result.resolvedImageUrl).toMatch(/^data:image\/png/)
    expect(result.asset.reasonCodes).toContain(AI_PERSON_LIKENESS_REFUSED_CODE)
    expect(result.asset.reasonCodes).not.toContain(AI_PERSON_LIKENESS_CODE)
    expect(result.asset.personLikeness).toBeUndefined()
    expect(result.asset.figureBan).toBe('slide')
    expect(result.asset.rationale).toContain('gpt-image-2.5-flare refused to make Mattar Al Tayer, and nano-banana-pro refused too')
  })

  it('an "illustrations with people" deck: the no-person picture is never a sketch of the person', async () => {
    mocks.generateGraphicImage
      .mockRejectedValueOnce(refusal('gpt-image-2.5-flare'))
      .mockRejectedValueOnce(refusal('nano-banana-pro'))
      .mockResolvedValueOnce(await generated('gpt-image-2.5-flare'))
    mocks.probe.mockResolvedValue({ status: 'found', mediaType: 'generated_illustration', photoreal: false, confidence: 0.9, area: 0.9, people: false, signage: false, buildings: false, writing: false })
    const result = await resolveAiAsset({ ...BASE, personLikeness: ['Mattar Al Tayer'], personConfirmed: true, personSketch: true, pictureRegister: 'illustration' })
    const third = mocks.generateGraphicImage.mock.calls[2][0]
    expect(String(third.prompt)).not.toContain('THE REAL PERSON, AS A SKETCH')
    // The figure ban is back on, so the no-person picture is checked for a figure.
    expect(mocks.checkGeneratedFigure).toHaveBeenCalled()
    expect(result.asset.reasonCodes).toContain(AI_PERSON_LIKENESS_REFUSED_CODE)
    expect(result.asset.reasonCodes).not.toContain('requested_person_sketch')
  })

  it('no time for the second model: no second try, the slide gives up on the person', async () => {
    let now = 1_800_000_000_000
    vi.spyOn(Date, 'now').mockImplementation(() => now)
    mocks.generateGraphicImage.mockImplementation(async () => {
      now += 10_000
      throw refusal('gpt-image-2.5-flare')
    })
    const result = await resolveAiAsset({ ...BASE, ...LIKENESS, budgetMs: FALLBACK_RUNG_RESERVE_MS + 5_000 })
    expect(mocks.generateGraphicImage.mock.calls.some((call) => call[0].usageTag === LIKENESS_SECOND_MODEL_USAGE_TAG)).toBe(false)
    expect(result.resolvedImageUrl).toBeUndefined()
    expect(result.asset.reasonCodes).toContain(AI_PERSON_LIKENESS_REFUSED_CODE)
    expect(result.asset.reasonCodes).not.toContain(AI_PERSON_LIKENESS_CODE)
    expect(result.asset.figureBan).toBe('slide')
    expect(result.asset.rationale).toContain('there was no time to try another model')
  })

  it('a picture that is not a likeness: a refusal still stops, never a second model (ENG-615)', async () => {
    mocks.generateGraphicImage.mockRejectedValue(refusal('gpt-image-2.5-flare'))
    const result = await resolveAiAsset({ ...BASE, pictureRegister: 'photographic' })
    expect(mocks.generateGraphicImage).toHaveBeenCalledTimes(1)
    expect(result.resolvedImageUrl).toBeUndefined()
    expect(result.asset.reasonCodes).toEqual(['picture_failed_moderation'])
    expect(result.asset.reasonCodes).not.toContain(AI_PERSON_LIKENESS_REFUSED_CODE)
  })

  it('a likeness that failed on availability (not a refusal) is not shopped either', async () => {
    mocks.generateGraphicImage.mockRejectedValue(new Error('fetch failed: ECONNRESET'))
    const result = await resolveAiAsset({ ...BASE, ...LIKENESS })
    expect(mocks.generateGraphicImage).toHaveBeenCalledTimes(1)
    expect(result.asset.reasonCode).toBe('ai_generation_failed')
    expect(result.asset.figureBan).toBe('slide')
  })
})

describe('the painted slide every model refused', () => {
  const slide = {
    position: 2,
    kind: 'body',
    headline: 'The board accepted the resignation',
    body: 'Body.',
    asset: {
      assetType: 'typographic_fallback',
      reasonCode: 'no_semantic_image_match',
      reasonCodes: ['photo_desk_no_photo_artwork', AI_PERSON_LIKENESS_CODE],
      personLikeness: { names: ['Mattar Al Tayer'], depiction: 'photo_real' },
    },
  } as unknown as CarouselRenderSlide

  it('drops the person and the hold, keeps the figure ban, and says why', () => {
    const stripped = withoutRefusedLikeness(slide, 'gpt-image-2.5-flare refused to make Mattar Al Tayer, and nano-banana-pro refused too, so the picture shows no person.')
    expect(stripped.asset.personLikeness).toBeUndefined()
    expect(stripped.asset.figureBan).toBe('slide')
    expect(stripped.asset.reasonCodes).toContain(AI_PERSON_LIKENESS_REFUSED_CODE)
    expect(stripped.asset.reasonCodes).not.toContain(AI_PERSON_LIKENESS_CODE)
    expect(stripped.asset.rationale).toContain('refused to make Mattar Al Tayer')
  })

  it('a rescue picture keeps the refusal note and its sentence', async () => {
    const stripped = withoutRefusedLikeness(slide, 'gpt-image-2.5-flare refused to make Mattar Al Tayer, and nano-banana-pro refused too, so the picture shows no person.')
    const ai = vi.fn().mockResolvedValue({ resolvedImageUrl: 'data:image/png;base64,AAAA', asset: { assetType: 'ai_fallback', reasonCode: 'no_eligible_real_image', reasonCodes: [], rationale: 'A photo-style picture of the road works.' } })
    const rescued = await rescueSlidePicture({ slide: stripped, total: 5, articleTitle: 'x', deps: { ai, stock: vi.fn() } })
    expect(ai.mock.calls[0][0]).not.toHaveProperty('personLikeness')
    expect(rescued!.asset.reasonCodes).toContain(AI_PERSON_LIKENESS_REFUSED_CODE)
    expect(rescued!.asset.rationale).toContain('nano-banana-pro refused too')
  })

  it('the review panel says the image models refused the person, then what the slide got', () => {
    const record = {
      position: 2,
      photo_desk: { outcome: 'no_photo_passed', considered: 0, rejected: [] },
      picture_register: 'photographic',
      reason_codes: ['photo_desk_no_photo_artwork', AI_PERSON_LIKENESS_REFUSED_CODE],
      content_asset: { asset_type: 'typographic_fallback', reason_code: 'no_semantic_image_match', reason_codes: ['photo_desk_no_photo_artwork', AI_PERSON_LIKENESS_REFUSED_CODE] },
    }
    const [reason] = slidePhotoReasons({ render_metadata: { qa_snapshot: { slides: [record] } } })
    expect(reason.why).toContain('the image model refused to make one')
  })
})

describe('ENG-2231 staging test switch', () => {
  it('forces likeness refusals only on staging, only for the named workspace', async () => {
    const { likenessRefusalForcedForTests } = await import('@/lib/ai/likeness-second-model')
    const env = (vars: Record<string, string>) => vars as unknown as NodeJS.ProcessEnv
    const on = { A47_FORCE_LIKENESS_REFUSAL_WORKSPACE: 'ws-test', VERCEL_ENV: 'preview' }
    expect(likenessRefusalForcedForTests('ws-test', env(on))).toBe(true)
    expect(likenessRefusalForcedForTests('ws-other', env(on))).toBe(false)
    expect(likenessRefusalForcedForTests(null, env(on))).toBe(false)
    expect(likenessRefusalForcedForTests('ws-test', env({ ...on, VERCEL_ENV: 'production' }))).toBe(false)
    expect(likenessRefusalForcedForTests('ws-test', env({ A47_FORCE_LIKENESS_REFUSAL_WORKSPACE: 'ws-test' }))).toBe(false)
    expect(likenessRefusalForcedForTests('ws-test', env({ VERCEL_ENV: 'preview' }))).toBe(false)
  })
})
