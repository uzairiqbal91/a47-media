/**
 * ENG-856 (Andre, 27 Sept) — "real photos, no illustrations": a picture slide no real photo covers
 * is TEXT-ONLY, never a generated picture, and the chat names it. Staging 92e98e46 (26 Sept) had the
 * ask and shipped three AI illustrations on slides 1–3 (`ai_fallback`), because the intent had
 * nowhere to carry "no illustrations".
 *
 * ENG-2038 (Andre, 11 Nov) reverses the text-only half: "No slide should be empty", everywhere, and AI
 * pictures look like real photos (never a real person). An uncovered picture slide now takes a
 * PHOTO-STYLE generated picture under "no illustrations" too; only "illustrations only" still draws.
 *
 * The context loader runs for real over faked search, matcher and painter, so what is asserted is
 * what the render would place: which slides got a photo, which a picture, which went text-only.
 */
import sharp from 'sharp'
import type { SupabaseClient } from '@supabase/supabase-js'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_CAROUSEL_STYLE_PROFILE } from '@/lib/content/carousel-style-profile'

const mocks = vi.hoisted(() => ({
  generateGraphicImage: vi.fn(),
  safeFetch: vi.fn(),
  loadBrandIdentity: vi.fn(),
  resolveSourceImageUrls: vi.fn(),
  matchCarouselImages: vi.fn(),
  discoverPerplexityVisualSources: vi.fn(),
  fetchUsableSourcePhoto: vi.fn(),
  loadWorkspaceLessons: vi.fn(),
}))
// ENG-2444 — the picture brief is a model call: these renders run without one.
vi.mock('@/lib/content/carousel-picture-brief', async (original) => ({
  ...(await original<typeof import('@/lib/content/carousel-picture-brief')>()),
  planCarouselPictureBriefs: async () => ({ status: 'skipped', briefs: [] }),
}))
// ENG-981 — the workspace's lessons, as the loader reads them.
vi.mock('@/lib/learning/lessons', async (original) => ({
  ...(await original<typeof import('@/lib/learning/lessons')>()),
  loadWorkspaceLessons: mocks.loadWorkspaceLessons,
}))

// ENG-1358 — the photo-style picture's check reads every picture clean here: no model call.
vi.mock('@/lib/content/extract-carousel-media-layer', async (original) => ({
  ...(await original<typeof import('@/lib/content/extract-carousel-media-layer')>()),
  probeCarouselSlideMedia: async () => ({ status: 'found', mediaType: 'editorial_photo', confidence: 0.9, area: 0.9, photoreal: true, people: false, signage: false, buildings: false, writing: false }),
}))
vi.mock('@/lib/ai/generate-graphic-image', async (original) => ({
  ...(await original<typeof import('@/lib/ai/generate-graphic-image')>()),
  generateGraphicImage: mocks.generateGraphicImage,
}))
vi.mock('@/lib/net/safe-fetch', async (original) => ({
  ...(await original<typeof import('@/lib/net/safe-fetch')>()),
  safeFetch: mocks.safeFetch,
}))
vi.mock('@/lib/ai/mask-reference-faces', async (original) => ({
  ...(await original<typeof import('@/lib/ai/mask-reference-faces')>()),
  maskReferenceFaces: async (bytes: Buffer, mimeType: string) => ({ bytes, mimeType, facesDetected: 0, facesMasked: 0 }),
}))
vi.mock('@/lib/brand/brand-identity', async (original) => ({
  ...(await original<typeof import('@/lib/brand/brand-identity')>()),
  loadBrandIdentity: mocks.loadBrandIdentity,
}))
// The house profile with a picture on its content slides too, so all four slides are picture
// slides (the cover's top panel, an inset card on the rest). The house profile as shipped has a
// picture on the cover only; the last test uses it to show a text card is left alone.
const PICTURE_PROFILE = {
  ...DEFAULT_CAROUSEL_STYLE_PROFILE,
  slideArchetypes: DEFAULT_CAROUSEL_STYLE_PROFILE.slideArchetypes.map((archetype) =>
    archetype.role === 'text_editorial' ? { ...archetype, mediaMode: 'inset_card' as const } : archetype),
}
let profile: typeof DEFAULT_CAROUSEL_STYLE_PROFILE = PICTURE_PROFILE
vi.mock('@/lib/content/carousel-style-profile', async (original) => ({
  ...(await original<typeof import('@/lib/content/carousel-style-profile')>()),
  resolveCarouselStyleProfile: async () => profile,
  loadSelectedStyleReferenceUrls: async () => [],
}))
vi.mock('@/lib/brand/workspace-font', async (original) => ({
  ...(await original<typeof import('@/lib/brand/workspace-font')>()),
  loadWorkspaceFont: async () => null,
}))
vi.mock('@/lib/content/carousel-font-registry', async (original) => ({
  ...(await original<typeof import('@/lib/content/carousel-font-registry')>()),
  loadApprovedCarouselFont: async () => { throw new Error('no fonts in this test') },
}))
vi.mock('@/lib/content/source-image', async (original) => ({
  ...(await original<typeof import('@/lib/content/source-image')>()),
  resolveSourceImageUrls: mocks.resolveSourceImageUrls,
}))
vi.mock('@/lib/content/source-photo-validation', async (original) => ({
  ...(await original<typeof import('@/lib/content/source-photo-validation')>()),
  fetchUsableSourcePhoto: mocks.fetchUsableSourcePhoto,
}))
vi.mock('@/lib/content/carousel-image-matcher', async (original) => ({
  ...(await original<typeof import('@/lib/content/carousel-image-matcher')>()),
  matchCarouselImages: mocks.matchCarouselImages,
  extendCarouselImageMatch: async ({ previous }: { previous: unknown }) => previous,
}))
vi.mock('@/lib/content/perplexity-visual-search', async (original) => ({
  ...(await original<typeof import('@/lib/content/perplexity-visual-search')>()),
  discoverPerplexityVisualSources: mocks.discoverPerplexityVisualSources,
}))
// ENG-889 — the deck's entity classifier is a model call; these tests read the word-list fallback.
const classifyEntities = vi.hoisted(() => vi.fn())
vi.mock('@/lib/content/carousel-entity-classifier', () => ({
  classifyCarouselEntities: (...args: unknown[]) => classifyEntities(...args),
}))
vi.mock('@/lib/ai/seedream', async (original) => ({
  ...(await original<typeof import('@/lib/ai/seedream')>()),
  isSeedreamConfigured: () => false,
}))

