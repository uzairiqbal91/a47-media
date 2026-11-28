/**
 * ENG-808 — the carousel's brand/style references are prepared WHILE the photo search runs.
 *
 * Measured on prod (26 Sep, 12 painted decks): loading context was half of render time, and the
 * brand references the story pictures need and the style references the painter needs were
 * prepared only after the ~29 s photo search had finished. These tests hold the loader to starting
 * that work before the search resolves, and to handing the very same work to the image calls. The
 * ladder side — taken once, identical output, an early failure invisible — is pinned in
 * `generate-graphic-image.test.ts`.
 */
import sharp from 'sharp'
import type { SupabaseClient } from '@supabase/supabase-js'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CarouselRenderInput, CarouselRenderSlide } from '@/lib/content/carousel-render-contract'
import { DEFAULT_CAROUSEL_STYLE_PROFILE } from '@/lib/content/carousel-style-profile'

const mocks = vi.hoisted(() => ({
  generateGraphicImage: vi.fn(),
  safeFetch: vi.fn(),
  mask: vi.fn(),
  describe: vi.fn(),
  loadBrandIdentity: vi.fn(),
  loadSelectedStyleReferenceUrls: vi.fn(),
  loadSelectedStyleReferences: vi.fn(),
  resolveSourceImageUrls: vi.fn(),
  matchCarouselImages: vi.fn(),
  extendCarouselImageMatch: vi.fn(),
  discoverPerplexityVisualSources: vi.fn(),
  isSeedreamConfigured: vi.fn(() => false),
}))

// ENG-2444 — the picture brief is a model call: these renders run without one.
vi.mock('@/lib/content/carousel-picture-brief', async (original) => ({
  ...(await original<typeof import('@/lib/content/carousel-picture-brief')>()),
  planCarouselPictureBriefs: async () => ({ status: 'skipped', briefs: [] }),
}))
// The ladder's painting is faked; its reference warm-up (`createReferencePrewarm`) is REAL, so the
// fetch, the face scan and the description below are the calls it actually makes.
// ENG-1358 — the photo-style story picture's check reads every picture clean here: no model call.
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
  maskReferenceFaces: mocks.mask,
}))
vi.mock('@/lib/ai/describe-style-reference', async (original) => ({
  ...(await original<typeof import('@/lib/ai/describe-style-reference')>()),
  describeStyleReference: mocks.describe,
}))
vi.mock('@/lib/brand/brand-identity', async (original) => ({
  ...(await original<typeof import('@/lib/brand/brand-identity')>()),
  loadBrandIdentity: mocks.loadBrandIdentity,
}))
vi.mock('@/lib/content/carousel-style-profile', async (original) => ({
  ...(await original<typeof import('@/lib/content/carousel-style-profile')>()),
  resolveCarouselStyleProfile: async () => DEFAULT_CAROUSEL_STYLE_PROFILE,
  loadSelectedStyleReferenceUrls: mocks.loadSelectedStyleReferenceUrls,
  loadSelectedStyleReferences: mocks.loadSelectedStyleReferences,
}))
vi.mock('@/lib/brand/workspace-font', async (original) => ({
  ...(await original<typeof import('@/lib/brand/workspace-font')>()),
  loadWorkspaceFont: async () => null,
}))
// Fonts are not what this is about: the loader's font block degrades on a throw, as in prod.
vi.mock('@/lib/content/carousel-font-registry', async (original) => ({
  ...(await original<typeof import('@/lib/content/carousel-font-registry')>()),
  loadApprovedCarouselFont: async () => { throw new Error('no fonts in this test') },
}))
vi.mock('@/lib/content/source-image', async (original) => ({
  ...(await original<typeof import('@/lib/content/source-image')>()),
  resolveSourceImageUrls: mocks.resolveSourceImageUrls,
}))
vi.mock('@/lib/content/carousel-image-matcher', async (original) => ({
  ...(await original<typeof import('@/lib/content/carousel-image-matcher')>()),
  matchCarouselImages: mocks.matchCarouselImages,
  extendCarouselImageMatch: mocks.extendCarouselImageMatch,
}))
vi.mock('@/lib/content/perplexity-visual-search', async (original) => ({
  ...(await original<typeof import('@/lib/content/perplexity-visual-search')>()),
  discoverPerplexityVisualSources: mocks.discoverPerplexityVisualSources,
}))
// ENG-889 — the deck's entity classifier is a model call; these tests read the word-list fallback.
vi.mock('@/lib/content/carousel-entity-classifier', () => ({
  classifyCarouselEntities: async () => ({ status: 'unavailable', reason: 'not called in this test' }),
}))
vi.mock('@/lib/ai/seedream', async (original) => ({
  ...(await original<typeof import('@/lib/ai/seedream')>()),
  isSeedreamConfigured: mocks.isSeedreamConfigured,
}))

