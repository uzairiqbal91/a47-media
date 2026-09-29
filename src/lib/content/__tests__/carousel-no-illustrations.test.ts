/**
 * ENG-856 (Andre, 27 Sept) — "real photos, no illustrations": a picture slide no real photo covers
 * is TEXT-ONLY, never a generated picture, and the chat names it. Staging 92e98e46 (26 Sept) had the
 * ask and shipped three AI illustrations on slides 1–3 (`ai_fallback`), because the intent had
 * nowhere to carry "no illustrations".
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
import { buildCarouselQaSnapshot } from '@/lib/content/carousel-qa-snapshot'

const PHOTO = { imageUrl: 'https://news.example/photo.jpg', sourceUrl: 'https://news.example/story', sourceName: 'News' }

/** The two rows the loader reads, with the run's format intent. */
function fakeClient(
  formatIntent: Record<string, unknown>,
  story: { bodies?: Array<string | undefined>; summary?: string } = {},
): SupabaseClient {
  const rows: Record<string, unknown> = {
    content_outputs: {
      id: 'output-1',
      carousel_copy: {
        slides: [1, 2, 3, 4].map((n) => ({ content: { headline: `Headline ${n}`, body: story.bodies?.[n - 1] ?? `Body copy for slide ${n}.` } })),
      },
    },
    runs: {
      client_workspace_id: null,
      metadata: { format_intent: { modality: 'carousel', description: 'A 4-slide carousel', ...formatIntent } },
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

describe('ENG-856 — "real photos, no illustrations" makes an uncovered slide text-only', () => {
  it('the matching photo is still placed; every other picture slide is text-only, and nothing is drawn', async () => {
    const context = await assetsFor({ photoPolicy: 'real_photos', noIllustrations: true })
    const byPosition = new Map(context.input.slides.map((slide) => [slide.position, slide]))

    expect(byPosition.get(1)!.asset).toMatchObject({ assetType: 'real_photo', reasonCode: 'verified_source_relevant_image' })
    expect(byPosition.get(1)!.resolvedImageUrl).toMatch(/^data:image\/png;base64,/)

    // Each text-only slide keeps WHY no photo fitted: slide 2's photo was not this event, slide 3
    // had none that fit.
    expect(byPosition.get(2)!.asset).toMatchObject({
      assetType: 'typographic_fallback',
      reasonCode: 'exact_event_photo_unavailable',
      reasonCodes: [NO_REAL_PHOTO_TEXT_ONLY],
      candidateCount: 1,
    })
    expect(byPosition.get(3)!.asset).toMatchObject({
      assetType: 'typographic_fallback',
      reasonCode: 'no_semantic_image_match',
      reasonCodes: [NO_REAL_PHOTO_TEXT_ONLY],
    })
    expect(byPosition.get(4)!.asset).toMatchObject({ assetType: 'typographic_fallback', reasonCodes: [NO_REAL_PHOTO_TEXT_ONLY] })
    for (const slide of context.input.slides) {
      expect(slide.asset.assetType).not.toBe('ai_fallback')
      if (slide.position !== 1) expect(slide.resolvedImageUrl).toBeUndefined()
    }
    // No AI picture of any kind: the content-picture ladder was never called.
    expect(mocks.generateGraphicImage).not.toHaveBeenCalled()
    expect(context.contentStage).toBeUndefined()
    expect(context.noIllustrations).toBe(true)
    // Photos are still searched for exactly as before.
    expect(mocks.matchCarouselImages).toHaveBeenCalledTimes(1)
  })

  it('without "no illustrations" the same deck is unchanged: the uncovered slides take a generated illustration', async () => {
    const context = await assetsFor({ photoPolicy: 'real_photos' })
    const byPosition = new Map(context.input.slides.map((slide) => [slide.position, slide]))

    expect(byPosition.get(1)!.asset.assetType).toBe('real_photo')
    expect(byPosition.get(2)!.asset).toMatchObject({ assetType: 'ai_fallback', reasonCode: 'exact_event_photo_unavailable', imageRegister: 'illustration' })
    expect(byPosition.get(3)!.asset).toMatchObject({ assetType: 'ai_fallback', reasonCode: 'no_semantic_image_match', imageRegister: 'illustration' })
    expect(byPosition.get(4)!.asset.assetType).toBe('ai_fallback')
    expect(mocks.generateGraphicImage).toHaveBeenCalledTimes(3)
    for (const slide of context.input.slides) {
      expect(slide.asset.reasonCodes ?? []).not.toContain(NO_REAL_PHOTO_TEXT_ONLY)
    }
    expect(context.noIllustrations).toBeUndefined()
  })

  it('a tampered intent cannot turn it on without a photo-placing policy', async () => {
    const context = await assetsFor({ noIllustrations: true })
    expect(context.noIllustrations).toBeUndefined()
    expect(context.input.slides.some((slide) => slide.asset.reasonCodes?.includes(NO_REAL_PHOTO_TEXT_ONLY))).toBe(false)
  })

  it('the record says so: the variant decisions carry the reason, and the QA summary names the slides for the chat', async () => {
    const context = await assetsFor({ photoPolicy: 'real_photos', noIllustrations: true })
    const decisions = carouselRenderDecisions(context.input.slides)
    expect(decisions.filter((decision) => decision.assetType === 'ai_fallback')).toEqual([])
    const textOnly = decisions.filter((decision) => decision.reasonCodes?.includes(NO_REAL_PHOTO_TEXT_ONLY))
    expect(textOnly.map((decision) => [decision.position, decision.assetType, decision.reasonCode])).toEqual([
      [2, 'typographic_fallback', 'exact_event_photo_unavailable'],
      [3, 'typographic_fallback', 'no_semantic_image_match'],
      [4, 'typographic_fallback', 'no_semantic_image_match'],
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
    expect(snapshot.safeSummary.startsWith('No suitable real photo for slides 2, 3 and 4, so they are text-only (no illustrations, as asked).')).toBe(true)
    expect(snapshot.reasonCodes).toContain(NO_REAL_PHOTO_TEXT_ONLY)
    expect(snapshot.reasonCodes).not.toContain('typographic_fallback_used')
    expect(snapshot.slides[0].reasonCodes).not.toContain(NO_REAL_PHOTO_TEXT_ONLY)
  })

  it('a text card by layout stays exactly that, and a lone uncovered cover is named alone', async () => {
    profile = DEFAULT_CAROUSEL_STYLE_PROFILE
    try {
      mocks.matchCarouselImages.mockResolvedValue({ ...MATCH, scores: [], gateResults: [] })
      const context = await assetsFor({ photoPolicy: 'real_photos', noIllustrations: true })
      const [cover, ...rest] = context.input.slides
      expect(cover.asset).toMatchObject({ assetType: 'typographic_fallback', reasonCode: 'no_semantic_image_match', reasonCodes: [NO_REAL_PHOTO_TEXT_ONLY] })
      for (const slide of rest) {
        expect(slide.asset).toEqual({ assetType: 'typographic_fallback', reasonCode: 'layout_has_no_picture' })
      }
      expect(mocks.generateGraphicImage).not.toHaveBeenCalled()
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