import {
  carouselRenderDecisions,
  loadHtmlCarouselContext,
  NO_REAL_PHOTO_TEXT_ONLY,
} from '@/lib/content/render-html-carousel'
import { buildCarouselQaSnapshot, NO_ILLUSTRATIONS_TEXT_CARD_CODE } from '@/lib/content/carousel-qa-snapshot'
import { readLessonRow } from '@/lib/learning/lessons'

const PHOTO = { imageUrl: 'https://news.example/photo.jpg', sourceUrl: 'https://news.example/story', sourceName: 'News' }

/** The two rows the loader reads, with the run's format intent. */
function fakeClient(
  formatIntent: Record<string, unknown>,
  story: { bodies?: Array<string | undefined>; summary?: string } = {},
  workspaceId: string | null = null,
  /** ENG-995 — the last slide's stored role and the deck's stored meaning. */
  deck: { lastRole?: string; copyMeaning?: Record<string, unknown> } = {},
  /** ENG-977 fix-up — more of the run's metadata (the operator's brief). */
  metadata: Record<string, unknown> = {},
): SupabaseClient {
  const rows: Record<string, unknown> = {
    content_outputs: {
      id: 'output-1',
      carousel_copy: {
        slides: [1, 2, 3, 4].map((n) => ({
          content: { headline: `Headline ${n}`, body: story.bodies?.[n - 1] ?? `Body copy for slide ${n}.` },
          ...(n === 4 && deck.lastRole ? { copy_policy: { archetype_role: deck.lastRole } } : {}),
        })),
        ...(deck.copyMeaning ? { copy_meaning: deck.copyMeaning } : {}),
      },
    },
    runs: {
      client_workspace_id: workspaceId,
      metadata: { format_intent: { modality: 'carousel', description: 'A 4-slide carousel', ...formatIntent }, ...metadata },
      news: { title: 'Merger story', summary: story.summary ?? 'A merger.', sources: [] },
    },
  }
  return {
    from: (table: string) => {
      const chain = {
        select: () => chain,
        eq: () => chain,
        single: async () => ({ data: rows[table] ?? null, error: null }),
      }
      return chain
    },
  } as unknown as SupabaseClient
}

// Slide 1: the source photo matches and passes its gate. Slide 2: the same photo was refused as
// not this event (and scored too low for the real-photos ask to overrule it). Slides 3–4: no fit.
const MATCH = {
  model: 'test',
  status: 'matched',
  analyses: [],
  scores: [
    { slidePosition: 1, candidateId: 'verified-source-image-1', semanticRelevance: 0.9, entityMatch: 1, sameEvent: true, totalScore: 0.9, rationale: 'fits', reasonCodes: [] },
    { slidePosition: 2, candidateId: 'verified-source-image-1', semanticRelevance: 0.3, entityMatch: 0, sameEvent: false, totalScore: 0.3, rationale: '', reasonCodes: [] },
  ],
  gateResults: [
    { slidePosition: 1, candidateId: 'verified-source-image-1', kind: 'generic', passed: true, reasonCodes: [] },
    { slidePosition: 2, candidateId: 'verified-source-image-1', kind: 'specific_event', passed: false, reasonCodes: ['exact_event_not_confirmed'] },
  ],
  assignments: [],
}

