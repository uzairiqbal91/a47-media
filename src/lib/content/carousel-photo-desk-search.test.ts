import sharp from 'sharp'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  match: vi.fn(),
  extend: vi.fn(),
  focused: vi.fn(),
  commons: vi.fn(),
  fetchPhoto: vi.fn(),
}))

vi.mock('@/lib/content/carousel-image-matcher', async (original) => ({
  ...(await original<typeof import('@/lib/content/carousel-image-matcher')>()),
  matchCarouselImages: (...args: unknown[]) => mocks.match(...args),
  extendCarouselImageMatch: (...args: unknown[]) => mocks.extend(...args),
}))
vi.mock('@/lib/content/perplexity-visual-search', async (original) => ({
  ...(await original<typeof import('@/lib/content/perplexity-visual-search')>()),
  discoverFocusedVisualSources: (...args: unknown[]) => mocks.focused(...args),
}))
vi.mock('@/lib/content/wikimedia-commons-photos', () => ({ searchWikimediaCommonsPhotos: (...args: unknown[]) => mocks.commons(...args) }))
// The desk's fetch says why a download failed: a null from the mock is a transient failure.
vi.mock('@/lib/content/source-photo-validation', () => ({
  fetchSourcePhotoDetailed: async (url: string) => {
    const bytes = await mocks.fetchPhoto(url)
    if (bytes instanceof Buffer) return { bytes }
    return bytes && typeof bytes === 'object' ? bytes : { failure: 'network', retryable: true }
  },
}))

import { commonsQueriesFor, runPhotoDeskSearch } from '@/lib/content/carousel-photo-desk-search'
import type { CarouselImageCandidate } from '@/lib/content/carousel-image-matcher'

const EMPTY_MATCH = { model: 'test', status: 'matched', analyses: [], scores: [], gateResults: [], assignments: [] }
const page = (pageUrl: string, focus: string, imageUrl = `${pageUrl}.jpg`) => ({ pageUrl, imageUrl, outlet: new URL(pageUrl).hostname, status: 'usable', focus, pageText: `about ${pageUrl}` })

let photo: Buffer
beforeEach(async () => {
  vi.clearAllMocks()
  photo = await sharp({ create: { width: 1600, height: 1067, channels: 3, background: '#557799' } }).jpeg().toBuffer()
  mocks.fetchPhoto.mockResolvedValue(photo)
  mocks.match.mockImplementation(async (_slides: unknown, candidates: CarouselImageCandidate[], _req: unknown, options: { fetchPhoto: (c: CarouselImageCandidate) => Promise<Buffer | null> }) => {
    await Promise.all(candidates.map((candidate) => options.fetchPhoto(candidate)))
    return EMPTY_MATCH
  })
  mocks.extend.mockImplementation(async (params: { newCandidates: CarouselImageCandidate[]; fetchPhoto: (c: CarouselImageCandidate) => Promise<Buffer | null> }) => {
    await Promise.all(params.newCandidates.map((candidate) => params.fetchPhoto(candidate)))
    return EMPTY_MATCH
  })
  mocks.focused.mockResolvedValue({
    provider: 'openrouter', model: 'test', status: 'completed', requestedImages: 3,
    candidatePages: [
      page('https://news.example/event', 'event'),
      page('https://www.gettyimages.com/detail/1', 'event'),
      page('https://cited.example/story', 'entity', 'https://cited.example/other.jpg'),
      page('https://gov.example/press', 'entity'),
      page('https://blog.example/broad', 'broad'),
    ],
  })
  mocks.commons.mockResolvedValue({ status: 'completed', queries: ['Blue Line'], photos: [{ imageUrl: 'https://upload.wikimedia.org/x.jpg', sourceUrl: 'https://commons.wikimedia.org/wiki/File:X.jpg', outlet: 'A / Wikimedia Commons, CC BY 2.0', pageText: 'X' }] })
})

const runParams = (): Parameters<typeof runPhotoDeskSearch>[0] => ({
  articleTitle: 'Blue Line opens',
  slides: [1, 2, 3].map((position) => ({ position, headline: `s${position}` })),
  verifiedCandidates: [{ id: 'verified-source-image-1', imageUrl: 'https://cited.example/story.jpg', sourceUrl: 'https://cited.example/story' }],
  requirements: [],
  eventDate: '2026-09-20',
  sourceOutlets: [],
  largestWindow: { width: 1080, height: 945 },
  webIdPrefix: 'visual-search-image-',
  isOperatorCandidate: (candidate) => candidate.id.startsWith('operator-photo-'),
})
const run = () => runPhotoDeskSearch(runParams())

