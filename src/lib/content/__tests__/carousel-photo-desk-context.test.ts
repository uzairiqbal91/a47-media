/**
 * ENG-891 (Andre, 29 Sep) — on a photo ask the painter places photos in windows and the PHOTO DESK
 * chooses them: a photo passes size, sharpness, "a photograph", right person and duplicate checks
 * before it is placed, and a picture slide no photo passed for is left to the painter as ARTWORK —
 * never a text-only slide, never a generated story picture.
 *
 * The context loader runs for real; the desk's search (sources, web, Commons, measurements) is faked.
 */
import sharp from 'sharp'
import type { SupabaseClient } from '@supabase/supabase-js'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_CAROUSEL_STYLE_PROFILE } from '@/lib/content/carousel-style-profile'

const mocks = vi.hoisted(() => ({
  generateGraphicImage: vi.fn(),
  loadBrandIdentity: vi.fn(),
  resolveSourceImageUrls: vi.fn(),
  matchCarouselImages: vi.fn(),
  discoverPerplexityVisualSources: vi.fn(),
  fetchUsableSourcePhoto: vi.fn(),
  runPhotoDeskSearch: vi.fn(),
  planBriefs: vi.fn(),
  findRepeatedCarouselPictures: vi.fn(),
  styleUrls: vi.fn(async (): Promise<string[]> => []),
  /** Reference images served by URL (the pixel reading's downloads); anything else is fetched as before. */
  referenceImages: new Map<string, { base64: string; mime: string }>(),
}))

// ENG-2444 — the picture brief is a model call: these renders run without one, unless a test gives briefs.
vi.mock('@/lib/content/carousel-picture-brief', async (original) => ({
  ...(await original<typeof import('@/lib/content/carousel-picture-brief')>()),
  planCarouselPictureBriefs: (...args: unknown[]) => mocks.planBriefs(...args),
}))
// ENG-1358 — the photo-style story picture's check reads every picture clean here: no model call.
vi.mock('@/lib/content/extract-carousel-media-layer', async (original) => ({
  ...(await original<typeof import('@/lib/content/extract-carousel-media-layer')>()),
  probeCarouselSlideMedia: async () => ({ status: 'found', mediaType: 'editorial_photo', confidence: 0.9, area: 0.9, photoreal: true, people: false, signage: false, buildings: false, writing: false }),
  findRepeatedCarouselPictures: mocks.findRepeatedCarouselPictures,
}))
vi.mock('@/lib/net/safe-fetch', async (original) => {
  const actual = await original<typeof import('@/lib/net/safe-fetch')>()
  return {
    ...actual,
    downloadImageAsBase64: (url: string, ...rest: unknown[]) => (mocks.referenceImages.has(url)
      ? Promise.resolve(mocks.referenceImages.get(url)!)
      : (actual.downloadImageAsBase64 as (...args: unknown[]) => Promise<unknown>)(url, ...rest)),
  }
})