beforeEach(async () => {
  vi.clearAllMocks()
  classifyEntities.mockResolvedValue({ status: 'unavailable', reason: 'not called in this test' })
  vi.stubEnv('OPENROUTER_API_KEY', 'test-key')
  mocks.loadBrandIdentity.mockResolvedValue({
    name: 'Test Brand',
    referenceImageUrls: [],
    adHocReferenceCount: 0,
    visualIdentity: {},
    palette: [],
    colors: null,
    paletteDirective: 'Navy and white.',
    lensVoiceBrief: null,
    logoPlacement: null,
  })
  mocks.safeFetch.mockImplementation(async () => new Response(new Uint8Array([1, 2, 3]) as unknown as BodyInit))
  mocks.resolveSourceImageUrls.mockResolvedValue([PHOTO])
  mocks.matchCarouselImages.mockResolvedValue(MATCH)
  mocks.discoverPerplexityVisualSources.mockResolvedValue({ provider: 'openrouter', model: 'test', status: 'skipped', requestedImages: 0, candidatePages: [] })
  const photo = await sharp({ create: { width: 40, height: 50, channels: 3, background: '#3366aa' } }).png().toBuffer()
  mocks.fetchUsableSourcePhoto.mockResolvedValue(photo)
  mocks.loadWorkspaceLessons.mockResolvedValue({ ok: true, lessons: [] })
  const drawn = await sharp({ create: { width: 40, height: 50, channels: 3, background: '#e88220' } }).png().toBuffer()
  mocks.generateGraphicImage.mockResolvedValue({ bytes: drawn, contentType: 'image/png', model: 'gpt-image-2.5-flare', referenceTrace: [], fellBackFrom: [] })
})

afterEach(() => {
  vi.unstubAllEnvs()
})

async function assetsFor(formatIntent: Record<string, unknown>) {
  const context = await loadHtmlCarouselContext('run-1', fakeClient(formatIntent), undefined, {
    contentAssetModel: 'gpt-image-2.5-flare',
  })
  expect(context).not.toBeNull()
  return context!
}