describe('ENG-891 — the photo desk\'s search', () => {
  it('orders the pool cited → event/entity web → Commons → broader web, drops paid stock and repeats, and asks for every picture slide', async () => {
    const result = await run()
    expect(mocks.focused.mock.calls[0][0]).toMatchObject({ requestedImages: 3, eventDate: '2026-09-20' })
    expect(result.candidates.map((candidate) => [candidate.id, candidate.sourceUrl])).toEqual([
      ['verified-source-image-1', 'https://cited.example/story'],
      ['visual-search-image-1', 'https://news.example/event'],
      ['visual-search-image-2', 'https://gov.example/press'],
      ['visual-search-image-commons-1', 'https://commons.wikimedia.org/wiki/File:X.jpg'],
      ['visual-search-image-broad-1', 'https://blog.example/broad'],
    ])
    expect(result.candidates[1]).toMatchObject({ pageText: 'about https://news.example/event', outlet: 'news.example' })
    expect(result.measured.size).toBe(5)
    expect(result.measured.get('visual-search-image-1')!.measurement).toMatchObject({ width: 1600, height: 1067 })
  })

  it('searches the web and Commons only for the slides the cited photos leave uncovered, and not at all when they cover every one (review, 1 Oct)', async () => {
    const some = await runPhotoDeskSearch({ ...runParams(), coveredSlides: () => new Set([1, 2]) })
    expect(mocks.focused).toHaveBeenCalledTimes(1)
    expect(mocks.focused.mock.calls[0][0]).toMatchObject({ requestedImages: 1, slides: [{ position: 3, headline: 's3' }] })
    expect(mocks.commons.mock.calls[0][0]).toMatchObject({ limit: 2 })
    expect(some.searchedFor).toEqual([3])

    vi.clearAllMocks()
    const none = await runPhotoDeskSearch({ ...runParams(), coveredSlides: () => new Set([1, 2, 3]) })
    expect(mocks.focused).not.toHaveBeenCalled()
    expect(mocks.commons).not.toHaveBeenCalled()
    expect(mocks.extend).not.toHaveBeenCalled()
    expect(none).toMatchObject({ searchedFor: [], visualSearch: { status: 'skipped' }, commons: { status: 'skipped' } })
    expect(none.candidates.map((candidate) => candidate.id)).toEqual(['verified-source-image-1'])
    expect(none.measured.has('verified-source-image-1')).toBe(true)
  })

  it('measures each candidate\'s sharpness at every window size of the deck', async () => {
    const result = await runPhotoDeskSearch({ ...runParams(), windows: [{ width: 1080, height: 945 }, { width: 540, height: 400 }] })
    expect(Object.keys(result.measured.get('verified-source-image-1')!.measurement.sharpnessByWindow ?? {}).sort()).toEqual(['1080x945', '540x400'])
  })

  it('never retries a download that failed for good (a 4xx, not an image), and retries a transient one once (review, 1 Oct)', async () => {
    mocks.fetchPhoto.mockImplementation(async (url: string) => (url === 'https://gov.example/press.jpg'
      ? { failure: 'http_404', retryable: false }
      : url === 'https://news.example/event.jpg' && mocks.fetchPhoto.mock.calls.filter((call) => call[0] === url).length === 1
        ? { failure: 'http_503', retryable: true }
        : photo))
    const result = await run()
    const calls = mocks.fetchPhoto.mock.calls.map((call) => call[0] as string)
    expect(calls.filter((call) => call === 'https://gov.example/press.jpg')).toHaveLength(1)
    expect(calls.filter((call) => call === 'https://news.example/event.jpg')).toHaveLength(2)
    expect(result.measured.has('visual-search-image-2')).toBe(false)
    expect(result.measured.has('visual-search-image-1')).toBe(true)
  })

  it('the operator\'s photos do not use up the candidate budget; with no room for a web photo nothing is searched (review, 1 Oct)', async () => {
    const operator = Array.from({ length: 4 }, (_, index) => ({ id: `operator-photo-${index + 1}`, imageUrl: `https://storage.example/op-${index + 1}.jpg`, sourceUrl: '' }))
    const cited = Array.from({ length: 7 }, (_, index) => ({ id: `verified-source-image-${index + 1}`, imageUrl: `https://cited.example/${index + 1}.jpg`, sourceUrl: `https://cited.example/${index + 1}` }))
    const withOperator = await runPhotoDeskSearch({ ...runParams(), verifiedCandidates: [...operator, ...cited] })
    // 10 - 7 cited = room for 3 web photos, whatever the 4 operator photos.
    expect(withOperator.candidates.filter((candidate) => candidate.id.startsWith('visual-search-image-'))).toHaveLength(3)
    vi.clearAllMocks()
    const full = Array.from({ length: 10 }, (_, index) => ({ id: `verified-source-image-${index + 1}`, imageUrl: `https://cited.example/${index + 1}.jpg`, sourceUrl: `https://cited.example/${index + 1}` }))
    const noRoom = await runPhotoDeskSearch({ ...runParams(), verifiedCandidates: full })
    expect(mocks.focused).not.toHaveBeenCalled()
    expect(mocks.commons).not.toHaveBeenCalled()
    expect(noRoom.searchedFor).toEqual([])
  })

  it('downloads each candidate once for the matcher and the measurements, retrying a failed download once', async () => {
    mocks.fetchPhoto.mockImplementation(async (url: string) => (url === 'https://gov.example/press.jpg' && mocks.fetchPhoto.mock.calls.filter((call) => call[0] === url).length === 1 ? null : photo))
    const result = await run()
    const calls = mocks.fetchPhoto.mock.calls.map((call) => call[0] as string)
    for (const url of ['https://cited.example/story.jpg', 'https://news.example/event.jpg', 'https://upload.wikimedia.org/x.jpg']) {
      expect(calls.filter((call) => call === url)).toHaveLength(1)
    }
    expect(calls.filter((call) => call === 'https://gov.example/press.jpg')).toHaveLength(2)
    expect(result.measured.has('visual-search-image-2')).toBe(true)
  })

  it('searches Commons for the places and organisations first, then a person, then the title', () => {
    expect(commonsQueriesFor({
      requirements: [{ protectedEntities: ['Mattar Al Tayer', 'Dubai Metro', 'Al Jadaf'], identityEntities: ['Mattar Al Tayer'] }],
      articleTitle: 'RTA opens the Blue Line: 14 new stations',
    })).toEqual(['Dubai Metro', 'Al Jadaf', 'Mattar Al Tayer'])
    expect(commonsQueriesFor({ requirements: [], articleTitle: 'RTA opens the Blue Line: 14 new stations' })).toEqual(['RTA opens Blue Line'])
  })
})