import { loadHtmlCarouselContext, renderHtmlCarouselForRun } from '@/lib/content/render-html-carousel'
import { CAROUSEL_STORY_PICTURE_SETTINGS } from '@/lib/content/carousel-ai-models'
import { painterStyleReferenceUrls, referencePrewarmTimings } from '@/lib/content/carousel-reference-prewarm'

const BRAND_REFS = ['https://brand.example/b1.png', 'https://brand.example/b2.png']
const STYLE_IDS = ['asset-1', 'asset-2', 'asset-3']
const SIGNED_STYLE = ['https://kit.example/s1.png?token=a', 'https://kit.example/s2.png?token=b', 'https://kit.example/s3.png?token=c']

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((res) => { resolve = res })
  return { promise, resolve }
}

/** The two rows the loader reads, through the chain it reads them with. */
function fakeClient(): SupabaseClient {
  const rows: Record<string, unknown> = {
    content_outputs: {
      id: 'output-1',
      carousel_copy: {
        slides: [1, 2, 3, 4].map((n) => ({ content: { headline: `Headline ${n}`, body: `Body copy for slide ${n}.` } })),
      },
    },
    runs: { client_workspace_id: null, metadata: {}, news: { title: 'Budget story', summary: 'A budget.', sources: [] } },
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

const fetched = (prefix: string) => mocks.safeFetch.mock.calls.filter((call) => String(call[0]).startsWith(prefix)).length

beforeEach(async () => {
  vi.clearAllMocks()
  vi.stubEnv('OPENROUTER_API_KEY', 'test-key')
  mocks.loadBrandIdentity.mockResolvedValue({
    name: 'Test Brand',
    referenceImageUrls: BRAND_REFS,
    adHocReferenceCount: 0,
    visualIdentity: { style_reference_asset_ids: STYLE_IDS },
    palette: [],
    colors: null,
    paletteDirective: 'Orange and black.',
    lensVoiceBrief: null,
    logoPlacement: null,
  })
  mocks.loadSelectedStyleReferenceUrls.mockResolvedValue(SIGNED_STYLE)
  mocks.loadSelectedStyleReferences.mockResolvedValue(SIGNED_STYLE.map((url: string, index: number) => ({ id: STYLE_IDS[index], url })))
  mocks.safeFetch.mockImplementation(async (url: unknown) =>
    new Response(new Uint8Array(Buffer.from(`bytes of ${String(url)}`)) as unknown as BodyInit, { headers: { 'content-type': 'image/png' } }))
  mocks.mask.mockImplementation(async (bytes: Buffer, mimeType: string) => ({ bytes, mimeType, facesDetected: 0, facesMasked: 0 }))
  mocks.describe.mockResolvedValue({ summary: 'STYLE', palette: ['#000000'], typography: 'bold', composition: '', treatment: '', excludedSubjects: [] })
  mocks.resolveSourceImageUrls.mockResolvedValue([])
  mocks.matchCarouselImages.mockResolvedValue({ model: 'test', status: 'matched', analyses: [], scores: [], gateResults: [], assignments: [] })
  mocks.extendCarouselImageMatch.mockImplementation(async ({ previous }: { previous: unknown }) => previous)
  mocks.discoverPerplexityVisualSources.mockResolvedValue({ provider: 'openrouter', model: 'test', status: 'skipped', requestedImages: 0, candidatePages: [] })
  const png = await sharp({ create: { width: 40, height: 50, channels: 3, background: '#e88220' } }).png().toBuffer()
  mocks.generateGraphicImage.mockResolvedValue({ bytes: png, contentType: 'image/png', model: 'seedream', referenceTrace: [], fellBackFrom: [] })
})

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('loadHtmlCarouselContext — references are prepared while the photo search runs (ENG-808)', () => {
  it('starts the brand and painter references before the photo search resolves, then hands the story pictures that same work', async () => {
    const search = deferred<never[]>()
    mocks.resolveSourceImageUrls.mockReturnValue(search.promise)

    const loading = loadHtmlCarouselContext('run-1', fakeClient(), undefined, {
      contentAssetModel: 'seedream',
      prewarmPainterReferences: { referenceMode: 'raw' },
    })
    // The photo search is still running: nothing has matched yet, and the references are already
    // being fetched, face-scanned and (the painter's, in raw mode) described.
    await vi.waitFor(() => expect(mocks.resolveSourceImageUrls).toHaveBeenCalled())
    await vi.waitFor(() => expect(fetched('https://brand.example/')).toBe(2))
    await vi.waitFor(() => expect(fetched('https://kit.example/')).toBeGreaterThan(0))
    expect(mocks.matchCarouselImages).not.toHaveBeenCalled()
    expect(mocks.mask).toHaveBeenCalled()
    await vi.waitFor(() => expect(mocks.describe).toHaveBeenCalled())

    search.resolve([])
    const context = await loading
    expect(context).not.toBeNull()

    // The story pictures were handed the render's own warm-up, not a fresh one.
    expect(mocks.generateGraphicImage).toHaveBeenCalled()
    for (const call of mocks.generateGraphicImage.mock.calls) {
      expect(call[0].referencePrewarm).toBe(context!.referencePrewarm)
      expect(call[0].referenceImageUrls).toEqual(BRAND_REFS)
    }
    // The painter's manifests are handed the URLs its references were warmed under, signed once.
    expect(context!.signedStyleReferenceUrls).toEqual(SIGNED_STYLE)
    // ENG-2238 — signed with their ids, so every later reader names each URL's own picture.
    expect(context!.signedStyleReferenceIds).toEqual(STYLE_IDS.slice(0, SIGNED_STYLE.length))
    expect(mocks.loadSelectedStyleReferences).toHaveBeenCalledTimes(1)
    expect(mocks.loadSelectedStyleReferences).toHaveBeenCalledWith(STYLE_IDS, expect.anything())

    // The record: the warm-up started before the photo search, and says how it ended against it.
    await vi.waitFor(() => expect(context!.referencePrewarm!.snapshot().finishedAt).not.toBeNull())
    const timings = referencePrewarmTimings(context!)
    expect(timings.references_prewarm_count).toBeGreaterThanOrEqual(3)
    expect(timings.references_prewarm_start_vs_photo_search_start_ms).toBeLessThanOrEqual(0)
    expect(timings.photo_search_ms).toEqual(expect.any(Number))
    expect(timings.references_prewarm_ms).toEqual(expect.any(Number))
    expect(timings.references_prewarm_end_vs_photo_search_end_ms).toEqual(expect.any(Number))
  })

  it('ENG-848 (A1) — the source photos start before the brand loads, with the same inputs, and the search uses them', async () => {
    const brand = deferred<unknown>()
    const brandValue = await mocks.loadBrandIdentity()
    mocks.loadBrandIdentity.mockReturnValueOnce(brand.promise)
    const rows = [{ imageUrl: 'https://news.example/photo.jpg', sourceUrl: 'https://news.example/story', sourceName: 'News' }]
    mocks.resolveSourceImageUrls.mockResolvedValueOnce(rows)

    const loading = loadHtmlCarouselContext('run-1', fakeClient(), undefined, { contentAssetModel: 'seedream' })
    // The brand has not loaded, and the source photos are already resolving — for the article's
    // sources and the deck's slide count, exactly what the photo search asked for before.
    await vi.waitFor(() => expect(mocks.resolveSourceImageUrls).toHaveBeenCalledTimes(1))
    // …and it reads back what the pipeline prefetched while it wrote the angles (ENG-848 A1).
    expect(mocks.resolveSourceImageUrls).toHaveBeenCalledWith([], 4, { reusePrefetched: true })
    expect(mocks.matchCarouselImages).not.toHaveBeenCalled()
    brand.resolve(brandValue)
    const context = await loading

    // The matcher saw the early rows as verified candidates, as it would have seen them before.
    expect(mocks.matchCarouselImages.mock.calls[0][1]).toEqual([
      expect.objectContaining({ id: 'verified-source-image-1', imageUrl: 'https://news.example/photo.jpg' }),
    ])
    expect(mocks.resolveSourceImageUrls).toHaveBeenCalledTimes(1)
    const timings = referencePrewarmTimings(context!)
    expect(timings.source_photos_ms).toEqual(expect.any(Number))
    expect(timings.source_photos_end_vs_photo_search_start_ms).toBeLessThanOrEqual(0)
  })

  it('ENG-848 (A1) — a source-photo failure surfaces where it always did', async () => {
    mocks.resolveSourceImageUrls.mockRejectedValueOnce(new Error('source photos exploded'))
    await expect(loadHtmlCarouselContext('run-1', fakeClient(), undefined, { contentAssetModel: 'seedream' }))
      .rejects.toThrow('source photos exploded')
  })

  it('the template renderer (no painter) warms only the story pictures\' brand references', async () => {
    const context = await loadHtmlCarouselContext('run-1', fakeClient(), undefined, { contentAssetModel: 'gpt-image-2.5-flare' })
    await vi.waitFor(() => expect(context!.referencePrewarm!.snapshot().finishedAt).not.toBeNull())
    expect(fetched('https://brand.example/')).toBe(2)
    expect(fetched('https://kit.example/')).toBe(0)
    expect(mocks.describe).not.toHaveBeenCalled()
    expect(mocks.loadSelectedStyleReferences).not.toHaveBeenCalled()
    expect(context!.signedStyleReferenceUrls).toBeUndefined()
  })

  it('an early signing that fails leaves the manifests to sign as before — the render carries on', async () => {
    mocks.loadSelectedStyleReferences.mockRejectedValueOnce(new Error('storage down'))
    const context = await loadHtmlCarouselContext('run-1', fakeClient(), undefined, {
      contentAssetModel: 'seedream',
      prewarmPainterReferences: { referenceMode: 'raw' },
    })
    expect(context).not.toBeNull()
    expect(context!.signedStyleReferenceUrls).toBeUndefined()
    expect(fetched('https://kit.example/')).toBe(0)
  })

  it('warms nothing with no image provider configured — no story picture could be drawn', async () => {
    vi.stubEnv('OPENROUTER_API_KEY', '')
    const context = await loadHtmlCarouselContext('run-1', fakeClient(), undefined, { contentAssetModel: 'gpt-image-2.5-flare' })
    expect(context!.referencePrewarm!.snapshot().references).toBe(0)
    expect(mocks.safeFetch).not.toHaveBeenCalled()
  })

  it('warms nothing on the export path, which draws no picture', async () => {
    const context = await loadHtmlCarouselContext('run-1', fakeClient(), undefined, { assetResolution: 'stored_only' })
    expect(context!.referencePrewarm).toBeUndefined()
    expect(mocks.safeFetch).not.toHaveBeenCalled()
  })

  it('the export path describes the slides that exist: a stored 3:4 deck is 1440 tall, a new one 1350', async () => {
    const stored = await loadHtmlCarouselContext('run-1', fakeClient(), undefined, { assetResolution: 'stored_only', canvasHeight: 1440 })
    expect(stored!.input).toMatchObject({ width: 1080, height: 1440 })
    const current = await loadHtmlCarouselContext('run-1', fakeClient(), undefined, { assetResolution: 'stored_only' })
    expect(current!.input).toMatchObject({ width: 1080, height: 1350 })
  })
})

describe('loadHtmlCarouselContext — the story-picture model reaches every picture (ENG-848)', () => {
  it('the painted path\'s settings (Flare, 1K) reach each story picture, alone', async () => {
    const context = await loadHtmlCarouselContext('run-1', fakeClient(), undefined, {
      contentAssetModel: 'gpt-image-2.5-flare',
      contentAssetResolution: '1K',
    })
    expect(context).not.toBeNull()
    expect(mocks.generateGraphicImage).toHaveBeenCalled()
    for (const call of mocks.generateGraphicImage.mock.calls) {
      expect(call[0]).toMatchObject({ model: 'gpt-image-2.5-flare', resolution: '1K', usageTag: 'carousel.content-picture' })
      expect(call[0]).not.toHaveProperty('fallbackModels')
    }
  })

  it('a caller that names no resolution keeps the ladder\'s 2K, and its fallback list reaches the ladder', async () => {
    await loadHtmlCarouselContext('run-1', fakeClient(), undefined, {
      contentAssetModel: 'gpt-image-2.5-flare',
      contentAssetFallbackModels: ['seedream'],
    })
    expect(mocks.generateGraphicImage).toHaveBeenCalled()
    for (const call of mocks.generateGraphicImage.mock.calls) {
      expect(call[0]).toMatchObject({ model: 'gpt-image-2.5-flare', fallbackModels: ['seedream'] })
      expect(call[0]).not.toHaveProperty('resolution')
    }
  })
})

describe('loadHtmlCarouselContext — the web photos are scored on their own (ENG-848)', () => {
  it('call 1 scores the source photos; the second call is handed call 1’s answer and ONLY the web photos', async () => {
    mocks.resolveSourceImageUrls.mockResolvedValueOnce([
      { imageUrl: 'https://news.example/photo.jpg', sourceUrl: 'https://news.example/story', sourceName: 'News' },
    ])
    mocks.discoverPerplexityVisualSources.mockResolvedValueOnce({
      provider: 'openrouter', model: 'test', status: 'completed', requestedImages: 3,
      candidatePages: [{ status: 'usable', imageUrl: 'https://web.example/found.jpg', pageUrl: 'https://web.example/page', pageTitle: 'Web page', outlet: 'Web' }],
    })
    const first = { model: 'test', status: 'matched', analyses: [], scores: [], gateResults: [], assignments: [] }
    mocks.matchCarouselImages.mockResolvedValueOnce(first)

    await loadHtmlCarouselContext('run-1', fakeClient(), undefined, { contentAssetModel: 'seedream' })

    expect(mocks.matchCarouselImages).toHaveBeenCalledTimes(1)
    expect(mocks.matchCarouselImages.mock.calls[0][1].map((row: { id: string }) => row.id)).toEqual(['verified-source-image-1'])
    expect(mocks.extendCarouselImageMatch).toHaveBeenCalledTimes(1)
    const [params] = mocks.extendCarouselImageMatch.mock.calls[0]
    expect(params.previous).toBe(first)
    expect(params.previousCandidates.map((row: { id: string }) => row.id)).toEqual(['verified-source-image-1'])
    expect(params.newCandidates.map((row: { id: string; imageUrl: string }) => [row.id, row.imageUrl])).toEqual([
      ['visual-search-image-1', 'https://web.example/found.jpg'],
    ])
  })

  it('no web photos → no second call', async () => {
    await loadHtmlCarouselContext('run-1', fakeClient(), undefined, { contentAssetModel: 'seedream' })
    expect(mocks.extendCarouselImageMatch).not.toHaveBeenCalled()
  })
})

describe('renderHtmlCarouselForRun — the "use real photos" path draws on the same setting (ENG-848)', () => {
  it('each story picture goes to GPT Image 2.5 Flare at 1K, alone, with the content-picture meter tag', async () => {
    // Only the context load matters here; the render after it may stop on this fake client.
    await renderHtmlCarouselForRun('run-1', fakeClient()).catch(() => null)
    expect(mocks.generateGraphicImage).toHaveBeenCalled()
    for (const call of mocks.generateGraphicImage.mock.calls) {
      expect(call[0]).toMatchObject({
        model: CAROUSEL_STORY_PICTURE_SETTINGS.model,
        resolution: CAROUSEL_STORY_PICTURE_SETTINGS.resolution,
        aspectRatio: '4:5',
        usageTag: 'carousel.content-picture',
      })
      // No Seedream (or any other model) behind it: one attempt, as on the painted path.
      expect(call[0]).not.toHaveProperty('fallbackModels')
    }
  })

  it('the shared setting is Flare, 1K', () => {
    expect(CAROUSEL_STORY_PICTURE_SETTINGS).toEqual({ model: 'gpt-image-2.5-flare', resolution: '1K' })
  })
})

describe('painterStyleReferenceUrls — which painter references are warmed (ENG-808)', () => {
  const input = (count: number): CarouselRenderInput => ({
    runId: 'run-1', contentOutputId: 'output-1', width: 1080, height: 1440,
    theme: {} as CarouselRenderInput['theme'],
    styleProfile: DEFAULT_CAROUSEL_STYLE_PROFILE,
    referenceLed: false,
    slides: Array.from({ length: count }, (_, index): CarouselRenderSlide => ({
      position: index + 1,
      kind: index === 0 ? 'cover' : index === count - 1 ? 'close' : 'news',
      headline: `H${index + 1}`,
      asset: { assetType: 'typographic_fallback', reasonCode: 'no_eligible_real_image' },
    })),
  })

  it('raw: exactly the style references the raw manifests route, each once', () => {
    const urls = ['s1', 's2', 's3', 's4', 's5'].map((name) => `https://kit.example/${name}.png`)
    // Three slides over five references sample the first, the middle and the last.
    expect(painterStyleReferenceUrls({ input: input(3), styleUrls: urls, mode: 'raw' }))
      .toEqual([urls[0], urls[2], urls[4]])
  })

  it('structured: every style reference — its routing waits on the photos', () => {
    const urls = ['https://kit.example/a.png', 'https://kit.example/b.png', 'https://kit.example/a.png']
    expect(painterStyleReferenceUrls({ input: input(2), styleUrls: urls, mode: 'structured' }))
      .toEqual(['https://kit.example/a.png', 'https://kit.example/b.png'])
  })
})

describe('referencePrewarmTimings — the overlap on the record (ENG-808)', () => {
  it('ENG-848 (A1) — the source photos: their own time, and whether they were ready before the photo search needed them', () => {
    expect(referencePrewarmTimings({
      sourcePhotos: { startedAt: 1_000, endedAt: 4_000 },
      photoSearch: { startedAt: 6_000, endedAt: 30_000 },
    })).toMatchObject({ source_photos_ms: 3_000, source_photos_end_vs_photo_search_start_ms: -2_000 })
  })

  it('is each moment minus the other, and null for what never ran or has not finished', () => {
    const snapshot = { references: 3, startedAt: 1_000, finishedAt: 9_000 }
    const prewarm = { warm: vi.fn(), take: vi.fn(), snapshot: () => snapshot }
    expect(referencePrewarmTimings({ referencePrewarm: prewarm, photoSearch: { startedAt: 2_000, endedAt: 31_000 } })).toEqual({
      source_photos_ms: null,
      source_photos_end_vs_photo_search_start_ms: null,
      references_prewarm_count: 3,
      references_prewarm_ms: 8_000,
      photo_search_ms: 29_000,
      references_prewarm_start_vs_photo_search_start_ms: -1_000,
      references_prewarm_end_vs_photo_search_end_ms: -22_000,
    })
    snapshot.finishedAt = null as unknown as number
    expect(referencePrewarmTimings({ referencePrewarm: prewarm })).toMatchObject({
      references_prewarm_ms: null, photo_search_ms: null, references_prewarm_end_vs_photo_search_end_ms: null,
    })
    expect(referencePrewarmTimings({})).toEqual({
      source_photos_ms: null, source_photos_end_vs_photo_search_start_ms: null,
      references_prewarm_count: 0, references_prewarm_ms: null, photo_search_ms: null,
      references_prewarm_start_vs_photo_search_start_ms: null, references_prewarm_end_vs_photo_search_end_ms: null,
    })
  })
})