describe('ENG-856 / ENG-2038 — "real photos, no illustrations": an uncovered slide is never text-only', () => {
  it('ENG-2038 — the matching photo is still placed; every other picture slide takes a photo-style picture, never text-only', async () => {
    const context = await assetsFor({ photoPolicy: 'real_photos', noIllustrations: true })
    const byPosition = new Map(context.input.slides.map((slide) => [slide.position, slide]))

    expect(byPosition.get(1)!.asset).toMatchObject({ assetType: 'real_photo', reasonCode: 'verified_source_relevant_image' })
    expect(byPosition.get(1)!.resolvedImageUrl).toMatch(/^data:image\/png;base64,/)

    // ENG-2038 (Andre, 11 Nov: "No slide should be empty") — each uncovered slide takes a photo-style
    // picture, and keeps WHY no photo fitted: slide 2's photo was not this event, slide 3 had none that fit.
    expect(byPosition.get(2)!.asset).toMatchObject({
      assetType: 'ai_fallback',
      reasonCode: 'exact_event_photo_unavailable',
      imageRegister: 'photographic',
      candidateCount: 1,
    })
    expect(byPosition.get(3)!.asset).toMatchObject({
      assetType: 'ai_fallback',
      reasonCode: 'no_semantic_image_match',
      imageRegister: 'photographic',
    })
    expect(byPosition.get(4)!.asset).toMatchObject({ assetType: 'ai_fallback', imageRegister: 'photographic' })
    for (const slide of context.input.slides) {
      expect(slide.asset.reasonCodes ?? []).not.toContain(NO_REAL_PHOTO_TEXT_ONLY)
      expect(slide.resolvedImageUrl).toBeDefined()
    }
    // A photo-style picture of a thing (ENG-2038: never a drawing), with no people, writing or places.
    expect(mocks.generateGraphicImage).toHaveBeenCalledTimes(3)
    for (const call of mocks.generateGraphicImage.mock.calls) {
      const prompt = (call[0] as { prompt: string }).prompt
      expect(prompt).toContain('PHOTOGRAPHIC-STYLE')
      expect(prompt).toContain('NO PEOPLE AT ALL')
      expect(prompt).not.toContain('an ILLUSTRATION, not a photograph')
    }
    expect(context.contentStage).toBeDefined()
    expect(context.noIllustrations).toBe(true)
    // Photos are still searched for exactly as before.
    expect(mocks.matchCarouselImages).toHaveBeenCalledTimes(1)
  })

  it('without "no illustrations" the uncovered slides take a generated picture: ENG-1358 — a photo-style one', async () => {
    const context = await assetsFor({ photoPolicy: 'real_photos' })
    const byPosition = new Map(context.input.slides.map((slide) => [slide.position, slide]))

    expect(byPosition.get(1)!.asset.assetType).toBe('real_photo')
    expect(byPosition.get(2)!.asset).toMatchObject({ assetType: 'ai_fallback', reasonCode: 'exact_event_photo_unavailable', imageRegister: 'photographic' })
    expect(byPosition.get(3)!.asset).toMatchObject({ assetType: 'ai_fallback', reasonCode: 'no_semantic_image_match', imageRegister: 'photographic' })
    expect(byPosition.get(4)!.asset.assetType).toBe('ai_fallback')
    expect(mocks.generateGraphicImage).toHaveBeenCalledTimes(3)
    // Asked for as a photo-style picture of a thing: no people, writing or places, never an illustration.
    for (const call of mocks.generateGraphicImage.mock.calls) {
      const prompt = (call[0] as { prompt: string }).prompt
      expect(prompt).toContain('PHOTOGRAPHIC-STYLE')
      expect(prompt).toContain('NO PEOPLE AT ALL')
      expect(prompt).toContain('NO INVENTED WRITING')
      // ENG-2233 — the real thing the slide names is allowed, places included.
      expect(prompt).not.toContain('NO PLACES')
      expect(prompt).not.toContain('an ILLUSTRATION, not a photograph')
    }
    for (const slide of context.input.slides) {
      expect(slide.asset.reasonCodes ?? []).not.toContain(NO_REAL_PHOTO_TEXT_ONLY)
    }
    expect(context.noIllustrations).toBeUndefined()
  })

  it('ENG-1358 — "illustrations only" keeps the generated pictures illustrated, exactly as before', async () => {
    const context = await assetsFor({ photoPolicy: 'illustrations_only' })
    const drawn = context.input.slides.filter((slide) => slide.asset.assetType === 'ai_fallback')
    expect(drawn.length).toBeGreaterThan(0)
    for (const slide of drawn) {
      expect(slide.asset).toMatchObject({ imageRegister: 'illustration' })
      expect(slide.asset.reasonCodes).toContain('illustrations_by_request')
    }
    for (const call of mocks.generateGraphicImage.mock.calls) {
      expect((call[0] as { prompt: string }).prompt).toContain('an ILLUSTRATION, not a photograph')
    }
  })

  it('ENG-2038 — a "no illustrations" slide painted unattended (ENG-917) is now a photo-style picture, not an illustration', async () => {
    const context = await loadHtmlCarouselContext('run-1', fakeClient({ photoPolicy: 'real_photos', noIllustrations: true }), undefined, {
      contentAssetModel: 'gpt-image-2.5-flare',
      noPhotoArtwork: { by: 'unattended' },
    })
    const drawn = context!.input.slides.filter((slide) => slide.asset.assetType === 'ai_fallback')
    expect(drawn.length).toBeGreaterThan(0)
    for (const slide of drawn) {
      expect(slide.asset).toMatchObject({ imageRegister: 'photographic' })
      expect(slide.asset.reasonCodes).toContain('no_real_photo_artwork_unattended')
    }
    for (const call of mocks.generateGraphicImage.mock.calls) {
      const prompt = (call[0] as { prompt: string }).prompt
      expect(prompt).toContain('PHOTOGRAPHIC-STYLE')
      expect(prompt).toContain('NO PEOPLE AT ALL')
      expect(prompt).not.toContain('an ILLUSTRATION, not a photograph')
    }
  })

  it('a tampered intent cannot turn it on without a photo-placing policy', async () => {
    const context = await assetsFor({ noIllustrations: true })
    expect(context.noIllustrations).toBeUndefined()
    expect(context.input.slides.some((slide) => slide.asset.reasonCodes?.includes(NO_REAL_PHOTO_TEXT_ONLY))).toBe(false)
  })

  it('ENG-2038 — the record says so: the variant decisions carry the picture and its reason, and the QA summary names no text-only slide', async () => {
    const context = await assetsFor({ photoPolicy: 'real_photos', noIllustrations: true })
    const decisions = carouselRenderDecisions(context.input.slides)
    expect(decisions.filter((decision) => decision.reasonCodes?.includes(NO_REAL_PHOTO_TEXT_ONLY))).toEqual([])
    const drawn = decisions.filter((decision) => decision.assetType === 'ai_fallback')
    expect(drawn.map((decision) => [decision.position, decision.assetType, decision.reasonCode])).toEqual([
      [2, 'ai_fallback', 'exact_event_photo_unavailable'],
      [3, 'ai_fallback', 'no_semantic_image_match'],
      [4, 'ai_fallback', 'no_semantic_image_match'],
    ])
    expect(decisions[0]).toMatchObject({ position: 1, assetType: 'real_photo' })

    const snapshot = buildCarouselQaSnapshot({
      runId: 'run-1',
      contentOutputId: 'output-1',
      phase: 'complete',
      expectedSlideCount: 4,
      imageUrls: ['u1', 'u2', 'u3', 'u4'],
      renderMetadata: {
        asset_decisions: context.input.slides.map((slide) => ({
          position: slide.position,
          asset_type: slide.asset.assetType,
          reason_code: slide.asset.reasonCode,
          reason_codes: slide.asset.reasonCodes,
        })),
      },
    })
    expect(snapshot.safeSummary).not.toContain('text-only')
    expect(snapshot.reasonCodes).not.toContain(NO_REAL_PHOTO_TEXT_ONLY)
    expect(snapshot.reasonCodes).not.toContain('typographic_fallback_used')
    expect(snapshot.slides[0].reasonCodes).not.toContain(NO_REAL_PHOTO_TEXT_ONLY)
  })

  it('ENG-2038 — a text card by layout stays a text card (no story picture), and a lone uncovered cover takes a photo-style picture', async () => {
    profile = DEFAULT_CAROUSEL_STYLE_PROFILE
    try {
      mocks.matchCarouselImages.mockResolvedValue({ ...MATCH, scores: [], gateResults: [] })
      const context = await assetsFor({ photoPolicy: 'real_photos', noIllustrations: true })
      const [cover, ...rest] = context.input.slides
      expect(cover.asset).toMatchObject({ assetType: 'ai_fallback', reasonCode: 'no_semantic_image_match', imageRegister: 'photographic' })
      expect(cover.asset.reasonCodes ?? []).not.toContain(NO_REAL_PHOTO_TEXT_ONLY)
      // A text card by layout is still a text card: no photo was searched for it and no story picture
      // is generated for it. ENG-2038 — "no illustrations" no longer marks it no-picture (ENG-981's
      // NO_ILLUSTRATIONS_TEXT_CARD_CODE): it reads exactly as an unattended run's text card did.
      for (const slide of rest) {
        expect(slide.asset).toEqual({ assetType: 'typographic_fallback', reasonCode: 'layout_has_no_picture' })
        expect(slide.asset.reasonCodes ?? []).not.toContain(NO_ILLUSTRATIONS_TEXT_CARD_CODE)
        expect(slide.asset.reasonCodes ?? []).not.toContain(NO_REAL_PHOTO_TEXT_ONLY)
        expect(slide.resolvedImageUrl).toBeUndefined()
      }
      // Only the cover's picture is generated.
      expect(mocks.generateGraphicImage).toHaveBeenCalledTimes(1)
    } finally {
      profile = PICTURE_PROFILE
    }
  })

  it('an unattended "no illustrations" run leaves a text card as before (ENG-917: artwork, no operator to ask)', async () => {
    profile = DEFAULT_CAROUSEL_STYLE_PROFILE
    try {
      const context = await loadHtmlCarouselContext('run-1', fakeClient({ photoPolicy: 'real_photos', noIllustrations: true }), undefined, {
        contentAssetModel: 'gpt-image-2.5-flare',
        noPhotoArtwork: { by: 'unattended' },
      })
      for (const slide of context!.input.slides.slice(1)) {
        expect(slide.asset).toEqual({ assetType: 'typographic_fallback', reasonCode: 'layout_has_no_picture' })
      }
    } finally {
      profile = PICTURE_PROFILE
    }
  })

  it('without "no illustrations" a text card is left exactly as before (ENG-889 keeps STYLE\'s picture)', async () => {
    profile = DEFAULT_CAROUSEL_STYLE_PROFILE
    try {
      const context = await assetsFor({ photoPolicy: 'real_photos' })
      for (const slide of context.input.slides.slice(1)) {
        expect(slide.asset).toEqual({ assetType: 'typographic_fallback', reasonCode: 'layout_has_no_picture' })
      }
    } finally {
      profile = PICTURE_PROFILE
    }
  })

  // ENG-889 — the painter now keeps STYLE's picture on a slide with no story picture. A text card
  // that names a person carries the person's kind, so the painter's figure ban still reaches it.
  it('a text card that names a person carries its kind to the painter; one that names nobody reads as before', async () => {
    profile = DEFAULT_CAROUSEL_STYLE_PROFILE
    try {
      const context = await loadHtmlCarouselContext('run-1', fakeClient({}, {
        summary: 'Ben Stokes led England to the win.',
        bodies: [undefined, 'Ben Stokes batted through the final session.'],
      }), undefined, { contentAssetModel: 'gpt-image-2.5-flare' })
      const [, named, plain] = context!.input.slides
      expect(named.asset).toEqual({ assetType: 'typographic_fallback', reasonCode: 'layout_has_no_picture', subjectKind: 'named_person', figureBan: 'slide' })
      expect(plain.asset).toEqual({ assetType: 'typographic_fallback', reasonCode: 'layout_has_no_picture' })
    } finally {
      profile = PICTURE_PROFILE
    }
  })

  it('the deck\'s entity classifier decides: "unsure" guards the photo but bans no figure', async () => {
    profile = DEFAULT_CAROUSEL_STYLE_PROFILE
    classifyEntities.mockResolvedValue({ status: 'classified', kinds: { 'ben stokes': 'unsure' } })
    try {
      const deadlineAt = Date.now() + 500_000
      const context = await loadHtmlCarouselContext('run-1', fakeClient({}, {
        summary: 'Ben Stokes led England to the win.',
        bodies: [undefined, 'Ben Stokes batted through the final session.'],
      }), undefined, { contentAssetModel: 'gpt-image-2.5-flare', deadlineAt })
      // Round 3 — the render's deadline goes with it, so the call is skipped when it is near.
      expect(classifyEntities).toHaveBeenCalledWith(expect.objectContaining({ phrases: expect.arrayContaining(['Ben Stokes']), deadlineAt }))
      expect(context!.subjectRequirements[1]).toMatchObject({ kind: 'named_person', identityEntities: ['Ben Stokes'], personEntities: [] })
      expect(context!.input.slides[1].asset).toEqual({ assetType: 'typographic_fallback', reasonCode: 'layout_has_no_picture' })
      expect(context!.subjectEntityClassification).toEqual({ status: 'classified', kinds: { 'ben stokes': 'unsure' } })
    } finally {
      profile = PICTURE_PROFILE
    }
  })
})