vi.mock('@/lib/ai/generate-graphic-image', async (original) => ({
  ...(await original<typeof import('@/lib/ai/generate-graphic-image')>()),
  generateGraphicImage: mocks.generateGraphicImage,
}))
vi.mock('@/lib/brand/brand-identity', async (original) => ({
  ...(await original<typeof import('@/lib/brand/brand-identity')>()),
  loadBrandIdentity: mocks.loadBrandIdentity,
}))
const PICTURE_PROFILE = {
  ...DEFAULT_CAROUSEL_STYLE_PROFILE,
  slideArchetypes: DEFAULT_CAROUSEL_STYLE_PROFILE.slideArchetypes.map((archetype) =>
    archetype.role === 'text_editorial' ? { ...archetype, mediaMode: 'inset_card' as const } : archetype),
}
let profile: typeof DEFAULT_CAROUSEL_STYLE_PROFILE = PICTURE_PROFILE
vi.mock('@/lib/content/carousel-style-profile', async (original) => ({
  ...(await original<typeof import('@/lib/content/carousel-style-profile')>()),
  resolveCarouselStyleProfile: async () => profile,
  loadSelectedStyleReferenceUrls: () => mocks.styleUrls(),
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
vi.mock('@/lib/content/carousel-photo-desk-search', () => ({ runPhotoDeskSearch: mocks.runPhotoDeskSearch }))
// ENG-889 — the deck's entity classifier is a model call: here it files every phrase as "other"
// (no person anywhere), so the desk's right-person rule reads a slide that names nobody.
vi.mock('@/lib/content/carousel-entity-classifier', () => ({
  classifyCarouselEntities: async ({ phrases }: { phrases: string[] }) => {
    const { carouselEntityKey } = await import('@/lib/content/carousel-subject-requirement')
    // ENG-2231 — except the one real person a picture-note test names.
    return { status: 'classified', kinds: Object.fromEntries(phrases.map((phrase) => [carouselEntityKey(phrase), /mattar al tayer/i.test(phrase) ? 'person' : 'other'])) }
  },
}))
vi.mock('@/lib/ai/seedream', async (original) => ({
  ...(await original<typeof import('@/lib/ai/seedream')>()),
  isSeedreamConfigured: () => false,
}))

import { loadHtmlCarouselContext, NO_REAL_PHOTO_TEXT_ONLY } from '@/lib/content/render-html-carousel'
import { NO_REAL_PHOTO_ARTWORK_CHOSEN_CODE, NO_REAL_PHOTO_ARTWORK_UNATTENDED_CODE } from '@/lib/content/carousel-qa-snapshot'
import { PHOTO_DESK_NO_PHOTO_ARTWORK, PHOTO_DESK_MIN_SHARPNESS } from '@/lib/content/carousel-photo-desk'

function fakeClient(formatIntent: Record<string, unknown>, metadata: Record<string, unknown> = {}): SupabaseClient {
  const rows: Record<string, unknown> = {
    content_outputs: {
      id: 'output-1',
      carousel_copy: { slides: [1, 2, 3, 4].map((n) => ({ content: { headline: `Headline ${n}`, body: `Body copy for slide ${n}.` } })) },
    },
    runs: {
      client_workspace_id: null,
      metadata: { format_intent: { modality: 'carousel', description: 'A 4-slide carousel', ...formatIntent }, ...metadata },
      news: { title: 'Blue Line story', summary: 'The Blue Line opens.', date: '2026-09-20', sources: [] },
    },
  }
  return {
    from: (table: string) => {
      const chain = { select: () => chain, eq: () => chain, single: async () => ({ data: rows[table] ?? null, error: null }) }
      return chain
    },
  } as unknown as SupabaseClient
}

const score = (slidePosition: number, candidateId: string, totalScore: number) =>
  ({ slidePosition, candidateId, semanticRelevance: totalScore, entityMatch: 0.2, sameEvent: false, totalScore, rationale: 'fits', reasonCodes: [] })
const passed = (slidePosition: number, candidateId: string) =>
  ({ slidePosition, candidateId, kind: 'generic', passed: true, reasonCodes: ['generic_imagery_permitted'] })
const analysis = (candidateId: string) =>
  ({ candidateId, visualSummary: '', subjects: [candidateId], entities: [], depictsIdentifiablePeople: false, textDensity: 0, editorialPhoto: true, cropSuitability: 0.8, watermarked: false })

let sourcePhoto: Buffer
beforeEach(async () => {
  vi.clearAllMocks()
  vi.stubEnv('OPENROUTER_API_KEY', 'test-key')
  mocks.planBriefs.mockResolvedValue({ status: 'skipped', briefs: [] })
  mocks.loadBrandIdentity.mockResolvedValue({
    name: 'Test Brand', referenceImageUrls: [], adHocReferenceCount: 0, visualIdentity: {}, palette: [], colors: null,
    paletteDirective: 'Navy and white.', lensVoiceBrief: null, logoPlacement: null,
  })
  mocks.resolveSourceImageUrls.mockResolvedValue([{ imageUrl: 'https://news.example/photo.jpg', sourceUrl: 'https://news.example/story', sourceName: 'News' }])
  mocks.matchCarouselImages.mockResolvedValue({ model: 'test', status: 'matched', analyses: [], scores: [], gateResults: [], assignments: [] })
  mocks.discoverPerplexityVisualSources.mockResolvedValue({ provider: 'openrouter', model: 'test', status: 'skipped', requestedImages: 0, candidatePages: [] })
  sourcePhoto = await sharp({ create: { width: 1600, height: 1067, channels: 3, background: '#3366aa' } }).jpeg().toBuffer()
  mocks.fetchUsableSourcePhoto.mockResolvedValue(sourcePhoto)
  mocks.findRepeatedCarouselPictures.mockResolvedValue({ status: 'checked', repeats: [], unrelated: [], pictures: [] })
  const drawn = await sharp({ create: { width: 40, height: 50, channels: 3, background: '#e88220' } }).png().toBuffer()
  mocks.generateGraphicImage.mockResolvedValue({ bytes: drawn, contentType: 'image/png', model: 'gpt-image-2.5-flare', referenceTrace: [], fellBackFrom: [] })
  // The desk's search: the cited source photo (sharp, big) and a web photo that is blurry.
  const measurement = (sharpness: number, dhash: string) =>
    ({ width: 1600, height: 1067, dhash, sharpness, window: { width: 1080, height: 945 }, coverScale: 0.89 })
  const match = {
    model: 'test',
    status: 'matched',
    analyses: [analysis('verified-source-image-1'), analysis('visual-search-image-1')],
    scores: [score(1, 'verified-source-image-1', 0.9), score(2, 'visual-search-image-1', 0.85)],
    gateResults: [passed(1, 'verified-source-image-1'), passed(2, 'visual-search-image-1')],
    assignments: [],
  }
  mocks.runPhotoDeskSearch.mockImplementation(async (params: { verifiedCandidates: Array<{ id: string }> }) => ({
    initialMatch: match,
    imageMatch: match,
    visualSearch: { provider: 'openrouter', model: 'test', status: 'completed', requestedImages: 3, candidatePages: [], searches: [{ focus: 'event', status: 'completed', pages: 1 }] },
    commons: { status: 'completed', queries: ['Blue Line'], photos: [] },
    openverse: { status: 'completed', queries: [], photos: [] },
    google: { status: 'skipped', queries: [], photos: [] },
    libraryQueries: { status: 'completed', bySlide: new Map() },
    searchedFor: [2, 3, 4],
    candidates: [
      ...params.verifiedCandidates,
      { id: 'visual-search-image-1', imageUrl: 'https://web.example/blurry.jpg', sourceUrl: 'https://web.example/page', outlet: 'web.example' },
    ],
    measured: new Map([
      ['verified-source-image-1', { bytes: sourcePhoto, measurement: measurement(900, '0000000000000000') }],
      ['visual-search-image-1', { bytes: sourcePhoto, measurement: measurement(PHOTO_DESK_MIN_SHARPNESS - 40, 'ffffffffffffffff') }],
    ]),
  }))
})

afterEach(() => {
  vi.unstubAllEnvs()
  // Every test sets its own brand identity in beforeEach; none leaks into the next.
  mocks.loadBrandIdentity.mockReset()
})

describe('ENG-891 — the photo desk in the context load', () => {
  it('places a photo that passed every check (with its record), and leaves a slide nothing passed for to the painter as artwork', async () => {
    const context = await loadHtmlCarouselContext('run-1', fakeClient({ photoPolicy: 'real_photos' }), undefined, {
      contentAssetModel: 'gpt-image-2.5-flare',
      photoDesk: true,
    })
    expect(mocks.runPhotoDeskSearch).toHaveBeenCalledTimes(1)
    expect(mocks.runPhotoDeskSearch.mock.calls[0][0]).toMatchObject({ eventDate: '2026-09-20', webIdPrefix: 'visual-search-image-' })
    const [cover, second, third, fourth] = context!.input.slides
    expect(cover.asset).toMatchObject({ assetType: 'real_photo', reasonCode: 'verified_source_relevant_image' })
    expect(cover.asset.photoDesk).toMatchObject({
      outcome: 'placed',
      candidate_id: 'verified-source-image-1',
      scores: { total: 0.9 },
      checks: { sharpness: { score: 900, pass: true }, size: { pass: true }, right_person: 'no_person_named' },
    })
    expect(cover.asset.photoDesk && 'checks_passed' in cover.asset.photoDesk ? cover.asset.photoDesk.checks_passed : []).toContain('sharpness')
    // The measured bytes were used; the photo was not downloaded again.
    expect(mocks.fetchUsableSourcePhoto).not.toHaveBeenCalled()
    // The blurry web photo was refused: slide 2 is artwork, with the refusal on its record.
    expect(second.asset).toMatchObject({ assetType: 'typographic_fallback', reasonCodes: [PHOTO_DESK_NO_PHOTO_ARTWORK] })
    expect(second.asset.photoDesk).toEqual({
      outcome: 'no_photo_passed',
      considered: 1,
      rejected: [{ candidate_id: 'visual-search-image-1', source_url: 'https://web.example/page', failed: ['sharpness'] }],
    })
    for (const slide of [third, fourth]) expect(slide.asset.reasonCodes).toEqual([PHOTO_DESK_NO_PHOTO_ARTWORK])
    // Never text-only, never a generated story picture.
    for (const slide of context!.input.slides) expect(slide.asset.reasonCodes ?? []).not.toContain(NO_REAL_PHOTO_TEXT_ONLY)
    expect(mocks.generateGraphicImage).not.toHaveBeenCalled()
    expect(context!.contentStage).toBeUndefined()
    expect(context!.photoDesk).toMatchObject({ candidates: 2, measured: 2, pairs_checked: 2, pairs_passed: 1, searched_for: [2, 3, 4], commons: { status: 'completed', queries: ['Blue Line'] } })
    // The web and Commons are searched only for the slides the cited photos leave uncovered: the
    // desk's coverage callback reads the cited photo as covering the cover, and nothing else.
    const search = mocks.runPhotoDeskSearch.mock.calls[0][0] as {
      coveredSlides: (verified: { match: unknown; measured: Map<string, unknown> }) => Set<number>
    }
    const initial = await mocks.runPhotoDeskSearch.mock.results[0].value as { initialMatch: unknown; measured: Map<string, unknown> }
    expect([...search.coveredSlides({ match: initial.initialMatch, measured: initial.measured })]).toEqual([1])
  })

  it('ENG-2401 — a cited article\'s photo is credited to its publisher or site, never the article\'s headline', async () => {
    const headline = 'Kanye West’s January 2 Abu Dhabi Concert: Plans for a 360-Degree Stadium Show'
    const load = async (row: Record<string, unknown>) => {
      mocks.resolveSourceImageUrls.mockResolvedValue([{ imageUrl: 'https://news.example/photo.jpg', sourceUrl: 'https://www.news.example/story', sourceName: headline, ...row }])
      const context = await loadHtmlCarouselContext('run-1', fakeClient({ photoPolicy: 'real_photos' }), undefined, { contentAssetModel: 'gpt-image-2.5-flare', photoDesk: true })
      return context!.input.slides[0].asset
    }
    // As `resolveSourceImageUrls` writes a source with no publisher name: its site.
    expect(await load({ outlet: 'news.example' })).toMatchObject({ reasonCode: 'verified_source_relevant_image', credit: 'Photo: news.example', photoDesk: { outlet: 'news.example' } })
    // With a publisher name, that name.
    expect((await load({ outlet: 'The National' })).credit).toBe('Photo: The National')
    // A row with no outlet at all still names the page's site, never its headline.
    expect((await load({})).credit).toBe('Photo: news.example')
  })

  it('ENG-977 fix-up — "only my figures, no web search": the desk searches nothing outside and no cited photo is used; the slides are the style\'s artwork', async () => {
    const brief = { generation_context: { operatorBrief: "The operator's request:\nMake a 4-slide carousel. Only my figures, no web search." } }
    const empty = { model: 'test', status: 'matched', analyses: [], scores: [], gateResults: [], assignments: [] }
    mocks.runPhotoDeskSearch.mockImplementationOnce(async (params: { verifiedCandidates: Array<{ id: string }> }) => ({
      initialMatch: empty,
      imageMatch: empty,
      visualSearch: { provider: 'openrouter', model: '', status: 'skipped', requestedImages: 0, candidatePages: [] },
      commons: { status: 'skipped', queries: [], photos: [] },
      openverse: { status: 'skipped', queries: [], photos: [] },
      google: { status: 'skipped', queries: [], photos: [] },
      libraryQueries: { status: 'skipped', bySlide: new Map() },
      searchedFor: [],
      candidates: params.verifiedCandidates,
      measured: new Map(),
    }))
    const context = await loadHtmlCarouselContext('run-1', fakeClient({ photoPolicy: 'real_photos' }, brief), undefined, {
      contentAssetModel: 'gpt-image-2.5-flare',
      photoDesk: true,
    })
    expect(mocks.runPhotoDeskSearch).toHaveBeenCalledTimes(1)
    const call = mocks.runPhotoDeskSearch.mock.calls[0][0] as { outsideSearch?: boolean; verifiedCandidates: Array<{ id: string }> }
    expect(call.outsideSearch).toBe(false)
    // The cited source's photo is outside material too: it is never a candidate.
    expect(call.verifiedCandidates).toEqual([])
    for (const slide of context!.input.slides) expect(slide.asset.reasonCodes).toEqual([PHOTO_DESK_NO_PHOTO_ARTWORK])
    expect(context!.photoDesk).toMatchObject({ outside_ruled_out: true, searched_for: [], commons: { status: 'skipped' } })
    expect(mocks.discoverPerplexityVisualSources).not.toHaveBeenCalled()
  })

  it('ENG-977 fix-up — a brief without that ask searches as before', async () => {
    const brief = { generation_context: { operatorBrief: "The operator's request:\nMake a 4-slide carousel about the Blue Line." } }
    const context = await loadHtmlCarouselContext('run-1', fakeClient({ photoPolicy: 'real_photos' }, brief), undefined, {
      contentAssetModel: 'gpt-image-2.5-flare',
      photoDesk: true,
    })
    expect(mocks.runPhotoDeskSearch).toHaveBeenCalledTimes(1)
    const call = mocks.runPhotoDeskSearch.mock.calls[0][0] as { outsideSearch?: boolean; verifiedCandidates: Array<{ id: string }> }
    expect(call.outsideSearch).toBeUndefined()
    expect(call.verifiedCandidates.map((candidate) => candidate.id)).toEqual(['verified-source-image-1'])
    expect(context!.photoDesk?.outside_ruled_out).toBeUndefined()
  })

  it('ENG-2444 — the picture briefs: a person brief names the slide\'s person, the desk gets the briefs, the matcher a soft hint, the record the briefs', async () => {
    const brief = (position: number, kind: string, subject: string, people: string[]) =>
      ({ position, kind, subject, people, because: '', occasion: null, occasionRequired: false, queries: [`${subject} photo`] })
    mocks.planBriefs.mockResolvedValue({
      status: 'completed',
      briefs: [brief(2, 'person', 'Mattar Al Tayer at the Blue Line', ['Mattar Al Tayer']), brief(3, 'object', 'a Blue Line train', [])],
    })
    const context = await loadHtmlCarouselContext('run-1', fakeClient({ photoPolicy: 'real_photos' }), undefined, {
      contentAssetModel: 'gpt-image-2.5-flare',
      photoDesk: true,
    })
    expect(mocks.planBriefs).toHaveBeenCalledTimes(1)
    expect(mocks.planBriefs.mock.calls[0][0]).toMatchObject({ articleTitle: 'Blue Line story', slides: [{ position: 1, headline: 'Headline 1' }, { position: 2 }, { position: 3 }, { position: 4 }] })
    const call = mocks.runPhotoDeskSearch.mock.calls[0][0] as {
      briefs?: Map<number, { subject: string }>
      requirements: Array<{ position: number; kind: string; personEntities?: string[]; reasonCodes: string[] }>
      slides: Array<{ position: number; body?: string; photoWanted?: string }>
    }
    expect([...(call.briefs?.keys() ?? [])]).toEqual([2, 3])
    expect(call.requirements.find((requirement) => requirement.position === 2)).toMatchObject({ kind: 'named_person', personEntities: ['Mattar Al Tayer'] })
    expect(call.requirements.find((requirement) => requirement.position === 2)?.reasonCodes).toContain('picture_brief_names_person')
    expect(call.requirements.find((requirement) => requirement.position === 3)?.kind).not.toBe('named_person')
    const slide3 = call.slides.find((slide) => slide.position === 3)
    expect(slide3?.body).toContain('Picture brief: a Blue Line train')
    expect(slide3?.photoWanted).toBeUndefined()
    expect(context!.photoDesk?.picture_briefs).toMatchObject({ status: 'completed', slides: [{ position: 2, kind: 'person', people: ['Mattar Al Tayer'] }, { position: 3, kind: 'object' }] })
    expect(context!.photoDesk?.google).toEqual({ status: 'skipped', queries: [], photos: 0 })
  })

  it('ENG-2444 phase 2c — a violent photo is refused unless the brand\'s Agent Config allows game and film violence; the desk gets the social reader', async () => {
    const WS = '11111111-2222-4333-8444-555555555555'
    const workspaceClient = (agentConfig: unknown): SupabaseClient => {
      const rows: Record<string, unknown> = {
        content_outputs: { id: 'output-1', carousel_copy: { slides: [1, 2, 3, 4].map((n) => ({ content: { headline: `Headline ${n}`, body: `Body copy for slide ${n}.` } })) } },
        runs: { client_workspace_id: WS, metadata: { format_intent: { modality: 'carousel', description: 'A 4-slide carousel', photoPolicy: 'real_photos' } }, news: { title: 'Blue Line story', summary: 'The Blue Line opens.', date: '2026-09-20', sources: [] } },
        client_workspaces: { agent_config: agentConfig },
      }
      return {
        from: (table: string) => {
          const chain = { select: () => chain, eq: () => chain, single: async () => ({ data: rows[table] ?? null, error: null }), maybeSingle: async () => ({ data: rows[table] ?? null, error: null }) }
          return chain
        },
      } as unknown as SupabaseClient
    }
    const violent = { ...analysis('visual-search-image-1'), violence: true }
    const sharpMeasurement = { width: 1600, height: 1067, dhash: 'ffffffffffffffff', sharpness: 900, window: { width: 1080, height: 945 }, coverScale: 0.89 }
    const base = mocks.runPhotoDeskSearch.getMockImplementation()!
    mocks.runPhotoDeskSearch.mockImplementation(async (params: Parameters<typeof base>[0]) => {
      const result = await base(params) as { imageMatch: { analyses: unknown[] }; measured: Map<string, unknown> }
      const match = { ...result.imageMatch, analyses: [analysis('verified-source-image-1'), violent] }
      return { ...result, initialMatch: match, imageMatch: match, measured: new Map([...result.measured, ['visual-search-image-1', { bytes: sourcePhoto, measurement: sharpMeasurement }]]) }
    })
    const load = (agentConfig: unknown) => loadHtmlCarouselContext('run-1', workspaceClient(agentConfig), WS, { contentAssetModel: 'gpt-image-2.5-flare', photoDesk: true })
    const off = await load({ carouselPhotoViolence: false })
    expect(off!.input.slides[1].asset.photoDesk).toMatchObject({ outcome: 'no_photo_passed', rejected: [{ candidate_id: 'visual-search-image-1', failed: ['violence'] }] })
    expect(off!.photoDesk?.violence_allowed).toBeUndefined()
    expect(typeof (mocks.runPhotoDeskSearch.mock.calls[0][0] as { socialPosts?: { read?: unknown } }).socialPosts?.read).toBe('function')
    // Andre, 27 Nov: allowed unless the workspace turns it off, so a config without the setting allows it.
    const on = await load({ customInstructions: '' })
    expect(on!.input.slides[1].asset).toMatchObject({ assetType: 'real_photo', photoDesk: { outcome: 'placed', candidate_id: 'visual-search-image-1', checks: { violence: true } } })
    expect(on!.photoDesk?.violence_allowed).toBe(true)
  })

  it('ENG-2444 — no brief is asked on an illustrations-only deck', async () => {
    await loadHtmlCarouselContext('run-1', fakeClient({ photoPolicy: 'illustrations_only' }), undefined, { contentAssetModel: 'gpt-image-2.5-flare', photoDesk: true })
    expect(mocks.planBriefs).not.toHaveBeenCalled()
  })

  it('ENG-2038 — on a "no illustrations" ask, a slide no photo passed is no longer text-only: the painter paints the set\'s picture, with the desk\'s record', async () => {
    const context = await loadHtmlCarouselContext('run-1', fakeClient({ photoPolicy: 'real_photos', noIllustrations: true }), undefined, {
      contentAssetModel: 'gpt-image-2.5-flare',
      photoDesk: true,
    })
    const [cover, second, third, fourth] = context!.input.slides
    expect(cover.asset).toMatchObject({ assetType: 'real_photo' })
    // ENG-2038 (Andre, 11 Nov: "No slide should be empty") — the desk's own artwork, as on any photo ask.
    for (const slide of [second, third, fourth]) {
      expect(slide.asset.reasonCodes).toEqual([PHOTO_DESK_NO_PHOTO_ARTWORK])
      expect(slide.asset.reasonCodes).not.toContain(NO_REAL_PHOTO_TEXT_ONLY)
    }
    // No operator choice and no unattended run: nothing says artwork was "allowed".
    expect(context!.noPhotoArtwork).toBeUndefined()
    expect(second.asset.photoDesk).toMatchObject({ outcome: 'no_photo_passed', rejected: [{ candidate_id: 'visual-search-image-1', failed: ['sharpness'] }] })
    expect(mocks.generateGraphicImage).not.toHaveBeenCalled()
  })

  it('ENG-917 — an UNATTENDED run paints those slides as artwork instead, each named for review, with every artwork guard', async () => {
    const context = await loadHtmlCarouselContext('run-1', fakeClient({ photoPolicy: 'real_photos', noIllustrations: true }), undefined, {
      contentAssetModel: 'gpt-image-2.5-flare',
      photoDesk: true,
      noPhotoArtwork: { by: 'unattended' },
    })
    const [cover, second, third, fourth] = context!.input.slides
    expect(cover.asset).toMatchObject({ assetType: 'real_photo' })
    expect(cover.asset.reasonCodes ?? []).not.toContain(NO_REAL_PHOTO_ARTWORK_UNATTENDED_CODE)
    for (const slide of [second, third, fourth]) {
      // The desk's own artwork (painted, never a photo) — plus the note saying why it was allowed.
      expect(slide.asset.reasonCodes).toEqual([PHOTO_DESK_NO_PHOTO_ARTWORK, NO_REAL_PHOTO_ARTWORK_UNATTENDED_CODE])
      expect(slide.asset.reasonCodes).not.toContain(NO_REAL_PHOTO_TEXT_ONLY)
    }
    expect(second.asset.photoDesk).toMatchObject({ outcome: 'no_photo_passed' })
    expect(context!.noPhotoArtwork).toEqual({ by: 'unattended', positions: [2, 3, 4] })
    // Nothing is generated before the painter: the artwork is the painter's.
    expect(mocks.generateGraphicImage).not.toHaveBeenCalled()
  })

  it('ENG-2038 — every uncovered slide is artwork now, but only the slide the operator named (ENG-917) is recorded as their choice', async () => {
    const context = await loadHtmlCarouselContext('run-1', fakeClient({ photoPolicy: 'real_photos', noIllustrations: true }), undefined, {
      contentAssetModel: 'gpt-image-2.5-flare',
      photoDesk: true,
      noPhotoArtwork: { by: 'operator', positions: [3] },
    })
    const [cover, second, third, fourth] = context!.input.slides
    expect(cover.asset).toMatchObject({ assetType: 'real_photo' })
    expect(third.asset.reasonCodes).toEqual([PHOTO_DESK_NO_PHOTO_ARTWORK, NO_REAL_PHOTO_ARTWORK_CHOSEN_CODE])
    // ENG-2038 — the slides the operator did not name are no longer text-only: the desk's artwork,
    // with no claim that the operator chose it (the chat and the visual lesson check read that code).
    for (const slide of [second, fourth]) {
      expect(slide.asset.reasonCodes).toEqual([PHOTO_DESK_NO_PHOTO_ARTWORK])
      expect(slide.asset.reasonCodes).not.toContain(NO_REAL_PHOTO_TEXT_ONLY)
    }
    expect(context!.noPhotoArtwork).toEqual({ by: 'operator', positions: [3] })
  })

  it('ENG-917 review round 1 — a repaint of the operator\'s artwork slide runs no photo search, matching or picture for any slide', async () => {
    const context = await loadHtmlCarouselContext('run-1', fakeClient({ photoPolicy: 'real_photos', noIllustrations: true }), undefined, {
      contentAssetModel: 'gpt-image-2.5-flare',
      photoDesk: true,
      noPhotoArtwork: { by: 'operator', positions: [3] },
      repaintOnly: [3],
    })
    expect(mocks.runPhotoDeskSearch).not.toHaveBeenCalled()
    expect(mocks.generateGraphicImage).not.toHaveBeenCalled()
    const [cover, second, third, fourth] = context!.input.slides
    expect(third.asset.reasonCodes).toEqual([PHOTO_DESK_NO_PHOTO_ARTWORK, NO_REAL_PHOTO_ARTWORK_CHOSEN_CODE])
    // The kept slides are the earlier render's: nothing is decided for them here.
    for (const slide of [cover, second, fourth]) expect(slide.asset.reasonCodes).toEqual(['kept_from_earlier_render'])
    expect(context!.noPhotoArtwork).toEqual({ by: 'operator', positions: [3] })
  })

  it('ENG-917 — the override is inert on a deck that did not ask for "no illustrations"', async () => {
    const context = await loadHtmlCarouselContext('run-1', fakeClient({ photoPolicy: 'real_photos' }), undefined, {
      contentAssetModel: 'gpt-image-2.5-flare',
      photoDesk: true,
      noPhotoArtwork: { by: 'unattended' },
    })
    for (const slide of context!.input.slides) expect(slide.asset.reasonCodes ?? []).not.toContain(NO_REAL_PHOTO_ARTWORK_UNATTENDED_CODE)
    expect(context!.noPhotoArtwork).toBeUndefined()
  })

  it('matcher down: a verified photo the desk refuses for a slide is passed over for the next one, and the record shows no false relevance failure (review, 1 Oct)', async () => {
    mocks.resolveSourceImageUrls.mockResolvedValue([
      { imageUrl: 'https://news.example/blurry.jpg', sourceUrl: 'https://news.example/one', sourceName: 'News' },
      { imageUrl: 'https://news.example/sharp.jpg', sourceUrl: 'https://news.example/two', sourceName: 'News' },
    ])
    const down = { model: 'test', status: 'vision_unavailable', analyses: [], scores: [], gateResults: [], assignments: [] }
    const measurement = (sharpness: number) => ({ width: 1600, height: 1067, dhash: sharpness > 100 ? 'ffffffffffffffff' : '0000000000000000', sharpness, window: { width: 1080, height: 945 }, coverScale: 0.89 })
    mocks.runPhotoDeskSearch.mockImplementation(async (params: { verifiedCandidates: Array<{ id: string }> }) => ({
      initialMatch: down,
      imageMatch: down,
      visualSearch: { provider: 'openrouter', model: 'test', status: 'skipped', requestedImages: 0, candidatePages: [] },
      commons: { status: 'skipped', queries: [], photos: [] },
      openverse: { status: 'skipped', queries: [], photos: [] },
      google: { status: 'skipped', queries: [], photos: [] },
      libraryQueries: { status: 'skipped', bySlide: new Map() },
      searchedFor: [],
      candidates: params.verifiedCandidates,
      measured: new Map([
        ['verified-source-image-1', { bytes: sourcePhoto, measurement: measurement(10) }],
        ['verified-source-image-2', { bytes: sourcePhoto, measurement: measurement(900) }],
      ]),
    }))
    const context = await loadHtmlCarouselContext('run-1', fakeClient({ photoPolicy: 'real_photos' }), undefined, {
      contentAssetModel: 'gpt-image-2.5-flare',
      photoDesk: true,
    })
    const [cover] = context!.input.slides
    expect(cover.asset).toMatchObject({ assetType: 'real_photo', candidateId: 'verified-source-image-2' })
    expect(cover.asset.reasonCodes).toEqual(expect.arrayContaining(['source_order_fallback']))
    const record = cover.asset.photoDesk as { outcome: string; checks_passed?: string[]; failed_checks?: string[] }
    expect(record.outcome).toBe('placed')
    expect(record.checks_passed).toContain('relevance')
    expect(record.failed_checks ?? []).not.toContain('relevance')
  })

  it('a phone photo with an EXIF orientation is placed upright (review, 1 Oct)', async () => {
    // 600 x 400 stored, Orientation 6: shown 400 wide by 600 tall.
    const rotated = await sharp({ create: { width: 600, height: 400, channels: 3, background: '#3366aa' } }).jpeg().withMetadata({ orientation: 6 }).toBuffer()
    const base = mocks.runPhotoDeskSearch.getMockImplementation()!
    mocks.runPhotoDeskSearch.mockImplementation(async (params: { verifiedCandidates: Array<{ id: string }> }) => {
      const result = await base(params) as { measured: Map<string, { bytes: Buffer; measurement: unknown }> }
      const cover = result.measured.get('verified-source-image-1')!
      result.measured.set('verified-source-image-1', { ...cover, bytes: rotated })
      return result
    })
    const context = await loadHtmlCarouselContext('run-1', fakeClient({ photoPolicy: 'real_photos' }), undefined, {
      contentAssetModel: 'gpt-image-2.5-flare',
      photoDesk: true,
    })
    const placed = context!.input.slides[0].resolvedImageUrl!
    const meta = await sharp(Buffer.from(placed.slice(placed.indexOf(',') + 1), 'base64')).metadata()
    expect([meta.width, meta.height]).toEqual([400, 600])
  })

  it('ENG-2038 — the template renderer (no photoDesk option) gives an uncovered slide a photo-style picture, and a deck with no photo ask whose set shows no photograph keeps today\'s path', async () => {
    const layered = await loadHtmlCarouselContext('run-1', fakeClient({ photoPolicy: 'real_photos', noIllustrations: true }), undefined, { contentAssetModel: 'gpt-image-2.5-flare' })
    expect(mocks.runPhotoDeskSearch).not.toHaveBeenCalled()
    expect(layered!.input.slides.some((slide) => slide.asset.reasonCodes?.includes(NO_REAL_PHOTO_TEXT_ONLY))).toBe(false)
    for (const slide of layered!.input.slides.filter((entry) => entry.asset.assetType !== 'real_photo')) {
      expect(slide.asset).toMatchObject({ assetType: 'ai_fallback', imageRegister: 'photographic' })
    }
    expect(layered!.photoDesk).toBeUndefined()
    const noAsk = await loadHtmlCarouselContext('run-1', fakeClient({}), undefined, { contentAssetModel: 'gpt-image-2.5-flare', photoDesk: true })
    expect(mocks.runPhotoDeskSearch).not.toHaveBeenCalled()
    expect(noAsk!.photoDesk).toBeUndefined()
  })

  // Andre, 29 Sep: "where real images are needed, search the web instead of leaving them blank" —
  // a slide whose style reference shows a photograph needs one, whether or not anyone asked.
  it('a deck with no photo ask: the desk takes the slides whose reference shows a photo; the rest keep their story pictures', async () => {
    const box = { x: 0, y: 0, width: 1, height: 0.6 }
    const layout = (photo: boolean) => ({
      mediaBox: box,
      photoSpots: photo ? [{ box, overlayRoles: [] }] : [],
      source: 'reconciled_component_analysis' as const,
      confidence: 0.9,
      warnings: [],
    })
    profile = {
      ...PICTURE_PROFILE,
      referenceKind: 'reference_set',
      referenceCount: 2,
      referenceSequence: [
        { position: 1, archetypeId: PICTURE_PROFILE.slideArchetypes[0].id, slideClass: 'cover', layout: layout(true) },
        // An illustrated picture box: a picture, but not a photograph.
        { position: 2, archetypeId: PICTURE_PROFILE.slideArchetypes[1].id, slideClass: 'content', layout: layout(false) },
      ],
    }
    mocks.loadBrandIdentity.mockResolvedValue({
      name: 'Test Brand', referenceImageUrls: [], adHocReferenceCount: 0, visualIdentity: { style_reference_asset_ids: ['ref-1', 'ref-2'] },
      palette: [], colors: null, paletteDirective: 'Navy and white.', lensVoiceBrief: null, logoPlacement: null,
    })
    try {
      const context = await loadHtmlCarouselContext('run-1', fakeClient({}), undefined, { contentAssetModel: 'gpt-image-2.5-flare', photoDesk: true })
      expect(mocks.runPhotoDeskSearch).toHaveBeenCalledTimes(1)
      // Every picture slide is searched for, so the story pictures can use what the desk leaves.
      expect((mocks.runPhotoDeskSearch.mock.calls[0][0] as { slides: unknown[] }).slides).toHaveLength(4)
      expect(context!.photoDesk).toMatchObject({ scope: 'photo_spots', desk_slides: [1] })
      const [cover, second, third] = context!.input.slides
      // The cover's reference shows a photo: the desk placed the sharp source photo there, on record.
      expect(cover.asset).toMatchObject({ assetType: 'real_photo', photoDesk: { outcome: 'placed', candidate_id: 'verified-source-image-1' } })
      // Slide 2's reference is an illustration box, so it keeps today's path: the web photo that
      // matched it (a content reference for the painter), with no desk record and no desk checks.
      expect(second.asset).toMatchObject({ assetType: 'real_photo', candidateId: 'visual-search-image-1' })
      expect(second.asset.photoDesk).toBeUndefined()
      // Slides 3 and 4 matched nothing: generated story pictures, as before — not artwork.
      expect(third.asset.assetType).toBe('ai_fallback')
      for (const slide of context!.input.slides) expect(slide.asset.reasonCodes ?? []).not.toContain(PHOTO_DESK_NO_PHOTO_ARTWORK)
      expect(mocks.generateGraphicImage).toHaveBeenCalledTimes(2)

      // No photo passes for the cover (every candidate measures blurry): the set's picture as
      // artwork — never blank — while slide 2 keeps its photo.
      const search = mocks.runPhotoDeskSearch.getMockImplementation() as (params: unknown) => Promise<Record<string, unknown>>
      mocks.runPhotoDeskSearch.mockImplementationOnce(async (params: unknown) => {
        const result = await search(params)
        const blurred = [...(result.measured as Map<string, { bytes: Buffer; measurement: Record<string, unknown> }>)]
          .map(([id, entry]) => [id, { ...entry, measurement: { ...entry.measurement, sharpness: 10 } }] as const)
        return { ...result, measured: new Map(blurred) }
      })
      const blurry = await loadHtmlCarouselContext('run-1', fakeClient({}), undefined, { contentAssetModel: 'gpt-image-2.5-flare', photoDesk: true })
      expect(blurry!.input.slides[0].asset).toMatchObject({ assetType: 'typographic_fallback', reasonCodes: [PHOTO_DESK_NO_PHOTO_ARTWORK] })
      expect(blurry!.input.slides[0].asset.photoDesk).toMatchObject({ outcome: 'no_photo_passed', rejected: [{ candidate_id: 'verified-source-image-1', failed: ['sharpness'] }] })
      expect(blurry!.input.slides[1].asset.assetType).toBe('real_photo')
    } finally {
      profile = PICTURE_PROFILE
    }
  })

  // ENG-983 — staging 8fb2ccfe: the cover's photo also matched slides 2 and 3, whose references show
  // no photograph, so their story pictures were grounded on it and came back as the same photograph;
  // and a copy of a placed photo under another address could be placed again on a slide off the desk.
  it('ENG-1841 — two different photos of one building: the later slide gives its photo up (artwork here), says why, and the photo is never repainted', async () => {
    const bursa = (candidateId: string) => ({ ...analysis(candidateId), subjects: [], entities: ['Bursa Malaysia', 'Exchange Square'] })
    const measurement = (dhash: string) => ({ width: 1600, height: 1067, dhash, sharpness: 900, window: { width: 1080, height: 945 }, coverScale: 0.89 })
    const exterior2 = { id: 'visual-search-image-1', imageUrl: 'https://commons.example/exterior-2.jpg', sourceUrl: 'https://commons.example/exterior-2', outlet: 'commons.example' }
    const floor = { id: 'visual-search-image-2', imageUrl: 'https://web.example/floor.jpg', sourceUrl: 'https://web.example/floor', outlet: 'web.example' }
    const match = {
      model: 'test',
      status: 'matched',
      analyses: [bursa('verified-source-image-1'), bursa(exterior2.id), { ...analysis(floor.id), subjects: ['trading floor'] }],
      // Slide 3 would take the building's second photo too, once slide 2 gave it up.
      scores: [score(1, 'verified-source-image-1', 0.9), score(2, exterior2.id, 0.8), score(2, floor.id, 0.7), score(3, exterior2.id, 0.6)],
      gateResults: [passed(1, 'verified-source-image-1'), passed(2, exterior2.id), passed(2, floor.id), passed(3, exterior2.id)],
      assignments: [],
    }
    mocks.runPhotoDeskSearch.mockImplementation(async (params: { verifiedCandidates: Array<{ id: string }> }) => ({
      initialMatch: match,
      imageMatch: match,
      visualSearch: { provider: 'openrouter', model: 'test', status: 'completed', requestedImages: 3, candidatePages: [], searches: [] },
      commons: { status: 'completed', queries: [], photos: [] },
      openverse: { status: 'completed', queries: [], photos: [] },
      google: { status: 'skipped', queries: [], photos: [] },
      libraryQueries: { status: 'completed', bySlide: new Map() },
      searchedFor: [2, 3, 4],
      candidates: [...params.verifiedCandidates, exterior2, floor],
      measured: new Map([
        ['verified-source-image-1', { bytes: sourcePhoto, measurement: measurement('0000000000000000') }],
        [exterior2.id, { bytes: sourcePhoto, measurement: measurement('ffffffffffffffff') }],
        [floor.id, { bytes: sourcePhoto, measurement: measurement('0f0f0f0f0f0f0f0f') }],
      ]),
    }))
    // As placed first: the cover's building, the trading floor on 2, the building's second photo on 3.
    mocks.findRepeatedCarouselPictures.mockResolvedValue({ status: 'checked', repeats: [{ positions: [1, 3], subject: 'the same building exterior' }], unrelated: [], pictures: [] })
    const context = await loadHtmlCarouselContext('run-1', fakeClient({ photoPolicy: 'real_photos' }), undefined, { contentAssetModel: 'gpt-image-2.5-flare', photoDesk: true })
    // Every placed photo with no person in it is shown to the check, the trading floor's too.
    expect(mocks.findRepeatedCarouselPictures).toHaveBeenCalledTimes(1)
    expect(mocks.findRepeatedCarouselPictures.mock.calls[0][0].map((photo: { position: number }) => photo.position)).toEqual([1, 2, 3])
    expect(mocks.findRepeatedCarouselPictures.mock.calls[0][1]).toMatchObject({ maxRetries: 0 })
    const [cover, second, third] = context!.input.slides
    expect(cover.asset.photoDesk).toMatchObject({ outcome: 'placed', candidate_id: 'verified-source-image-1' })
    expect(second.asset.photoDesk).toMatchObject({ outcome: 'placed', candidate_id: floor.id })
    // Slide 3 had no other photo: it is the style's artwork, and says why.
    expect(third.asset).toMatchObject({ assetType: 'typographic_fallback', reasonCodes: [PHOTO_DESK_NO_PHOTO_ARTWORK] })
    expect(third.asset.photoDesk).toMatchObject({
      outcome: 'no_photo_passed',
      scene_repeat: { of: 1, avoided: exterior2.id, subject: 'the same building exterior' },
    })
    // The building's second photo goes on no slide, and is never handed to the painter (review).
    for (const slide of context!.input.slides.slice(1)) expect(slide.asset.photoDesk).not.toMatchObject({ candidate_id: exterior2.id })
    for (const [call] of mocks.generateGraphicImage.mock.calls) expect(JSON.stringify(call)).not.toContain('exterior-2.jpg')
  })

  it('ENG-1841 — a deck with one placed photo makes no scene check', async () => {
    await loadHtmlCarouselContext('run-1', fakeClient({ photoPolicy: 'real_photos' }), undefined, { contentAssetModel: 'gpt-image-2.5-flare', photoDesk: true })
    expect(mocks.findRepeatedCarouselPictures).not.toHaveBeenCalled()
  })

  it('ENG-983 — a photo on one slide is never placed again (nor a copy of it), nor handed to a story picture', async () => {
    const box = { x: 0, y: 0, width: 1, height: 0.6 }
    const layout = (photo: boolean) => ({
      mediaBox: box, photoSpots: photo ? [{ box, overlayRoles: [] }] : [], source: 'reconciled_component_analysis' as const, confidence: 0.9, warnings: [],
    })
    profile = {
      ...PICTURE_PROFILE,
      referenceKind: 'reference_set',
      referenceCount: 2,
      referenceSequence: [
        { position: 1, archetypeId: PICTURE_PROFILE.slideArchetypes[0].id, slideClass: 'cover', layout: layout(true) },
        { position: 2, archetypeId: PICTURE_PROFILE.slideArchetypes[1].id, slideClass: 'content', layout: layout(false) },
      ],
    }
    mocks.loadBrandIdentity.mockResolvedValue({
      name: 'Test Brand', referenceImageUrls: [], adHocReferenceCount: 0, visualIdentity: { style_reference_asset_ids: ['ref-1', 'ref-2'] },
      palette: [], colors: null, paletteDirective: 'Navy and white.', lensVoiceBrief: null, logoPlacement: null,
    })
    const measurement = (dhash: string) => ({ width: 1600, height: 1067, dhash, sharpness: 900, window: { width: 1080, height: 945 }, coverScale: 0.89 })
    // The cited photo, and the same picture at another size on an aggregator (its letterboxed copy
    // hashes far away): two candidates, one photo.
    const copy = { id: 'visual-search-image-1', imageUrl: 'https://news.example/photo.jpg?width=800&fill=blur', sourceUrl: 'https://agg.example/page', outlet: 'agg.example' }
    const match = {
      model: 'test',
      status: 'matched',
      analyses: [analysis('verified-source-image-1'), analysis(copy.id)],
      scores: [
        score(1, 'verified-source-image-1', 0.9), score(2, 'verified-source-image-1', 0.85), score(3, 'verified-source-image-1', 0.8),
        score(2, copy.id, 0.84), score(4, copy.id, 0.8),
      ],
      gateResults: [1, 2, 3, 4].flatMap((position) => [passed(position, 'verified-source-image-1'), passed(position, copy.id)]),
      assignments: [],
    }
    mocks.runPhotoDeskSearch.mockImplementation(async (params: { verifiedCandidates: Array<{ id: string }> }) => ({
      initialMatch: match,
      imageMatch: match,
      visualSearch: { provider: 'openrouter', model: 'test', status: 'completed', requestedImages: 3, candidatePages: [], searches: [] },
      commons: { status: 'completed', queries: [], photos: [] },
      openverse: { status: 'completed', queries: [], photos: [] },
      google: { status: 'skipped', queries: [], photos: [] },
      libraryQueries: { status: 'completed', bySlide: new Map() },
      searchedFor: [2, 3, 4],
      candidates: [...params.verifiedCandidates, copy],
      measured: new Map([
        ['verified-source-image-1', { bytes: sourcePhoto, measurement: measurement('0000000000000000') }],
        [copy.id, { bytes: sourcePhoto, measurement: measurement('ffffffffffffffff') }],
      ]),
    }))
    try {
      const context = await loadHtmlCarouselContext('run-1', fakeClient({}), undefined, { contentAssetModel: 'gpt-image-2.5-flare', photoDesk: true })
      const [cover, ...rest] = context!.input.slides
      expect(cover.asset).toMatchObject({ assetType: 'real_photo', photoDesk: { outcome: 'placed', candidate_id: 'verified-source-image-1' } })
      // Neither the photo nor its copy is placed on another slide.
      for (const slide of rest) expect(slide.asset.assetType).not.toBe('real_photo')
      // And no story picture is grounded on it: the painter is never handed the cover's photo.
      expect(mocks.generateGraphicImage).toHaveBeenCalled()
      for (const [call] of mocks.generateGraphicImage.mock.calls) expect(JSON.stringify(call)).not.toContain('news.example/photo.jpg')
    } finally {
      profile = PICTURE_PROFILE
    }
  })

  it('ENG-1841 review — a story-picture slide is never handed another photo of the scene a slide shows', async () => {
    const box = { x: 0, y: 0, width: 1, height: 0.6 }
    const layout = (photo: boolean) => ({
      mediaBox: box, photoSpots: photo ? [{ box, overlayRoles: [] }] : [], source: 'reconciled_component_analysis' as const, confidence: 0.9, warnings: [],
    })
    profile = {
      ...PICTURE_PROFILE,
      referenceKind: 'reference_set',
      referenceCount: 2,
      referenceSequence: [
        { position: 1, archetypeId: PICTURE_PROFILE.slideArchetypes[0].id, slideClass: 'cover', layout: layout(true) },
        { position: 2, archetypeId: PICTURE_PROFILE.slideArchetypes[1].id, slideClass: 'content', layout: layout(false) },
      ],
    }
    mocks.loadBrandIdentity.mockResolvedValue({
      name: 'Test Brand', referenceImageUrls: [], adHocReferenceCount: 0, visualIdentity: { style_reference_asset_ids: ['ref-1', 'ref-2'] },
      palette: [], colors: null, paletteDirective: 'Navy and white.', lensVoiceBrief: null, logoPlacement: null,
    })
    const measurement = (dhash: string) => ({ width: 1600, height: 1067, dhash, sharpness: 900, window: { width: 1080, height: 945 }, coverScale: 0.89 })
    const bursa = (candidateId: string) => ({ ...analysis(candidateId), subjects: [], entities: ['Bursa Malaysia', 'Exchange Square'] })
    // The cited photo of the building, and ANOTHER photo of it (far apart in dHash: not a copy).
    const second = { id: 'visual-search-image-1', imageUrl: 'https://commons.example/exterior-2.jpg', sourceUrl: 'https://commons.example/exterior-2', outlet: 'commons.example' }
    const match = {
      model: 'test',
      status: 'matched',
      analyses: [bursa('verified-source-image-1'), bursa(second.id)],
      scores: [score(1, 'verified-source-image-1', 0.9), score(2, second.id, 0.84)],
      gateResults: [passed(1, 'verified-source-image-1'), passed(2, second.id)],
      assignments: [],
    }
    mocks.runPhotoDeskSearch.mockImplementation(async (params: { verifiedCandidates: Array<{ id: string }> }) => ({
      initialMatch: match,
      imageMatch: match,
      visualSearch: { provider: 'openrouter', model: 'test', status: 'completed', requestedImages: 3, candidatePages: [], searches: [] },
      commons: { status: 'completed', queries: [], photos: [] },
      openverse: { status: 'completed', queries: [], photos: [] },
      google: { status: 'skipped', queries: [], photos: [] },
      libraryQueries: { status: 'completed', bySlide: new Map() },
      searchedFor: [2, 3, 4],
      candidates: [...params.verifiedCandidates, second],
      measured: new Map([
        ['verified-source-image-1', { bytes: sourcePhoto, measurement: measurement('0000000000000000') }],
        [second.id, { bytes: sourcePhoto, measurement: measurement('ffffffffffffffff') }],
      ]),
    }))
    mocks.findRepeatedCarouselPictures.mockResolvedValue({ status: 'checked', repeats: [{ positions: [1, 2], subject: 'the same building' }], unrelated: [], pictures: [] })
    try {
      const context = await loadHtmlCarouselContext('run-1', fakeClient({}), undefined, { contentAssetModel: 'gpt-image-2.5-flare', photoDesk: true })
      const [cover, ...rest] = context!.input.slides
      expect(mocks.findRepeatedCarouselPictures).toHaveBeenCalledTimes(1)
      expect(cover.asset).toMatchObject({ assetType: 'real_photo', photoDesk: { outcome: 'placed', candidate_id: 'verified-source-image-1' } })
      for (const slide of rest) expect(slide.asset.assetType).not.toBe('real_photo')
      // The building's second photo grounds no story picture either: it would be painted back.
      expect(mocks.generateGraphicImage).toHaveBeenCalled()
      for (const [call] of mocks.generateGraphicImage.mock.calls) expect(JSON.stringify(call)).not.toContain('exterior-2.jpg')
    } finally {
      profile = PICTURE_PROFILE
    }
  })

  it('ENG-983 — a repaint never places a photo one of its kept slides shows', async () => {
    const context = await loadHtmlCarouselContext('run-1', fakeClient({ photoPolicy: 'real_photos' }), undefined, {
      contentAssetModel: 'gpt-image-2.5-flare',
      photoDesk: true,
      repaintOnly: [1],
      keptPhotoUrls: ['https://news.example/photo.jpg?width=1200'],
    })
    // The cited photo passed every check for the cover, but a kept slide already shows it.
    expect(context!.input.slides[0].asset.assetType).not.toBe('real_photo')
    expect(context!.input.slides[0].asset.reasonCodes).toEqual([PHOTO_DESK_NO_PHOTO_ARTWORK])
  })

  // Staging, 29 Sep (review round 1, finding 2) — the desk sizes its window from the spot the painter
  // fills: the routed reference's pixels are read once, here, and the profile handed on carries them.
  it('reads the routed reference\'s photo spot off its pixels once, and the desk and the handed-on profile use that same spot', async () => {
    const W = 540, H = 675
    // Design 3's shape: a photo darkening from 0.5 into a flat black panel at 0.69.
    const raw = Buffer.alloc(W * H * 3)
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const f = y / H
      const t = f < 0.5 ? 0 : Math.min(1, (f - 0.5) / 0.19)
      raw.set(f >= 0.69 ? [0, 0, 0] : [60 + ((x * 7 + y * 3) % 170), 50 + ((x * 3 + y * 5) % 150), 40 + ((x + y * 2) % 160)].map((v) => Math.round(v * (1 - t))), (y * W + x) * 3)
    }
    const png = await sharp(raw, { raw: { width: W, height: H, channels: 3 } }).png().toBuffer()
    mocks.referenceImages.set('https://set/1.png', { base64: png.toString('base64'), mime: 'image/png' })
    mocks.styleUrls.mockResolvedValue(['https://set/1.png', 'https://set/2.png'])
    const cut = { x: 0, y: 0, width: 1, height: 0.585 }
    const layout = (photo: boolean) => ({
      mediaBox: cut,
      photoSpots: photo ? [{ box: cut, overlayRoles: [] }] : [],
      bodySlot: { box: { x: 0.05, y: 0.709, width: 0.9, height: 0.22 }, presence: 'required' as const },
      source: 'reconciled_component_analysis' as const,
      confidence: 0.9,
      warnings: [],
    })
    profile = {
      ...PICTURE_PROFILE,
      referenceKind: 'reference_set',
      referenceCount: 2,
      referenceSequence: [
        { position: 1, archetypeId: PICTURE_PROFILE.slideArchetypes[0].id, slideClass: 'cover', layout: layout(true) },
        { position: 2, archetypeId: PICTURE_PROFILE.slideArchetypes[1].id, slideClass: 'content', layout: layout(false) },
      ],
    } as unknown as typeof profile
    mocks.loadBrandIdentity.mockResolvedValue({
      name: 'Test Brand', referenceImageUrls: [], adHocReferenceCount: 0, visualIdentity: { style_reference_asset_ids: ['ref-1', 'ref-2'] },
      palette: [], colors: null, paletteDirective: 'Navy and white.', lensVoiceBrief: null, logoPlacement: null,
    })
    try {
      const context = await loadHtmlCarouselContext('run-1', fakeClient({}), undefined, { contentAssetModel: 'gpt-image-2.5-flare', photoDesk: true })
      const spot = context!.input.styleProfile.referenceSequence[0].layout!.photoSpots![0]
      // Run on from 0.585 through the tail, and never past the body copy's top less its padding.
      expect(spot.box.height).toBeGreaterThan(0.66)
      expect(spot.box.height).toBeLessThan(0.709)
      expect(spot.pixelReading).toMatchObject({ analysedBox: cut })
      // The desk measured exactly that window (the painter's requested box on the slide).
      expect(context!.photoDesk!.windows['1']).toEqual({ width: 1080, height: Math.round(spot.box.height * 1350), photoSpot: true, spotCount: 1 })
      expect(context!.photoDesk).toMatchObject({ spot_reading: { read: [1], unread: [] } })
      // And the search was sized from it too.
      const search = mocks.runPhotoDeskSearch.mock.calls[0][0] as { windows: Array<{ width: number; height: number }> }
      expect(search.windows).toContainEqual({ width: 1080, height: Math.round(spot.box.height * 1350) })
    } finally {
      profile = PICTURE_PROFILE
      mocks.referenceImages.clear()
      mocks.styleUrls.mockResolvedValue([])
      mocks.loadBrandIdentity.mockReset()
    }
  })
})

describe('ENG-1893 — a several-panel slide takes a different passing photo in each panel', () => {
  it('the cover\'s 3 panels: its main photo, then the stills and photos the desk passed for it (stills first), on its asset, desk record and stored assignment', async () => {
    const panels = [0.02, 0.36, 0.7].map((y) => ({ box: { x: 0.05, y, width: 0.9, height: 0.28 }, overlayRoles: [] }))
    profile = {
      ...PICTURE_PROFILE,
      referenceKind: 'reference_set',
      referenceCount: 1,
      referenceSequence: [{
        position: 1, archetypeId: PICTURE_PROFILE.slideArchetypes[0].id, slideClass: 'cover',
        layout: { mediaBox: panels[0].box, photoSpots: panels, source: 'reconciled_component_analysis' as const, confidence: 0.9, warnings: [] },
      }],
    }
    mocks.loadBrandIdentity.mockResolvedValue({
      name: 'Test Brand', referenceImageUrls: [], adHocReferenceCount: 0, visualIdentity: { style_reference_asset_ids: ['ref-1'] },
      palette: [], colors: null, paletteDirective: 'Navy and white.', lensVoiceBrief: null, logoPlacement: null,
    })
    const measurement = (dhash: string) => ({ width: 1600, height: 1067, dhash, sharpness: 900, window: { width: 972, height: 378 }, coverScale: 0.6 })
    const ids = ['verified-source-image-1', 'video-still-1', 'visual-search-image-2', 'visual-search-image-3', 'video-still-2']
    const match = {
      model: 'test',
      status: 'matched',
      analyses: ids.map(analysis),
      // The cover: its main photo wins; a still, two web photos and a second still also fit it.
      scores: [score(1, 'verified-source-image-1', 0.95), score(1, 'video-still-1', 0.8), score(1, 'visual-search-image-2', 0.9), score(1, 'visual-search-image-3', 0.85), score(1, 'video-still-2', 0.75)],
      gateResults: ids.map((id) => passed(1, id)),
      assignments: [],
    }
    mocks.runPhotoDeskSearch.mockImplementationOnce(async () => ({
      initialMatch: match,
      imageMatch: match,
      visualSearch: { provider: 'openrouter', model: 'test', status: 'completed', requestedImages: 3, candidatePages: [], searches: [] },
      commons: { status: 'completed', queries: [], photos: [] },
      openverse: { status: 'completed', queries: [], photos: [] },
      google: { status: 'skipped', queries: [], photos: [] },
      libraryQueries: { status: 'completed', bySlide: new Map() },
      searchedFor: [1],
      candidates: [
        { id: 'verified-source-image-1', imageUrl: 'https://news.example/photo.jpg', sourceUrl: 'https://news.example/story', sourceName: 'News' },
        { id: 'video-still-1', imageUrl: 'https://cdn.example/still-725.jpg', sourceUrl: 'https://youtu.be/v?t=725', sourceName: 'Still from Aurum Story (YouTube)' },
        { id: 'visual-search-image-2', imageUrl: 'https://web.example/two.jpg', sourceUrl: 'https://web.example/two', outlet: 'web.example' },
        // The same photo as the main one under another address: never a second panel.
        { id: 'visual-search-image-3', imageUrl: 'https://web.example/three.jpg', sourceUrl: 'https://web.example/three', outlet: 'web.example' },
        { id: 'video-still-2', imageUrl: 'https://cdn.example/still-2722.jpg', sourceUrl: 'https://youtu.be/v?t=2722', sourceName: 'Still from Aurum Story (YouTube)' },
      ],
      measured: new Map([
        ['verified-source-image-1', { bytes: sourcePhoto, measurement: measurement('0000000000000000') }],
        ['video-still-1', { bytes: sourcePhoto, measurement: measurement('ffffffffffffffff') }],
        ['visual-search-image-2', { bytes: sourcePhoto, measurement: measurement('0f0f0f0f0f0f0f0f') }],
        ['visual-search-image-3', { bytes: sourcePhoto, measurement: measurement('0000000000000001') }],
        ['video-still-2', { bytes: sourcePhoto, measurement: measurement('f0f0f0f0f0f0f0f0') }],
      ]),
    }))
    try {
      const context = await loadHtmlCarouselContext('run-1', fakeClient({ photoPolicy: 'real_photos' }), undefined, { contentAssetModel: 'gpt-image-2.5-flare', photoDesk: true })
      const cover = context!.input.slides[0]
      expect(cover.asset).toMatchObject({ assetType: 'real_photo', candidateId: 'verified-source-image-1' })
      // Two further panels: the stills first (best score first), never the main photo's copy.
      expect(cover.asset.extraPhotos?.map((extra) => extra.candidateId)).toEqual(['video-still-1', 'video-still-2'])
      expect(cover.asset.extraPhotos?.[0]).toMatchObject({ imageUrl: 'https://cdn.example/still-725.jpg', sourceUrl: 'https://youtu.be/v?t=725', credit: 'Still from Aurum Story (YouTube)' })
      expect(cover.extraResolvedImageUrls).toHaveLength(2)
      for (const url of cover.extraResolvedImageUrls ?? []) expect(url.startsWith('data:image/png;base64,')).toBe(true)
      expect(cover.asset.photoDesk).toMatchObject({ outcome: 'placed', extra_photos: [{ candidate_id: 'video-still-1', image_url: 'https://cdn.example/still-725.jpg' }, { candidate_id: 'video-still-2' }] })
      // An export replays the same panels.
      expect(context!.semanticAssignments[0].extraPhotos?.map((extra) => extra.candidateId)).toEqual(['video-still-1', 'video-still-2'])
      // The other slides show none of them.
      for (const slide of context!.input.slides.slice(1)) {
        expect(['video-still-1', 'video-still-2']).not.toContain(slide.asset.candidateId)
      }
    } finally {
      profile = PICTURE_PROFILE
    }
  })
})

describe('ENG-921 — a photo asked for in chat, on the slides a repaint paints', () => {
  const WS = '11111111-2222-4333-8444-555555555555'
  const REF = `agent-chat-attachments/${WS}/mine.jpg`
  const SIGNED = 'https://storage.example/signed/mine.jpg'
  /** The deck's stored copy, with each named slide carrying a request (as the slide change sends it). */
  const copyWith = (requests: Record<number, unknown>) => ({
    slides: [1, 2, 3, 4].map((n) => ({ position: n, content: { headline: `Headline ${n}`, body: `Body copy for slide ${n}.` }, ...(requests[n] ? { photo_request: requests[n] } : {}) })),
  })
  function chatClient(stored: unknown = copyWith({}), metadata: Record<string, unknown> = {}): SupabaseClient {
    const rows: Record<string, unknown> = {
      content_outputs: { id: 'output-1', carousel_copy: stored },
      runs: { client_workspace_id: WS, metadata: { format_intent: { modality: 'carousel', description: 'A 4-slide carousel' }, ...metadata }, news: { title: 'Blue Line story', summary: 'The Blue Line opens.', date: '2026-09-20', sources: [] } },
    }
    return {
      from: (table: string) => {
        const chain = { select: () => chain, eq: () => chain, single: async () => ({ data: rows[table] ?? null, error: null }) }
        return chain
      },
      storage: { from: () => ({ createSignedUrl: async (path: string) => ({ data: path === `${WS}/mine.jpg` ? { signedUrl: SIGNED } : null }) }) },
    } as unknown as SupabaseClient
  }
  beforeEach(() => {
    mocks.referenceImages.set(SIGNED, { base64: sourcePhoto.toString('base64'), mime: 'image/jpeg' })
  })
  afterEach(() => { mocks.referenceImages.delete(SIGNED) })

  it('"use this photo on slide 2": the operator\'s photo goes on slide 2 whatever the matcher scored, recorded as theirs, and the slide is a photo ask', async () => {
    const context = await loadHtmlCarouselContext('run-1', chatClient(), WS, {
      contentAssetModel: 'gpt-image-2.5-flare',
      photoDesk: true,
      repaintOnly: [2],
      carouselCopyOverride: copyWith({ 2: { kind: 'operator_photo', ref: REF } }),
    })
    const search = mocks.runPhotoDeskSearch.mock.calls[0][0] as { verifiedCandidates: Array<{ id: string; sourceUrl: string }> }
    expect(search.verifiedCandidates.find((candidate) => candidate.id.startsWith('operator-photo-'))).toMatchObject({ sourceUrl: REF })
    const second = context!.input.slides[1]
    expect(second.asset).toMatchObject({ assetType: 'real_photo', reasonCode: 'operator_upload_selected', sourceUrl: REF })
    expect(second.asset.reasonCodes).toContain('operator_supplied_photo')
    expect(second.asset.photoDesk).toMatchObject({ outcome: 'placed', operator_supplied: true })
    expect(context!.photoAsk).toBe(true)
  })

  it('a request on the STORED copy is never honoured (a full render, or a repaint of other slides)', async () => {
    const stored = copyWith({ 2: { kind: 'operator_photo', ref: REF } })
    const full = await loadHtmlCarouselContext('run-1', chatClient(stored), WS, { contentAssetModel: 'gpt-image-2.5-flare', photoDesk: true })
    expect(full!.input.slides[1].asset.reasonCode).not.toBe('operator_upload_selected')
    vi.clearAllMocks()
    const other = await loadHtmlCarouselContext('run-1', chatClient(stored), WS, {
      contentAssetModel: 'gpt-image-2.5-flare', photoDesk: true, repaintOnly: [3], carouselCopyOverride: stored,
    })
    expect(other!.input.slides.map((slide) => slide.asset.reasonCode)).not.toContain('operator_upload_selected')
  })

  it('"search again for slide 2": the desk is told to search wider, and a cited photo turned down last time is left out', async () => {
    const context = await loadHtmlCarouselContext('run-1', chatClient(), WS, {
      contentAssetModel: 'gpt-image-2.5-flare',
      photoDesk: true,
      repaintOnly: [2],
      carouselCopyOverride: copyWith({ 2: { kind: 'search_again', subject: 'Blue Line train', excludePages: ['https://news.example/story'], triedQueries: ['Blue Line'] } }),
    })
    const search = mocks.runPhotoDeskSearch.mock.calls[0][0] as { again: unknown; verifiedCandidates: Array<{ sourceUrl: string }> }
    expect(search.again).toEqual({ slides: [2], subject: 'Blue Line train', excludePages: ['https://news.example/story'], triedQueries: ['Blue Line'] })
    expect(search.verifiedCandidates.map((candidate) => candidate.sourceUrl)).not.toContain('https://news.example/story')
    expect(context!.photoDesk).toMatchObject({ search_again: { slides: [2], subject: 'Blue Line train', excluded_pages: 1 } })
    // Review round 1 — the matcher reads their subject on the slide too.
    // ENG-2061 — and a frame that does not show it cannot cover the slide.
    expect((search as unknown as { slides: Array<{ position: number; body?: string }> }).slides).toEqual([{ position: 2, headline: 'Headline 2', body: 'Body copy for slide 2.\nPhoto wanted: Blue Line train', photoWanted: 'Blue Line train' }])
  })

  it('ENG-2231 closing-slide gap — a picture note naming a person on a slide with no picture box takes the likeness and its hold', async () => {
    // Staging 22 Nov (variant 3a78f758): Fix slides on the closing slide, whose layout has no picture box and
    // which the photo desk skips, with a note naming Mattar Al Tayer — the painter drew him with no hold.
    profile = DEFAULT_CAROUSEL_STYLE_PROFILE
    try {
      const copy = copyWith({ 4: { kind: 'search_again', subject: 'a real photo of Mattar Al Tayer, Director-General of Dubai RTA', excludePages: [], triedQueries: [] } })
      const context = await loadHtmlCarouselContext('run-1', chatClient(copy), WS, {
        contentAssetModel: 'gpt-image-2.5-flare',
        photoDesk: true,
        repaintOnly: [4],
        carouselCopyOverride: copy,
      })
      const fourth = context!.input.slides[3]
      // Outside the picture flow: no desk record, no story picture — the path that skipped the check.
      expect(fourth.asset.photoDesk).toBeUndefined()
      expect(fourth.asset.assetType).toBe('typographic_fallback')
      expect(fourth.asset.reasonCodes).toContain('ai_person_likeness')
      expect(fourth.asset.personLikeness).toEqual({ names: ['Mattar Al Tayer'], depiction: 'photo_real' })
      expect(fourth.asset.pictureNoteChecked).toBe(true)
      // The kept slides decide nothing here, and carry no note.
      for (const slide of context!.input.slides.slice(0, 3)) expect(slide.asset.pictureNoteChecked).toBeUndefined()
    } finally {
      profile = PICTURE_PROFILE
    }
  })

  it('ENG-977 fix-up — on a deck whose operator said "no web search", asking in chat to search again is their newer word: the desk searches', async () => {
    const stored = copyWith({ 2: { kind: 'search_again', excludePages: [], triedQueries: [] } })
    await loadHtmlCarouselContext('run-1', chatClient(stored, { generation_context: { operatorBrief: "The operator's request:\nOnly my figures, no web search." } }), WS, {
      contentAssetModel: 'gpt-image-2.5-flare',
      photoDesk: true,
      repaintOnly: [2],
      carouselCopyOverride: stored,
    })
    const search = mocks.runPhotoDeskSearch.mock.calls[0][0] as { again?: unknown; outsideSearch?: boolean }
    expect(search.again).toMatchObject({ slides: [2] })
    expect(search.outsideSearch).toBeUndefined()
  })
})
