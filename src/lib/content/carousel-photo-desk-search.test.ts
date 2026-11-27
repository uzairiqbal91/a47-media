import sharp from 'sharp'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  match: vi.fn(),
  extend: vi.fn(),
  focused: vi.fn(),
  commons: vi.fn(),
  openverse: vi.fn(),
  google: vi.fn(),
  queries: vi.fn(),
  fetchPhoto: vi.fn(),
  operatorDownload: vi.fn(),
}))
vi.mock('@/lib/net/safe-fetch', async (original) => ({
  ...(await original<typeof import('@/lib/net/safe-fetch')>()),
  downloadImageAsBase64: (...args: unknown[]) => mocks.operatorDownload(...args),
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
vi.mock('@/lib/content/openverse-photos', () => ({ searchOpenversePhotos: (...args: unknown[]) => mocks.openverse(...args) }))
vi.mock('@/lib/content/serper-images', () => ({ searchGoogleImages: (...args: unknown[]) => mocks.google(...args) }))
vi.mock('@/lib/content/photo-library-queries', async (original) => ({
  ...(await original<typeof import('@/lib/content/photo-library-queries')>()),
  photoLibraryQueries: (...args: unknown[]) => mocks.queries(...args),
}))
// The desk's fetch says why a download failed: a null from the mock is a transient failure.
vi.mock('@/lib/content/source-photo-validation', () => ({
  fetchSourcePhotoDetailed: async (url: string) => {
    const bytes = await mocks.fetchPhoto(url)
    if (bytes instanceof Buffer) return { bytes }
    return bytes && typeof bytes === 'object' ? bytes : { failure: 'network', retryable: true }
  },
}))

import { commonsQueriesFor, googlePhotoFates, googlePoolOrder, googleSearchPlan, isOwnAccount, pickGooglePhotos, pickSocialPosts, runPhotoDeskSearch, socialPostCandidate } from '@/lib/content/carousel-photo-desk-search'
import type { PictureBrief } from '@/lib/content/carousel-picture-brief'
import type { CarouselImageCandidate } from '@/lib/content/carousel-image-matcher'
import { PHOTO_DESK_MAX_CANDIDATES } from '@/lib/content/carousel-photo-desk'

const EMPTY_MATCH = { model: 'test', status: 'matched', analyses: [], scores: [], gateResults: [], assignments: [] }
const page = (pageUrl: string, focus: string, imageUrl = `${pageUrl}.jpg`) => ({ pageUrl, imageUrl, outlet: new URL(pageUrl).hostname, status: 'usable', focus, pageText: `about ${pageUrl}` })

let photo: Buffer
beforeEach(async () => {
  vi.clearAllMocks()
  photo = await sharp({ create: { width: 1600, height: 1067, channels: 3, background: '#557799' } }).jpeg().toBuffer()
  mocks.fetchPhoto.mockResolvedValue(photo)
  mocks.operatorDownload.mockRejectedValue(new Error('offline'))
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
  mocks.openverse.mockResolvedValue({ status: 'completed', queries: ['Dubai Metro train'], photos: [{ imageUrl: 'https://live.staticflickr.com/1_b.jpg', sourceUrl: 'https://www.flickr.com/photos/b/1', outlet: 'B / Flickr via Openverse, CC BY 2.0', pageText: 'Y' }] })
  mocks.google.mockResolvedValue({ status: 'completed', queries: [], photos: [] })
  mocks.queries.mockResolvedValue({ status: 'completed', bySlide: new Map([[2, ['Dubai Metro train', 'metro station platform']], [3, ['railway construction site']]]) })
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
  it('orders the pool cited → event/entity web and library photos in turn → broader web, drops paid stock and repeats, and asks for every picture slide', async () => {
    const result = await run()
    expect(mocks.focused.mock.calls[0][0]).toMatchObject({ requestedImages: 3, eventDate: '2026-09-20' })
    // ENG-982 — the library photos (Commons, then Openverse) alternate with the news photos: on the
    // 2 Oct baseline the news search alone filled the budget and no library photo got in.
    expect(result.candidates.map((candidate) => [candidate.id, candidate.sourceUrl])).toEqual([
      ['verified-source-image-1', 'https://cited.example/story'],
      ['visual-search-image-1', 'https://news.example/event'],
      ['visual-search-image-commons-1', 'https://commons.wikimedia.org/wiki/File:X.jpg'],
      ['visual-search-image-2', 'https://gov.example/press'],
      ['visual-search-image-openverse-1', 'https://www.flickr.com/photos/b/1'],
      ['visual-search-image-broad-1', 'https://blog.example/broad'],
    ])
    expect(result.candidates[1]).toMatchObject({ pageText: 'about https://news.example/event', outlet: 'news.example' })
    expect(result.candidates[4]).toMatchObject({ outlet: 'B / Flickr via Openverse, CC BY 2.0' })
    expect(result.measured.size).toBe(6)
    expect(result.measured.get('visual-search-image-1')!.measurement).toMatchObject({ width: 1600, height: 1067 })
  })

  it('searches the web and Commons only for the slides the cited photos leave uncovered, and not at all when they cover every one (review, 1 Oct)', async () => {
    const some = await runPhotoDeskSearch({ ...runParams(), coveredSlides: () => new Set([1, 2]) })
    expect(mocks.focused).toHaveBeenCalledTimes(1)
    expect(mocks.focused.mock.calls[0][0]).toMatchObject({ requestedImages: 1, slides: [{ position: 3, headline: 's3' }] })
    expect(mocks.commons.mock.calls[0][0]).toMatchObject({ limit: 2 })
    expect(mocks.openverse.mock.calls[0][0]).toMatchObject({ limit: 2 })
    expect(mocks.queries.mock.calls[0][0]).toMatchObject({ slides: [{ position: 3, headline: 's3' }] })
    expect(some.searchedFor).toEqual([3])

    vi.clearAllMocks()
    const none = await runPhotoDeskSearch({ ...runParams(), coveredSlides: () => new Set([1, 2, 3]) })
    expect(mocks.focused).not.toHaveBeenCalled()
    expect(mocks.commons).not.toHaveBeenCalled()
    expect(mocks.openverse).not.toHaveBeenCalled()
    expect(mocks.queries).not.toHaveBeenCalled()
    expect(mocks.extend).not.toHaveBeenCalled()
    expect(none).toMatchObject({ searchedFor: [], visualSearch: { status: 'skipped' }, commons: { status: 'skipped' }, openverse: { status: 'skipped' } })
    expect(none.candidates.map((candidate) => candidate.id)).toEqual(['verified-source-image-1'])
    expect(none.measured.has('verified-source-image-1')).toBe(true)
  })

  it('ENG-2444 — the briefs\' Google Images photos lead the pool, credited as web photos, each from its own slide\'s searches; no briefs, no search', async () => {
    const brief = (position: number, kind: PictureBrief['kind'], queries: string[]): PictureBrief => ({ position, kind, subject: `subject ${position}`, people: [], because: '', occasion: null, occasionRequired: false, queries })
    const ign = { imageUrl: 'https://img.ign.example/gta.jpg', sourceUrl: 'https://www.ign.example/gta', sourceName: 'GTA VI', outlet: 'IGN' }
    const getty = { imageUrl: 'https://www.gettyimages.com/x.jpg', sourceUrl: 'https://www.gettyimages.com/detail/9' }
    const radio = { imageUrl: 'https://img.radio.example/wwfm.jpg', sourceUrl: 'https://radio.example/wwfm', outlet: 'Radio' }
    mocks.google.mockResolvedValue({
      status: 'completed',
      queries: ['GTA VI gameplay', 'Worldwide FM radio', 'GTA VI Vice City'],
      photos: [ign, getty, radio],
      byQuery: [[ign, getty], [radio], []],
    })
    const briefs = new Map([[1, brief(1, 'none', ['ignored query'])], [2, brief(2, 'work', ['GTA VI gameplay', 'GTA VI Vice City'])], [3, brief(3, 'object', ['Worldwide FM radio'])]])
    const result = await runPhotoDeskSearch({ ...runParams(), briefs })
    // Two slides of three photos each.
    expect(mocks.google.mock.calls[0][0]).toEqual({ queries: ['GTA VI gameplay', 'Worldwide FM radio', 'GTA VI Vice City'], limit: 6, maxMs: 20_000 })
    expect(result.google.status).toBe('completed')
    expect(result.candidates.map((candidate) => candidate.id)).toEqual([
      // Every searched slide's first Google photo leads; the other sources keep their order behind them.
      'verified-source-image-1',
      'visual-search-image-google-2-1',
      'visual-search-image-google-3-1',
      'visual-search-image-1',
      'visual-search-image-commons-1',
      'visual-search-image-2',
      'visual-search-image-openverse-1',
      'visual-search-image-broad-1',
    ])
    expect(result.candidates[1]).toMatchObject({ sourceUrl: 'https://www.ign.example/gta', outlet: 'IGN' })
    expect(result.googlePlan).toEqual([
      { position: 2, person: false, queries: ['GTA VI gameplay', 'GTA VI Vice City'], limit: 3 },
      { position: 3, person: false, queries: ['Worldwide FM radio'], limit: 3 },
    ])
    expect(result.googleTrace).toEqual([
      { id: 'visual-search-image-google-2-1', slide: 2, imageUrl: ign.imageUrl, sourceUrl: ign.sourceUrl },
      { id: 'visual-search-image-google-2-2', slide: 2, imageUrl: getty.imageUrl, sourceUrl: getty.sourceUrl, stopped: 'paid_stock' },
      { id: 'visual-search-image-google-3-1', slide: 3, imageUrl: radio.imageUrl, sourceUrl: radio.sourceUrl },
    ])

    vi.clearAllMocks()
    const without = await run()
    expect(mocks.google).not.toHaveBeenCalled()
    expect(without.google).toEqual({ status: 'skipped', queries: [], photos: [] })
    const covered = await runPhotoDeskSearch({ ...runParams(), briefs, coveredSlides: () => new Set([1, 2, 3]) })
    expect(mocks.google).not.toHaveBeenCalled()
    expect(covered.google).toEqual({ status: 'skipped', queries: [], photos: [] })
  })

  it('ENG-2444 (staging 90a9918c) — with little room every searched slide still gets a Google photo, the person slide first, and a 403 gives its place to the next result', async () => {
    const brief = (position: number, kind: PictureBrief['kind'], queries: string[]): PictureBrief => ({ position, kind, subject: `subject ${position}`, people: kind === 'person' ? ['Mattar Al Tayer'] : [], because: '', occasion: null, occasionRequired: false, queries })
    const photoOf = (name: string) => ({ imageUrl: `https://img.${name}.example/p.jpg`, sourceUrl: `https://${name}.example/story` })
    const mattar = ['tby', 'arabian', 'khaleej', 'gulf', 'rta', 'wam'].map(photoOf)
    const plans = ['udel', 'demarr', 'turn2'].map(photoOf)
    mocks.google.mockResolvedValue({
      status: 'completed',
      queries: ['Mattar Al Tayer portrait', 'road blueprint', 'Mattar Al Tayer RTA', 'Mattar Al Tayer Dubai', 'highway plans'],
      photos: [],
      byQuery: [[mattar[0], mattar[1]], [plans[0], plans[1]], [mattar[2], mattar[3]], [mattar[4], mattar[5]], [plans[2]]],
    })
    mocks.fetchPhoto.mockImplementation(async (url: string) => (url.includes('arabian') ? { failure: 'http_403', retryable: false } : photo))
    const briefs = new Map([
      [2, brief(2, 'person', ['Mattar Al Tayer portrait', 'Mattar Al Tayer RTA', 'Mattar Al Tayer Dubai'])],
      [3, brief(3, 'abstract', ['road blueprint', 'highway plans'])],
    ])
    // Fourteen cited photos: room for two web photos only.
    const verifiedCandidates = Array.from({ length: 14 }, (_, index) => ({ id: `verified-source-image-${index + 1}`, imageUrl: `https://cited.example/${index}.jpg`, sourceUrl: `https://cited.example/${index}` }))
    const result = await runPhotoDeskSearch({ ...runParams(), verifiedCandidates, briefs, coveredSlides: () => new Set([1]) })
    expect(mocks.google.mock.calls[0][0]).toMatchObject({ queries: ['Mattar Al Tayer portrait', 'road blueprint', 'Mattar Al Tayer RTA', 'Mattar Al Tayer Dubai', 'highway plans'], limit: 7 })
    // Review: room for two — the person slide's first photo, then the other slide's first.
    expect(result.candidates.slice(14).map((candidate) => candidate.sourceUrl)).toEqual(['https://tby.example/story', 'https://udel.example/story'])
    const tried = result.googleTrace!.filter((entry) => entry.slide === 2)
    // Its own searches in turn (portrait, RTA, Dubai, then each one's second), the 403 replaced by the next result.
    expect(tried.map((entry) => [entry.sourceUrl.replace(/^https:\/\/|\.example\/story$/g, ''), entry.stopped ?? 'ok'])).toEqual([
      ['tby', 'ok'], ['khaleej', 'ok'], ['rta', 'ok'], ['arabian', 'download_failed:http_403'], ['gulf', 'ok'],
    ])
    expect(result.downloadFailures?.get('visual-search-image-google-2-4')).toBe('http_403')
  })

  it('ENG-2444 — a round\'s matcher trouble is kept though a later round replaces its match', async () => {
    mocks.extend.mockImplementationOnce(async () => ({ ...EMPTY_MATCH, webPhotoMatch: { status: 'matched', candidateCount: 3, error: '1 of 2 batches failed: matcher returned invalid JSON — candidates.0.text_density' } }))
    const result = await runPhotoDeskSearch({
      ...runParams(),
      tryHarder: { coveredAfter: () => new Set(), deadlineAt: Date.now() + 600_000 },
    })
    expect(result.matcherErrors).toEqual([{ round: 'first', error: '1 of 2 batches failed: matcher returned invalid JSON — candidates.0.text_density' }])
  })

  it('ENG-2444 — Google search plan: a person slide all its searches and four photos, others three (two when three or more), at most eight searches and twelve photos', () => {
    const brief = (position: number, kind: PictureBrief['kind']): PictureBrief => ({ position, kind, subject: 's', people: [], because: '', occasion: null, occasionRequired: false, queries: [`q${position} one`, `q${position} two`, `q${position} three`] })
    const two = googleSearchPlan([2, 4], new Map([[2, brief(2, 'person')], [4, brief(4, 'abstract')]]))
    expect(two.queries).toEqual(['q2 one', 'q4 one', 'q2 two', 'q2 three', 'q4 two', 'q4 three'])
    expect(two.slides.map((slide) => [slide.position, slide.limit, slide.queries.length])).toEqual([[2, 4, 3], [4, 3, 3]])
    const five = googleSearchPlan([1, 2, 3, 4, 5], new Map([1, 2, 3, 4, 5].map((position) => [position, brief(position, position === 3 ? 'person' : 'place')])))
    expect(five.queries).toEqual(['q1 one', 'q2 one', 'q3 one', 'q4 one', 'q5 one', 'q3 two', 'q3 three', 'q1 two'])
    expect(five.slides.map((slide) => slide.limit)).toEqual([2, 2, 4, 2, 2])
    const many = googleSearchPlan([1, 2, 3, 4, 5, 6, 7], new Map([1, 2, 3, 4, 5, 6, 7].map((position) => [position, brief(position, position <= 2 ? 'person' : 'place')])))
    expect(many.slides.reduce((sum, slide) => sum + slide.limit, 0)).toBe(12)
    // Every other slide down to one photo first; only then does the last person slide give one up.
    expect(many.slides.map((slide) => slide.limit)).toEqual([4, 3, 1, 1, 1, 1, 1])
    expect(many.queries).toHaveLength(8)
    // A repeated query is searched once, for the first slide; a slide briefed `none` is not searched.
    expect(googleSearchPlan([1, 2], new Map([[1, { ...brief(1, 'place'), queries: ['same one'] }], [2, { ...brief(2, 'place'), queries: ['Same One', 'other'] }]])).queries).toEqual(['same one', 'other'])
    expect(googleSearchPlan([1], new Map([[1, brief(1, 'none')]]))).toEqual({ slides: [], queries: [] })
  })

  it('ENG-2444 — Google picks: the person slide chooses first, a photo found twice goes to it, and the slide stops trying after three spares', async () => {
    const row = (n: number) => ({ imageUrl: `https://img.example/${n}.jpg`, sourceUrl: `https://page.example/${n}` })
    const { picked, trace } = await pickGooglePhotos({
      plan: [{ position: 1, person: false, queries: ['place'], limit: 2 }, { position: 2, person: true, queries: ['person'], limit: 2 }],
      result: { status: 'completed', queries: ['place', 'person'], photos: [], byQuery: [[row(1), row(2), row(3)], [row(1), ...[4, 5, 6, 7, 8, 9].map(row)]] },
      idPrefix: 'w-',
      excluded: (photo) => (photo.imageUrl.endsWith('/9.jpg') ? 'already_a_candidate' : null),
      download: async (candidate) => (candidate.slide === 2 && candidate.imageUrl !== 'https://img.example/1.jpg' ? 'http_403' : null),
    })
    // The place slide never claims photo 1 (the person slide tried it first): its ids keep their place in its own results.
    expect(picked.map((candidate) => [candidate.id, candidate.slide])).toEqual([['w-google-1-2', 1], ['w-google-1-3', 1], ['w-google-2-1', 2]])
    expect(picked[0].imageUrl).toBe('https://img.example/2.jpg')
    expect(trace.filter((entry) => entry.slide === 2).map((entry) => entry.stopped ?? 'ok')).toEqual(['ok', ...Array(4).fill('download_failed:http_403')])
  })

  it('ENG-2444 review — a slide claims only the photos it tries: one it never reaches stays free for the next slide', async () => {
    const row = (n: number) => ({ imageUrl: `https://img.example/${n}.jpg`, sourceUrl: `https://page.example/${n}` })
    const { picked } = await pickGooglePhotos({
      plan: [{ position: 2, person: true, queries: ['person'], limit: 1 }, { position: 3, person: false, queries: ['place'], limit: 1 }],
      result: { status: 'completed', queries: ['person', 'place'], photos: [], byQuery: [[row(1), row(2)], [row(2)]] },
      idPrefix: 'w-',
      excluded: () => null,
      download: async () => null,
    })
    expect(picked.map((candidate) => [candidate.slide, candidate.imageUrl])).toEqual([[2, 'https://img.example/1.jpg'], [3, 'https://img.example/2.jpg']])
  })

  it('ENG-2444 review — the picks stop at Google\'s deadline: no spare starts after it, and a download still running is picked unread', async () => {
    const row = (n: number) => ({ imageUrl: `https://img.example/${n}.jpg`, sourceUrl: `https://page.example/${n}` })
    const download = vi.fn((candidate: { imageUrl: string }) => (candidate.imageUrl.endsWith('/1.jpg')
      ? new Promise<string | null>(() => {})
      : new Promise<string | null>((resolve) => setTimeout(() => resolve('http_403'), 80))))
    const startedAt = Date.now()
    const { picked, trace } = await pickGooglePhotos({
      plan: [{ position: 2, person: true, queries: ['person'], limit: 2 }],
      result: { status: 'completed', queries: ['person'], photos: [], byQuery: [[1, 2, 3, 4].map(row)] },
      idPrefix: 'w-',
      excluded: () => null,
      download,
      deadlineAt: Date.now() + 40,
    })
    expect(Date.now() - startedAt).toBeLessThan(500)
    expect(download).toHaveBeenCalledTimes(2)
    expect(picked.map((candidate) => candidate.imageUrl)).toEqual(['https://img.example/1.jpg', 'https://img.example/2.jpg'])
    expect(trace.every((entry) => entry.stopped === undefined)).toBe(true)
  })

  it('ENG-2444 review — Google pool order: every slide\'s first photo, each person slide\'s second, then slide by slide', () => {
    const c = (id: string) => ({ id })
    const picked = [['p1', 2], ['p2', 2], ['p3', 2], ['a1', 3], ['a2', 3], ['b1', 4], ['x', undefined]] as const
    const { lead, rest } = googlePoolOrder(picked.map(([id]) => c(id)), picked.map(([id, slide]) => ({ id, slide })), [
      { position: 3, person: false, queries: ['a'], limit: 3 },
      { position: 2, person: true, queries: ['p'], limit: 4 },
      { position: 4, person: false, queries: ['b'], limit: 3 },
    ])
    expect(lead.map((candidate) => candidate.id)).toEqual(['p1', 'a1', 'b1', 'p2'])
    expect(rest.map((candidate) => candidate.id)).toEqual(['p3', 'a2', 'x'])
  })

  it('ENG-2444 review — the cited photos\' own matcher trouble is recorded as the initial round', async () => {
    mocks.match.mockResolvedValueOnce({ ...EMPTY_MATCH, error: '1 photo unread (photo 0: text_density: Invalid input)' })
    const result = await runPhotoDeskSearch({ ...runParams(), coveredSlides: () => new Set([1, 2, 3]) })
    expect(result.matcherErrors).toEqual([{ round: 'initial', error: '1 photo unread (photo 0: text_density: Invalid input)' }])
  })

  it('ENG-2444 review — an operator photo that downloads on its retry leaves no failure on the record', async () => {
    const operator = { id: 'operator-photo-1', imageUrl: 'https://storage.example/op-1.jpg', sourceUrl: '' }
    mocks.operatorDownload.mockReset()
    mocks.operatorDownload.mockRejectedValueOnce(new Error('reset')).mockResolvedValue({ base64: photo.toString('base64'), mime: 'image/jpeg' })
    const result = await runPhotoDeskSearch({ ...runParams(), verifiedCandidates: [operator], coveredSlides: () => new Set([1, 2, 3]) })
    expect(result.measured.has('operator-photo-1')).toBe(true)
    expect(result.downloadFailures?.has('operator-photo-1')).toBe(false)
  })

  it('ENG-2444 — every Google photo\'s fate, read off its own slide', () => {
    const entry = (id: string, slide?: number, stopped?: string) => ({ id, ...(slide ? { slide } : {}), imageUrl: `https://www.img.example/${id}.jpg`, sourceUrl: `https://page.example/${id}`, ...(stopped ? { stopped } : {}) })
    const fates = googlePhotoFates({
      trace: [entry('a', 2, 'download_failed:http_403'), entry('b', 2), entry('c', 2), entry('d', 2), entry('e', 2), entry('f', 2), entry('g', 2), entry('h', 4), entry('i', 2), entry('j')],
      pooled: new Set(['c', 'd', 'e', 'f', 'g', 'h', 'i', 'j']),
      downloadFailures: new Map([['c', 'network']]),
      scored: new Set(['e', 'f', 'g', 'h', 'i', 'j']),
      placed: new Map([['e', 2]]),
      verdicts: [{ slidePosition: 2, candidateId: 'f', pass: false, failed: ['sharpness', 'size'] }, { slidePosition: 2, candidateId: 'g', pass: true, failed: [] }, { slidePosition: 1, candidateId: 'h', pass: false, failed: ['relevance'] }],
      screened: [{ slidePosition: 4, candidateId: 'h', why: ['source_photo_watermarked'] }, { slidePosition: 2, candidateId: 'i', why: ['match_score_below_bar:0.15'] }],
    })
    expect(fates.map((fate) => fate.fate)).toEqual([
      'download_failed:http_403', 'cut_by_pool_cap', 'download_failed:network', 'not_scored', 'placed:2',
      'desk_refused:sharpness+size', 'passed_not_placed', 'gate_refused:source_photo_watermarked', 'below_bar:0.15', 'not_considered',
    ])
    expect(fates[0]).toEqual({ id: 'a', slide: 2, image: 'img.example', page: 'page.example', fate: 'download_failed:http_403' })
  })

  it('ENG-977 fix-up — the operator ruled out outside material: no web or library search, the verified photos still matched and measured', async () => {
    const result = await runPhotoDeskSearch({ ...runParams(), coveredSlides: () => new Set([1]), outsideSearch: false })
    expect(mocks.focused).not.toHaveBeenCalled()
    expect(mocks.commons).not.toHaveBeenCalled()
    expect(mocks.openverse).not.toHaveBeenCalled()
    expect(mocks.queries).not.toHaveBeenCalled()
    expect(result).toMatchObject({ searchedFor: [], visualSearch: { status: 'skipped' }, commons: { status: 'skipped' }, openverse: { status: 'skipped' } })
    expect(result.candidates.map((candidate) => candidate.id)).toEqual(['verified-source-image-1'])
    expect(result.measured.has('verified-source-image-1')).toBe(true)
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
    const cited = Array.from({ length: 13 }, (_, index) => ({ id: `verified-source-image-${index + 1}`, imageUrl: `https://cited.example/${index + 1}.jpg`, sourceUrl: `https://cited.example/${index + 1}` }))
    const withOperator = await runPhotoDeskSearch({ ...runParams(), verifiedCandidates: [...operator, ...cited] })
    // 16 - 13 cited = room for 3 web photos, whatever the 4 operator photos.
    expect(withOperator.candidates.filter((candidate) => candidate.id.startsWith('visual-search-image-'))).toHaveLength(3)
    vi.clearAllMocks()
    const full = Array.from({ length: 16 }, (_, index) => ({ id: `verified-source-image-${index + 1}`, imageUrl: `https://cited.example/${index + 1}.jpg`, sourceUrl: `https://cited.example/${index + 1}` }))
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

  it('ENG-982 — searches both free libraries with each uncovered slide\'s own subjects first, then its places and names', async () => {
    await runPhotoDeskSearch({
      ...runParams(),
      coveredSlides: () => new Set([1]),
      requirements: [2, 3].map((position) => ({ position, kind: 'named_organization_or_place' as const, protectedEntities: ['Al Jadaf'], storyEntities: [], requiresExactEvent: false, reasonCodes: [] })),
    })
    expect(mocks.queries.mock.calls[0][0]).toMatchObject({ articleTitle: 'Blue Line opens', slides: [{ position: 2 }, { position: 3 }] })
    expect(mocks.commons.mock.calls[0][0]).toEqual({ queries: ['Dubai Metro train', 'railway construction site', 'metro station platform', 'Al Jadaf'], limit: 4 })
    expect(mocks.openverse.mock.calls[0][0]).toEqual({ queries: ['Dubai Metro train', 'railway construction site', 'metro station platform'], limit: 4 })
  })

  it('ENG-982 — a library or query failure fails open: the other sources still fill the pool', async () => {
    mocks.queries.mockResolvedValueOnce({ status: 'failed', bySlide: new Map(), error: 'timeout' })
    mocks.openverse.mockRejectedValueOnce(new Error('openverse search 429'))
    const result = await run()
    // No slide queries: the libraries are searched with the places, names and title, as before.
    expect(mocks.commons.mock.calls[0][0].queries).toEqual(['Blue Line opens'])
    expect(result.openverse).toMatchObject({ status: 'failed', error: 'openverse search 429' })
    expect(result.libraryQueries).toMatchObject({ status: 'failed' })
    expect(result.candidates.map((candidate) => candidate.id)).toContain('visual-search-image-commons-1')
    expect(result.candidates.map((candidate) => candidate.id)).toContain('visual-search-image-1')
  })

  it('searches Commons for the places and organisations first, then a person, then the title', () => {
    expect(commonsQueriesFor({
      requirements: [{ protectedEntities: ['Mattar Al Tayer', 'Dubai Metro', 'Al Jadaf'], identityEntities: ['Mattar Al Tayer'] }],
      articleTitle: 'RTA opens the Blue Line: 14 new stations',
    })).toEqual(['Dubai Metro', 'Al Jadaf', 'Mattar Al Tayer'])
    expect(commonsQueriesFor({ requirements: [], articleTitle: 'RTA opens the Blue Line: 14 new stations' })).toEqual(['RTA opens Blue Line'])
  })
})

describe('ENG-921 — search again, asked for in chat', () => {
  it('leads with the operator\'s subject, runs the queries not tried before first, asks for more, and leaves out what was turned down', async () => {
    const result = await runPhotoDeskSearch({
      ...runParams(),
      coveredSlides: () => new Set([1, 3]),
      again: { subject: 'MrBeast portrait', excludePages: ['https://news.example/event'], triedQueries: ['Dubai Metro train'] },
    })
    // The web search runs every angle (the subject is on the slide the context load hands in).
    expect(mocks.focused.mock.calls[0][0]).toMatchObject({ requestedImages: 5, slides: [{ position: 2, headline: 's2' }] })
    const expected = ['MrBeast portrait', 'railway construction site', 'metro station platform', 'Blue Line opens', 'Dubai Metro train']
    expect(mocks.commons.mock.calls[0][0]).toEqual({ queries: expected, limit: 4 })
    expect(mocks.openverse.mock.calls[0][0]).toEqual({ queries: expected, limit: 4 })
    // A page the last search turned down is not a candidate again.
    expect(result.candidates.map((candidate) => candidate.sourceUrl)).not.toContain('https://news.example/event')
    expect(result.candidates.map((candidate) => candidate.sourceUrl)).toContain('https://gov.example/press')
  })

  it('without one, the first search is exactly as before', async () => {
    await runPhotoDeskSearch({ ...runParams(), coveredSlides: () => new Set([1, 3]) })
    expect(mocks.focused.mock.calls[0][0]).toMatchObject({ requestedImages: 1, slides: [{ position: 2, headline: 's2' }] })
    expect(mocks.focused.mock.calls[0][0].slides[0]).not.toHaveProperty('body')
    expect(mocks.commons.mock.calls[0][0]).toEqual({ queries: ['Dubai Metro train', 'railway construction site', 'metro station platform', 'Blue Line opens'], limit: 2 })
  })
})

describe('ENG-1358 — try harder for real photos (Andre, 16 Oct)', () => {
  const firstPages = () => ({
    provider: 'openrouter', model: 'test', status: 'completed', requestedImages: 3,
    candidatePages: [page('https://news.example/event', 'event'), page('https://blog.example/broad', 'broad')],
  })
  const morePages = { provider: 'openrouter', model: 'test', status: 'completed', requestedImages: 5, candidatePages: [page('https://more.example/a', 'event'), page('https://news.example/event', 'event'), page('https://more.example/b', 'broad')] }

  it('slides the first pool leaves bare get ONE wider round: more photos, pages already seen left out, the new photos matched and measured', async () => {
    const coveredAfter = vi.fn(({ candidates }: { candidates: CarouselImageCandidate[] }) => new Set(candidates.some((c) => c.id.includes('more-')) ? [2, 3] : [2]))
    mocks.focused.mockResolvedValueOnce(firstPages()).mockResolvedValueOnce(morePages)
    const got = await runPhotoDeskSearch({ ...runParams(), tryHarder: { coveredAfter, deadlineAt: Date.now() + 600_000 } })
    expect(got.tryHarder).toMatchObject({ status: 'searched', slides: [1, 3] })
    // The second web search is for the bare slides only, asking for more.
    expect(mocks.focused).toHaveBeenCalledTimes(2)
    expect(mocks.focused.mock.calls[1][0].slides.map((s: { position: number }) => s.position)).toEqual([1, 3])
    expect(mocks.focused.mock.calls[1][0].requestedImages).toBe(5)
    // A page the first round already had is not a candidate again; the new ones are matched and measured.
    const added = got.candidates.filter((c) => c.id.includes('more-'))
    expect(added.map((c) => c.sourceUrl)).toEqual(expect.arrayContaining(['https://more.example/a', 'https://more.example/b']))
    expect(added.map((c) => c.sourceUrl)).not.toContain('https://news.example/event')
    expect(got.tryHarder?.added).toBe(added.length)
    expect(mocks.extend).toHaveBeenLastCalledWith(expect.objectContaining({ newCandidates: added }))
    expect(added.every((c) => got.measured.has(c.id))).toBe(true)
    // The libraries are asked again.
    expect(mocks.commons).toHaveBeenCalledTimes(2)
  })

  it('bounded: no second round when every slide has a photo, near the deadline, or on an operator\'s search-again', async () => {
    const all = await runPhotoDeskSearch({ ...runParams(), tryHarder: { coveredAfter: () => new Set([1, 2, 3]) } })
    expect(all.tryHarder).toMatchObject({ status: 'skipped', reason: 'every_slide_has_a_photo' })
    mocks.focused.mockClear()
    const late = await runPhotoDeskSearch({ ...runParams(), tryHarder: { coveredAfter: () => new Set(), deadlineAt: Date.now() + 60_000 } })
    expect(late.tryHarder).toMatchObject({ status: 'skipped', reason: 'no_time_left', slides: [1, 2, 3] })
    expect(mocks.focused).toHaveBeenCalledTimes(1)
    mocks.focused.mockClear()
    const again = await runPhotoDeskSearch({ ...runParams(), again: { excludePages: [], triedQueries: [] }, tryHarder: { coveredAfter: () => new Set() } })
    expect(again.tryHarder).toBeUndefined()
    expect(mocks.focused).toHaveBeenCalledTimes(1)
  })

  it('at most eight new photos; a wider round that finds nothing new says so', async () => {
    const many = { ...morePages, candidatePages: Array.from({ length: 12 }, (_, i) => page(`https://many.example/${i}`, 'event')) }
    mocks.focused.mockResolvedValueOnce(firstPages()).mockResolvedValueOnce(many)
    const capped = await runPhotoDeskSearch({ ...runParams(), tryHarder: { coveredAfter: () => new Set() } })
    expect(capped.tryHarder?.added).toBe(8)
    mocks.focused.mockResolvedValueOnce(firstPages()).mockResolvedValueOnce(firstPages())
    mocks.commons.mockResolvedValue({ status: 'completed', queries: [], photos: [] })
    mocks.openverse.mockResolvedValue({ status: 'completed', queries: [], photos: [] })
    const nothing = await runPhotoDeskSearch({ ...runParams(), tryHarder: { coveredAfter: () => new Set() } })
    expect(nothing.tryHarder).toMatchObject({ status: 'searched', reason: 'nothing_new', added: 0 })
  })
})

describe('ENG-2444 phase 2c — social posts for a bare person slide', () => {
  const brief = (position: number, kind: PictureBrief['kind'], queries: string[]): PictureBrief => ({ position, kind, subject: `subject ${position}`, people: kind === 'person' ? ['Mattar Al Tayer'] : [], because: '', occasion: null, occasionRequired: false, queries })
  const ig = (code: string) => ({ postUrl: `https://www.instagram.com/p/${code}/`, platform: 'instagram' as const, title: `post ${code}` })
  const fb = (page: string, id: string) => ({ postUrl: `https://www.facebook.com/${page}/posts/${id}/`, platform: 'facebook' as const, title: `post ${id}`, ownerHint: page })
  const briefs = new Map([[2, brief(2, 'person', ['Mattar Al Tayer portrait', 'Mattar Al Tayer RTA'])], [3, brief(3, 'object', ['road plans'])]])
  const googleWithPosts = () => mocks.google.mockResolvedValue({
    status: 'completed',
    queries: ['Mattar Al Tayer portrait', 'road plans', 'Mattar Al Tayer RTA'],
    photos: [],
    byQuery: [[], [], []],
    socialByQuery: [[ig('A1'), fb('ShkHamdan', '1')], [ig('ROAD')], [fb('MattarAlTayerOfficial', '2'), ig('A1')]],
  })

  it('own account: the handle or page name is the person\'s whole name, with only an honorific or "official" round it', () => {
    expect(isOwnAccount('@mattaraltayer', ['Mattar Al Tayer'])).toBe(true)
    expect(isOwnAccount('MattarAlTayerOfficial', ['Mattar Al Tayer'])).toBe(true)
    expect(isOwnAccount('H.H. Mattar Al Tayer', ['Mattar Al Tayer'])).toBe(true)
    expect(isOwnAccount('mattaraltayer_fans', ['Mattar Al Tayer'])).toBe(false)
    expect(isOwnAccount('rashidmattaraltayer', ['Mattar Al Tayer'])).toBe(false)
    expect(isOwnAccount('ShkHamdan', ['Mattar Al Tayer'])).toBe(false)
    expect(isOwnAccount(undefined, ['Mattar Al Tayer'])).toBe(false)
  })

  it('picks at most two posts, the person\'s own Facebook page first, each post once, never one already a candidate', () => {
    const picks = pickSocialPosts({
      slides: [{ position: 2, queries: ['Mattar Al Tayer portrait', 'Mattar Al Tayer RTA'], people: ['Mattar Al Tayer'] }],
      queries: ['Mattar Al Tayer portrait', 'road plans', 'Mattar Al Tayer RTA'],
      socialByQuery: [[ig('A1'), fb('ShkHamdan', '1')], [ig('ROAD')], [fb('MattarAlTayerOfficial', '2'), ig('A1')]],
    })
    expect(picks.map((pick) => pick.hit.postUrl)).toEqual(['https://www.facebook.com/MattarAlTayerOfficial/posts/2/', 'https://www.instagram.com/p/A1/'])
    const excluded = pickSocialPosts({
      slides: [{ position: 2, queries: ['Mattar Al Tayer portrait'], people: ['Mattar Al Tayer'] }],
      queries: ['Mattar Al Tayer portrait'],
      socialByQuery: [[ig('A1'), fb('ShkHamdan', '1')]],
      excluded: (url) => url.includes('A1'),
    })
    expect(excluded.map((pick) => pick.hit.postUrl)).toEqual(['https://www.facebook.com/ShkHamdan/posts/1/'])
  })

  it('a read post becomes a candidate credited to its account; a video post or no image stops it', () => {
    const own = socialPostCandidate({ id: 'x-social-2-1', hit: ig('A1'), media: { imageUrl: 'https://scontent.cdninstagram.com/a.jpg', caption: 'At the RTA today', authorHandle: '@mattaraltayer', kind: 'image' }, people: ['Mattar Al Tayer'] })
    expect(own).toEqual({
      ownAccount: true,
      candidate: {
        id: 'x-social-2-1',
        imageUrl: 'https://scontent.cdninstagram.com/a.jpg',
        sourceUrl: 'https://www.instagram.com/p/A1/',
        sourceName: 'At the RTA today',
        outlet: '@mattaraltayer on Instagram',
        pageText: 'At the RTA today',
      },
    })
    // Review of PR #2876: whose account it is is never identity evidence. An own account's post of its guests never
    // names the person in its source words; only its own caption is there.
    const guests = socialPostCandidate({ id: 'g', hit: ig('G1'), media: { imageUrl: 'https://scontent.cdninstagram.com/g.jpg', caption: 'Welcoming our guests', authorHandle: '@mattaraltayer', kind: 'image' }, people: ['Mattar Al Tayer'] })
    expect(guests).toMatchObject({ ownAccount: true, candidate: { pageText: 'Welcoming our guests', sourceName: 'Welcoming our guests' } })
    const words = 'candidate' in guests ? [guests.candidate.pageText, guests.candidate.sourceName].join(' ') : ''
    expect(words).not.toMatch(/Mattar|Tayer/i)
    const outlet = socialPostCandidate({ id: 'x', hit: fb('gulfnews', '3'), media: { imageUrl: 'https://scontent.fbcdn.net/b.jpg', caption: 'Mattar Al Tayer said', authorHandle: 'Gulf News', kind: 'carousel' }, people: ['Mattar Al Tayer'] })
    expect(outlet).toMatchObject({ ownAccount: false, candidate: { outlet: 'Gulf News on Facebook', pageText: 'Mattar Al Tayer said' } })
    expect(socialPostCandidate({ id: 'x', hit: ig('R'), media: { imageUrl: 'https://scontent.cdninstagram.com/r.jpg', kind: 'video' }, people: [] })).toEqual({ stopped: 'video_post', ownAccount: false })
    expect(socialPostCandidate({ id: 'x', hit: ig('R'), media: { imageUrl: '', kind: 'image' }, people: [] })).toEqual({ stopped: 'no_image', ownAccount: false })
  })

  it('reads at most two posts for the bare person slide only, the own account pooled first, matched and measured, each fate traced', async () => {
    googleWithPosts()
    const read = vi.fn(async (postUrl: string, _deadlineAt: number) => (postUrl.includes('facebook')
      ? { imageUrl: 'https://scontent.fbcdn.net/own.jpg', caption: 'Mattar Al Tayer at the RTA', authorHandle: 'Mattar Al Tayer', kind: 'image' as const }
      : { imageUrl: 'https://scontent.cdninstagram.com/reel.mp4', kind: 'video' as const }))
    const coveredAfter = vi.fn(() => new Set([1, 3]))
    const got = await runPhotoDeskSearch({ ...runParams(), briefs, socialPosts: { read }, stock: { coveredAfter, deadlineAt: Date.now() + 600_000 } })
    expect(read).toHaveBeenCalledTimes(2)
    expect(read.mock.calls.map((call) => call[0])).toEqual(['https://www.facebook.com/MattarAlTayerOfficial/posts/2/', 'https://www.instagram.com/p/A1/'])
    // Each read gets its own 40 s.
    expect(read.mock.calls[0][1]).toBeLessThanOrEqual(Date.now() + 40_000)
    const added = got.candidates.filter((candidate) => candidate.id.includes('social-'))
    expect(added.map((candidate) => candidate.id)).toEqual(['visual-search-image-social-2-1'])
    expect(added[0]).toMatchObject({ sourceUrl: 'https://www.facebook.com/MattarAlTayerOfficial/posts/2/', outlet: 'Mattar Al Tayer on Facebook' })
    expect(mocks.extend).toHaveBeenCalledWith(expect.objectContaining({ newCandidates: added }))
    expect(got.measured.has('visual-search-image-social-2-1')).toBe(true)
    expect(got.social).toMatchObject({
      status: 'searched',
      slides: [2],
      added: 1,
      posts: [
        { id: 'visual-search-image-social-2-1', slide: 2, own_account: true },
        { id: 'visual-search-image-social-2-2', slide: 2, own_account: false, stopped: 'video_post' },
      ],
    })
    expect(got.socialTrace?.map((entry) => entry.stopped ?? 'pooled')).toEqual(['pooled', 'video_post'])
  })

  it('bounded: not when the person slide has a photo, near the deadline, without posts or without a reader', async () => {
    googleWithPosts()
    const read = vi.fn(async () => null)
    const covered = await runPhotoDeskSearch({ ...runParams(), briefs, socialPosts: { read }, stock: { coveredAfter: () => new Set([1, 2, 3]) } })
    expect(covered.social).toBeUndefined()
    const late = await runPhotoDeskSearch({ ...runParams(), briefs, socialPosts: { read }, stock: { coveredAfter: () => new Set(), deadlineAt: Date.now() + 179_000 } })
    // Google itself needs 180 s left: no search, so no posts.
    expect(late.social).toBeUndefined()
    expect(read).not.toHaveBeenCalled()
    const noReader = await runPhotoDeskSearch({ ...runParams(), briefs, stock: { coveredAfter: () => new Set() } })
    expect(noReader.social).toBeUndefined()
    mocks.google.mockResolvedValue({ status: 'completed', queries: ['road plans'], photos: [], byQuery: [[]], socialByQuery: [[ig('ROAD')]] })
    const elsewhere = await runPhotoDeskSearch({ ...runParams(), briefs, socialPosts: { read }, stock: { coveredAfter: () => new Set() } })
    // The only post was found by another slide's search.
    expect(elsewhere.social).toMatchObject({ status: 'skipped', reason: 'no_social_posts', slides: [2] })
    expect(read).not.toHaveBeenCalled()
    googleWithPosts()
    const failed = await runPhotoDeskSearch({ ...runParams(), briefs, socialPosts: { read }, stock: { coveredAfter: () => new Set() } })
    expect(failed.social).toMatchObject({ status: 'searched', reason: 'nothing_usable', added: 0 })
    expect(failed.social?.posts.map((post) => post.stopped)).toEqual(['read_failed', 'read_failed'])
  })

  it('review — needs its own 80 s and the painter\'s 180 s left; a full pool still reads its 2 posts (outside the cap)', async () => {
    googleWithPosts()
    const read = vi.fn(async () => null)
    // Enough for Google (180 s), not for the social round (260 s).
    const tight = await runPhotoDeskSearch({ ...runParams(), briefs, socialPosts: { read }, stock: { coveredAfter: () => new Set(), deadlineAt: Date.now() + 250_000 } })
    expect(mocks.google).toHaveBeenCalled()
    expect(tight.social).toMatchObject({ status: 'skipped', reason: 'no_time_left', slides: [2] })
    // A full pool (staging fa6dc9df): the bare person slide still gets its posts read, at most two.
    const verifiedCandidates = Array.from({ length: 15 }, (_, index) => ({ id: `verified-source-image-${index + 1}`, imageUrl: `https://cited.example/${index}.jpg`, sourceUrl: `https://cited.example/${index}` }))
    const full = await runPhotoDeskSearch({ ...runParams(), verifiedCandidates, briefs, socialPosts: { read }, coveredSlides: () => new Set([1]), stock: { coveredAfter: () => new Set() } })
    expect(full.social?.reason).not.toBe('no_room')
    expect(read).toHaveBeenCalled()
    expect(read.mock.calls.length).toBeLessThanOrEqual(2)
    // And a post that reads is pooled past the cap.
    googleWithPosts()
    const reads = vi.fn(async (postUrl: string) => ({ imageUrl: `https://scontent.cdninstagram.com/${postUrl.length}.jpg`, kind: 'image' as const }))
    const pooled = await runPhotoDeskSearch({ ...runParams(), verifiedCandidates, briefs, socialPosts: { read: reads }, coveredSlides: () => new Set([1]), stock: { coveredAfter: () => new Set() } })
    expect(pooled.social).toMatchObject({ status: 'searched' })
    expect(pooled.social?.added).toBeGreaterThanOrEqual(1)
    expect(pooled.candidates.length).toBeGreaterThan(PHOTO_DESK_MAX_CANDIDATES)
  })

  it('review — a round that runs out of time adds nothing, and its record is not changed by what finishes later', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      googleWithPosts()
      const read = vi.fn(async (postUrl: string) => ({ imageUrl: `https://scontent.cdninstagram.com/${postUrl.length}.jpg`, kind: 'image' as const }))
      let release: (() => void) | undefined
      // The first round's matcher answers; the social round's never does until after the time-out.
      mocks.extend.mockImplementationOnce(async () => EMPTY_MATCH).mockImplementationOnce(() => new Promise((resolve) => { release = () => resolve(EMPTY_MATCH) }))
      const running = runPhotoDeskSearch({ ...runParams(), briefs, socialPosts: { read }, stock: { coveredAfter: () => new Set([1, 3]) } })
      await vi.waitFor(() => expect(release).toBeDefined())
      await vi.advanceTimersByTimeAsync(80_000)
      const got = await running
      expect(got.social).toMatchObject({ status: 'timed_out', added: 0 })
      const recorded = got.social!.posts.length
      expect(got.candidates.some((candidate) => candidate.id.includes('social-'))).toBe(false)
      release!()
      await vi.advanceTimersByTimeAsync(10)
      expect(got.social!.posts).toHaveLength(recorded)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('ENG-2445 phase 3 — the fix round', () => {
  const brief = (position: number, kind: PictureBrief['kind'], queries: string[]): PictureBrief => ({ position, kind, subject: `subject ${position}`, people: kind === 'person' ? ['Mattar Al Tayer'] : [], because: '', occasion: null, occasionRequired: false, queries })
  const briefs = new Map([[2, brief(2, 'person', ['Mattar Al Tayer portrait'])]])
  const row = (name: string) => ({ imageUrl: `https://img.example/${name}.jpg`, sourceUrl: `https://news.example/${name}`, outlet: 'News Example', pageText: 'Mattar Al Tayer' })
  let small: Buffer
  let mended: Buffer
  beforeEach(async () => {
    small = await sharp({ create: { width: 500, height: 500, channels: 3, background: '#335577' } }).jpeg().toBuffer()
    mended = await sharp({ create: { width: 2048, height: 2048, channels: 3, background: '#335577' } }).jpeg().toBuffer()
    mocks.google.mockResolvedValue({ status: 'completed', queries: ['Mattar Al Tayer portrait'], photos: [], byQuery: [[row('big'), row('small')]] })
    mocks.fetchPhoto.mockImplementation(async (url: string) => (url.includes('small') ? { failure: 'too_small', retryable: false, small } : photo))
  })
  const fixed = { status: 'fixed' as const, ms: 9, check: { same_photo: true, faces: 'unchanged' as const, scene_changed: false } }
  const fixParams = (overrides: Partial<NonNullable<Parameters<typeof runPhotoDeskSearch>[0]['fix']>> = {}) => ({
    coveredAfter: () => new Set([1, 3]),
    fixable: vi.fn((_pool: unknown, bare: number[]) => bare.map((slide) => ({ slide, candidateId: 'visual-search-image-google-2-2', recipe: 'upscale' as const, score: 0.9 }))),
    store: vi.fn(async (_bytes: Buffer, id: string) => `https://storage.example/${id}.jpg`),
    mend: vi.fn(async () => ({ ...fixed, bytes: mended, width: 2048, height: 2048 })),
    deadlineAt: Date.now() + 600_000,
    ...overrides,
  })

  it('reads the bare slide\'s too-small Google photo, mends the pick, stores it and pools the mended copy for the matcher', async () => {
    const fix = fixParams()
    const got = await runPhotoDeskSearch({ ...runParams(), briefs, fix })
    // The small photo never reached the first pool; the fix round had it read and measured, for picking only.
    const smallRead = mocks.extend.mock.calls.find((call) => call[0].newCandidates.some((candidate: CarouselImageCandidate) => candidate.id === 'visual-search-image-google-2-2'))
    expect(smallRead).toBeDefined()
    const picked = vi.mocked(fix.fixable).mock.calls[0][0] as { candidates: CarouselImageCandidate[]; measured: Map<string, { measurement: { width: number } }> }
    expect(picked.candidates.map((candidate) => candidate.id)).toContain('visual-search-image-google-2-2')
    expect(picked.measured.get('visual-search-image-google-2-2')?.measurement).toMatchObject({ width: 500, height: 500 })
    expect(vi.mocked(fix.fixable).mock.calls[0][1]).toEqual([2])
    // Review — never pooled: off the desk nothing would check its size.
    expect(got.candidates.some((candidate) => candidate.id === 'visual-search-image-google-2-2')).toBe(false)
    expect(got.measured.has('visual-search-image-google-2-2')).toBe(false)
    expect(fix.mend).toHaveBeenCalledWith(small, 'upscale', expect.any(Number), undefined)
    expect(fix.store).toHaveBeenCalledWith(mended, 'visual-search-image-google-2-2-fixed')
    const copy = got.candidates.find((candidate) => candidate.id === 'visual-search-image-google-2-2-fixed')
    expect(copy).toMatchObject({
      imageUrl: 'https://storage.example/visual-search-image-google-2-2-fixed.jpg',
      sourceUrl: 'https://news.example/small',
      outlet: 'News Example',
      photoFix: { recipe: 'upscale', from: 'visual-search-image-google-2-2', originalImageUrl: 'https://img.example/small.jpg' },
    })
    expect(mocks.extend).toHaveBeenLastCalledWith(expect.objectContaining({ newCandidates: [copy] }))
    expect((mocks.extend.mock.calls.at(-1)![0].previousCandidates as CarouselImageCandidate[]).some((candidate) => candidate.id === 'visual-search-image-google-2-2')).toBe(false)
    expect(got.measured.get('visual-search-image-google-2-2-fixed')?.measurement).toMatchObject({ width: 2048, height: 2048 })
    expect(got.fix).toMatchObject({
      status: 'searched',
      slides: [2],
      small: ['visual-search-image-google-2-2'],
      added: 1,
      fixes: [{ from: 'visual-search-image-google-2-2', slide: 2, recipe: 'upscale', outcome: 'mended', id: 'visual-search-image-google-2-2-fixed', faces: 'unchanged' }],
    })
  })

  it('a changed face or a failed store adds nothing; nothing fixable is recorded as such', async () => {
    const refused = fixParams({ mend: vi.fn(async () => ({ status: 'refused' as const, reason: 'edit_changed_photo' as const, ms: 5, check: { same_photo: true, faces: 'changed' as const, scene_changed: false } })) })
    const changed = await runPhotoDeskSearch({ ...runParams(), briefs, fix: refused })
    expect(refused.store).not.toHaveBeenCalled()
    expect(changed.candidates.some((candidate) => candidate.photoFix)).toBe(false)
    expect(changed.fix).toMatchObject({ status: 'searched', added: 0, fixes: [{ outcome: 'refused:edit_changed_photo', faces: 'changed' }] })

    const unstored = await runPhotoDeskSearch({ ...runParams(), briefs, fix: fixParams({ store: vi.fn(async () => null) }) })
    expect(unstored.fix).toMatchObject({ added: 0, fixes: [{ outcome: 'store_failed' }] })

    const none = await runPhotoDeskSearch({ ...runParams(), briefs, fix: fixParams({ fixable: vi.fn(() => []) }) })
    expect(none.fix).toMatchObject({ status: 'searched', reason: 'nothing_fixable', added: 0 })
  })

  it('bounded: not when every slide has a photo, not near the deadline, not on an operator\'s search-again, not without the caller', async () => {
    const covered = fixParams({ coveredAfter: () => new Set([1, 2, 3]) })
    expect((await runPhotoDeskSearch({ ...runParams(), briefs, fix: covered })).fix).toBeUndefined()
    expect(covered.mend).not.toHaveBeenCalled()
    // Enough for Google (180 s), not for the fix round (140 s + the painter's 180 s).
    const late = fixParams({ deadlineAt: Date.now() + 300_000 })
    expect((await runPhotoDeskSearch({ ...runParams(), briefs, fix: late })).fix).toMatchObject({ status: 'skipped', reason: 'no_time_left', slides: [2] })
    expect(late.mend).not.toHaveBeenCalled()
    const again = fixParams()
    expect((await runPhotoDeskSearch({ ...runParams(), briefs, fix: again, again: { excludePages: [], triedQueries: [] } })).fix).toBeUndefined()
    expect((await runPhotoDeskSearch({ ...runParams(), briefs })).fix).toBeUndefined()
  })
})

describe('ENG-2446 — a Google-only round (a likeness\'s reference photo)', () => {
  it('reads no web pages and no free libraries: only the briefs\' Google Images searches', async () => {
    const brief: PictureBrief = { position: 2, kind: 'person', subject: 'Rupa Biswas Sen', people: ['Rupa Biswas Sen'], because: '', occasion: null, occasionRequired: false, queries: ['Rupa Biswas Sen'] }
    mocks.google.mockResolvedValue({ status: 'completed', queries: ['Rupa Biswas Sen'], photos: [], byQuery: [[{ imageUrl: 'https://img.example/sen.jpg', sourceUrl: 'https://news.example/sen', outlet: 'News Example', pageText: 'Rupa Biswas Sen' }]] })
    const got = await runPhotoDeskSearch({ ...runParams(), briefs: new Map([[2, brief]]), googleOnly: true, coveredSlides: () => new Set() })
    expect(mocks.focused).not.toHaveBeenCalled()
    expect(mocks.commons).not.toHaveBeenCalled()
    expect(mocks.openverse).not.toHaveBeenCalled()
    expect(mocks.queries).not.toHaveBeenCalled()
    expect(got.candidates.map((candidate) => candidate.sourceUrl)).toContain('https://news.example/sen')
    expect(got).toMatchObject({ visualSearch: { status: 'skipped' }, commons: { status: 'skipped' }, openverse: { status: 'skipped' } })
  })
})