describe('ENG-977 fix-up — off the photo desk, "no external images" searches nothing and uses no cited photo', () => {
  const brief = (text: string) => ({ generation_context: { operatorBrief: `The operator's request:\n${text}` } })

  it('ENG-2038 — no web search for photos, the cited photo is not a candidate, and an uncovered slide takes a photo-style picture under "no illustrations"', async () => {
    const context = await loadHtmlCarouselContext('run-1', fakeClient({ photoPolicy: 'real_photos', noIllustrations: true }, {}, null, {}, brief('Make a carousel. Avoid external images.')), undefined, {
      contentAssetModel: 'gpt-image-2.5-flare',
    })
    expect(mocks.discoverPerplexityVisualSources).toHaveBeenCalledTimes(1)
    expect(mocks.discoverPerplexityVisualSources.mock.calls[0][0]).toMatchObject({ requestedImages: 0 })
    expect(mocks.matchCarouselImages.mock.calls[0][1]).toEqual([])
    for (const slide of context!.input.slides) {
      expect(slide.asset.assetType).not.toBe('real_photo')
      expect(slide.asset).toMatchObject({ assetType: 'ai_fallback', imageRegister: 'photographic' })
      expect(slide.asset.reasonCodes ?? []).not.toContain(NO_REAL_PHOTO_TEXT_ONLY)
    }
    expect(mocks.generateGraphicImage).toHaveBeenCalledTimes(4)
  })

  it('the same deck without the ask is unchanged: the cited photo is matched and the web is asked for the rest', async () => {
    const context = await loadHtmlCarouselContext('run-1', fakeClient({ photoPolicy: 'real_photos', noIllustrations: true }, {}, null, {}, brief('Make a carousel about the merger.')), undefined, {
      contentAssetModel: 'gpt-image-2.5-flare',
    })
    expect(mocks.discoverPerplexityVisualSources.mock.calls[0][0].requestedImages).toBeGreaterThan(0)
    expect(context!.input.slides[0].asset.assetType).toBe('real_photo')
  })
})

describe('ENG-856 — the QA summary sentence', () => {
  it('names one slide, two, or several; says nothing when there are none', async () => {
    const { noRealPhotoTextOnlyNote, withTextOnlyNote } = await import('@/lib/content/carousel-qa-snapshot')
    expect(noRealPhotoTextOnlyNote([])).toBeUndefined()
    expect(noRealPhotoTextOnlyNote([3])).toBe('No suitable real photo for slide 3, so it is text-only (no illustrations, as asked).')
    expect(noRealPhotoTextOnlyNote([3, 1, 3])).toBe('No suitable real photo for slides 1 and 3, so they are text-only (no illustrations, as asked).')
    expect(withTextOnlyNote('Rendered 5/5 slides.', undefined)).toBe('Rendered 5/5 slides.')
    // The note leads, so the schema's 1,000-character bound can never cut it.
    const long = withTextOnlyNote('x'.repeat(2_000), noRealPhotoTextOnlyNote([1]))
    expect(long).toHaveLength(1_000)
    expect(long.startsWith('No suitable real photo for slide 1')).toBe(true)
  })

  it('a render still in progress says nothing yet', async () => {
    const { buildCarouselQaSnapshot: build } = await import('@/lib/content/carousel-qa-snapshot')
    const snapshot = build({
      runId: 'run-1', contentOutputId: 'output-1', phase: 'rendering', expectedSlideCount: 2, imageUrls: ['u1', ''],
      renderMetadata: { asset_decisions: [{ position: 1, asset_type: 'typographic_fallback', reason_code: 'no_semantic_image_match', reason_codes: [NO_REAL_PHOTO_TEXT_ONLY] }] },
    })
    expect(snapshot.safeSummary).toBe('Rendering carousel slides (1/2).')
  })
})

describe('ENG-981 — a workspace lesson demanding real photos only switches the rule on by itself', () => {
  const lesson = (id: string, text: string) => readLessonRow({ id, rule_text: text, targets: ['visual'], check_spec: { bans: [] } })!.lesson
  const PHOTO_ONLY = lesson('l-photo', 'All carousel slides must use authentic news photography only; reject any illustrated, vector, or AI-generated image treatments regardless of fallback logic.')
  const PREFERS_PHOTOS = lesson('l-prefer', 'Prioritize full-bleed photography as the dominant visual element; limit text blocks to captions and minimal overlays.')

  async function contextFor(formatIntent: Record<string, unknown>) {
    const context = await loadHtmlCarouselContext('run-1', fakeClient(formatIntent, {}, 'ws-1'), 'ws-1', {
      contentAssetModel: 'gpt-image-2.5-flare',
    })
    expect(context).not.toBeNull()
    return context!
  }

  it('ENG-2038 — without the operator saying "no illustrations", the rule is on and the uncovered slides take photo-style pictures', async () => {
    mocks.loadWorkspaceLessons.mockResolvedValue({ ok: true, lessons: [PREFERS_PHOTOS, PHOTO_ONLY] })
    const context = await contextFor({})

    expect(mocks.loadWorkspaceLessons).toHaveBeenCalledWith(expect.anything(), 'ws-1')
    expect(context.noIllustrations).toBe(true)
    expect(context.photoPolicy).toBe('real_photos')
    expect(context.noIllustrationsLessonIds).toEqual(['l-photo'])
    expect(context.input.slides[0].asset.assetType).toBe('real_photo')
    for (const slide of context.input.slides.slice(1)) {
      expect(slide.asset).toMatchObject({ assetType: 'ai_fallback', imageRegister: 'photographic' })
      expect(slide.asset.reasonCodes ?? []).not.toContain(NO_REAL_PHOTO_TEXT_ONLY)
    }
    expect(mocks.generateGraphicImage).toHaveBeenCalledTimes(3)
    for (const call of mocks.generateGraphicImage.mock.calls) {
      expect((call[0] as { prompt: string }).prompt).not.toContain('an ILLUSTRATION, not a photograph')
    }
  })

  it('ENG-2038 — the chat names no text-only slide: every uncovered slide has a picture, even under the lessons\' rule', async () => {
    mocks.loadWorkspaceLessons.mockResolvedValue({ ok: true, lessons: [PHOTO_ONLY] })
    const context = await contextFor({})
    const snapshot = buildCarouselQaSnapshot({
      runId: 'run-1',
      contentOutputId: 'output-1',
      phase: 'complete',
      expectedSlideCount: 4,
      imageUrls: ['u1', 'u2', 'u3', 'u4'],
      renderMetadata: {
        no_illustrations_lessons: context.noIllustrationsLessonIds,
        asset_decisions: context.input.slides.map((slide) => ({
          position: slide.position, asset_type: slide.asset.assetType, reason_code: slide.asset.reasonCode, reason_codes: slide.asset.reasonCodes,
        })),
      },
    })
    expect(context.noIllustrationsLessonIds).toEqual(['l-photo'])
    expect(snapshot.safeSummary).not.toContain('text-only')
    expect(snapshot.reasonCodes).not.toContain(NO_REAL_PHOTO_TEXT_ONLY)
  })

  it('a lesson that only prefers photos changes nothing: the uncovered slides take a picture as before', async () => {
    mocks.loadWorkspaceLessons.mockResolvedValue({ ok: true, lessons: [PREFERS_PHOTOS] })
    const context = await contextFor({})
    expect(context.noIllustrations).toBeUndefined()
    expect(context.photoPolicy).toBeUndefined()
    expect(context.noIllustrationsLessonIds).toBeUndefined()
    expect(context.input.slides.some((slide) => slide.asset.reasonCodes?.includes(NO_REAL_PHOTO_TEXT_ONLY))).toBe(false)
  })

  it('the operator asking for illustrations this time wins over the lessons', async () => {
    mocks.loadWorkspaceLessons.mockResolvedValue({ ok: true, lessons: [PHOTO_ONLY] })
    const context = await contextFor({ photoPolicy: 'illustrations_only' })
    expect(context.noIllustrations).toBeUndefined()
    expect(context.photoPolicy).toBe('illustrations_only')
    expect(context.noIllustrationsLessonIds).toBeUndefined()
  })

  it("the operator's own ask keeps its policy and its wording; the lessons add nothing to the record", async () => {
    mocks.loadWorkspaceLessons.mockResolvedValue({ ok: true, lessons: [PHOTO_ONLY] })
    const context = await contextFor({ photoPolicy: 'real_photos_with_people', noIllustrations: true })
    expect(context.noIllustrations).toBe(true)
    expect(context.photoPolicy).toBe('real_photos_with_people')
    expect(context.noIllustrationsLessonIds).toBeUndefined()
  })

  it('a photos ask without "no illustrations" is kept, and the lesson adds the rule', async () => {
    mocks.loadWorkspaceLessons.mockResolvedValue({ ok: true, lessons: [PHOTO_ONLY] })
    const context = await contextFor({ photoPolicy: 'real_photos_with_people' })
    expect(context.photoPolicy).toBe('real_photos_with_people')
    expect(context.noIllustrations).toBe(true)
    expect(context.noIllustrationsLessonIds).toEqual(['l-photo'])
  })

  it('lessons that cannot be read switch nothing on', async () => {
    mocks.loadWorkspaceLessons.mockResolvedValue({ ok: false, error: 'read failed' })
    const context = await contextFor({})
    expect(context.noIllustrations).toBeUndefined()
    expect(context.photoPolicy).toBeUndefined()
  })

  it('a caller replaying a stored render (exports, Canva) reads no lessons: it keeps what that render recorded', async () => {
    mocks.loadWorkspaceLessons.mockResolvedValue({ ok: true, lessons: [PHOTO_ONLY] })
    const replay = await loadHtmlCarouselContext('run-1', fakeClient({}, {}, 'ws-1'), 'ws-1', {
      assetResolution: 'stored_only',
      semanticAssignmentSource: { no_illustrations_lessons: ['l-photo'], photo_policy: 'real_photos', no_illustrations: true },
    })
    expect(mocks.loadWorkspaceLessons).not.toHaveBeenCalled()
    expect(replay?.noIllustrations).toBe(true)
    expect(replay?.photoPolicy).toBe('real_photos')
    expect(replay?.noIllustrationsLessonIds).toEqual(['l-photo'])
    // A render made before the lesson existed replays as it was painted, without the rule.
    const older = await loadHtmlCarouselContext('run-1', fakeClient({}, {}, 'ws-1'), 'ws-1', { assetResolution: 'stored_only', semanticAssignmentSource: {} })
    expect(older?.noIllustrations).toBeUndefined()
    expect(mocks.loadWorkspaceLessons).not.toHaveBeenCalled()
  })
})

describe('ENG-995 — the painter is told which slide is the closing call to action', () => {
  const endCardOf = async (deck: { lastRole?: string; copyMeaning?: Record<string, unknown> }) => {
    const context = await loadHtmlCarouselContext('run-1', fakeClient({}, {}, null, deck), undefined, { contentAssetModel: 'gpt-image-2.5-flare' })
    return context!.input.slides.map((slide) => slide.endCard === true)
  }

  it('the brand end card, stored as the close_cta at the end of a deck that asked for one', async () => {
    expect(await endCardOf({ lastRole: 'close_cta', copyMeaning: { version: 1, totalSlides: 4, endCard: true, closesOnCallToAction: true } })).toEqual([false, false, false, true])
  })

  it('never a deck stored before the meaning, nor one whose last slide is a story slide', async () => {
    expect(await endCardOf({ lastRole: 'close_cta' })).toEqual([false, false, false, false])
    expect(await endCardOf({ lastRole: 'photo_explainer', copyMeaning: { version: 1, totalSlides: 4, endCard: false, closesOnCallToAction: false } })).toEqual([false, false, false, false])
  })
})
