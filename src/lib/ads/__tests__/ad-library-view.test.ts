import { describe, expect, it } from 'vitest'
import { scoreAdLibrary } from '../ad-library-score'
import { adLibraryHref, parseAdLibraryParams, viewAdLibrary, type AdLibraryRow } from '../ad-library-view'

const base: Omit<AdLibraryRow, 'id'> = {
  source: 'tiktok_competitor_profile',
  category: 'coffee',
  advertiser: 'dunkin',
  searchedFor: null,
  mediaType: 'VIDEO',
  text: null,
  cta: null,
  startedAt: null,
  daysRunning: null,
  versions: null,
  lengthSeconds: 20,
  plays: null,
  shares: null,
  saves: null,
  engagementRate: null,
  link: null,
  storagePaths: [],
  unreadableReason: null,
  likes: null,
  comments: null,
  pulledAt: '2026-11-04T00:00:00Z',
}

const rows: AdLibraryRow[] = Array.from({ length: 30 }, (_, i) => ({
  ...base,
  id: `ad-${i}`,
  plays: i === 29 ? null : (i + 1) * 1000,
  category: i % 2 ? 'coffee' : 'skincare',
  text: i === 3 ? 'Our autumn LATTE drop' : null,
}))
const scores = scoreAdLibrary(rows)

describe('parseAdLibraryParams', () => {
  it('defaults to paid ads first, page 1, and drops unknown values', () => {
    expect(parseAdLibraryParams({ sort: 'nope', page: '-2', type: 'meme' })).toMatchObject({
      sort: 'type',
      page: 1,
      type: null,
    })
    expect(parseAdLibraryParams({ sort: 'plays', page: '3', q: ' latte ' })).toMatchObject({ sort: 'plays', page: 3, q: 'latte' })
  })
})

describe('viewAdLibrary', () => {
  it('pages 30 rows into 24 + 6 and sorts missing values last', () => {
    const p1 = viewAdLibrary(rows, scores, parseAdLibraryParams({ sort: 'plays' }))
    expect(p1).toMatchObject({ total: 30, page: 1, pageCount: 2 })
    expect(p1.rows).toHaveLength(24)
    expect(p1.rows[0].id).toBe('ad-28')
    const p2 = viewAdLibrary(rows, scores, parseAdLibraryParams({ sort: 'plays', page: '9' }))
    expect(p2.page).toBe(2)
    expect(p2.rows.at(-1)!.id).toBe('ad-29')
  })

  it('filters by category and searches text case-insensitively', () => {
    expect(viewAdLibrary(rows, scores, parseAdLibraryParams({ category: 'coffee' })).total).toBe(15)
    expect(viewAdLibrary(rows, scores, parseAdLibraryParams({ q: 'latte' })).rows.map((r) => r.id)).toEqual(['ad-3'])
  })
})

describe('adLibraryHref', () => {
  it('keeps filters, omits defaults', () => {
    const p = parseAdLibraryParams({ category: 'coffee', sort: 'type' })
    expect(adLibraryHref(p)).toBe('/mission-control/ads?category=coffee')
    expect(adLibraryHref(p, { page: 2 })).toBe('/mission-control/ads?category=coffee&page=2')
    expect(adLibraryHref(p, { type: 'paid_ad', sort: 'score' })).toBe('/mission-control/ads?type=paid_ad&category=coffee&sort=score')
  })
})

describe('types and "Not an ad" (ENG-1892)', () => {
  const mixed: AdLibraryRow[] = [
    { ...base, id: 'trend-viral', source: 'tiktok_trending_post', searchedFor: '#x', plays: 9_000_000, labels: { isAd: false } },
    { ...base, id: 'trend-ok', source: 'tiktok_trending_post', searchedFor: '#x', plays: 50_000, labels: { isAd: true } },
    { ...base, id: 'brand', source: 'tiktok_competitor_profile', plays: 10_000, labels: { isAd: true } },
    { ...base, id: 'brand-meme', source: 'tiktok_competitor_profile', plays: 900_000, labels: { isAd: false } },
    { ...base, id: 'paid', source: 'meta_ad_library', daysRunning: 40, labels: { isAd: true } },
    { ...base, id: 'unlabelled', source: 'tiktok_creative_center', labels: null },
  ]
  const s = scoreAdLibrary(mixed)
  const ids = (raw: Record<string, string>) => viewAdLibrary(mixed, s, parseAdLibraryParams(raw)).rows.map((r) => r.id)

  it('shows paid ads first by default, then brand posts, then trend posts, with not-an-ad rows last', () => {
    const order = ids({})
    expect(order.slice(0, 2).sort()).toEqual(['paid', 'unlabelled'])
    expect(order.slice(2)).toEqual(['brand', 'trend-ok', 'brand-meme', 'trend-viral'])
  })

  it('sinks not-an-ad rows to the bottom of the score sort, even when they score higher', () => {
    expect(s.get('trend-viral')!.score!).toBeGreaterThan(s.get('trend-ok')!.score!)
    expect(ids({ sort: 'score' }).slice(-2).sort()).toEqual(['brand-meme', 'trend-viral'])
  })

  it('keeps plain metric sorts as they are', () => {
    expect(ids({ sort: 'plays' })[0]).toBe('trend-viral')
  })

  it('filters by type', () => {
    expect(ids({ type: 'paid_ad' }).sort()).toEqual(['paid', 'unlabelled'])
    expect(ids({ type: 'brand_post' })).toEqual(['brand', 'brand-meme'])
  })
})

describe('ENG-2008: angle, tone and performance filters', () => {
  const labelled = (angle: string, tone: string) => ({
    angle: { value: angle, confidence: 0.9, why: 'x' },
    tone: { value: tone, confidence: 0.8, why: 'y' },
  })
  const lib: AdLibraryRow[] = [
    { ...base, id: 'howto-hi', labels: labelled('how-to', 'informative'), engagementRate: 0.08, daysRunning: 12 },
    { ...base, id: 'howto-lo', labels: labelled('how-to', 'calm'), engagementRate: 0.03, daysRunning: 40 },
    { ...base, id: 'skit', labels: labelled('funny', 'funny'), engagementRate: 0.12, daysRunning: 3 },
    { ...base, id: 'meta', source: 'meta_ad_library', labels: labelled('promo', 'hype'), engagementRate: null, daysRunning: 60, versions: 4 },
    { ...base, id: 'unlabelled', labels: null, engagementRate: 0.2, daysRunning: 90 },
  ]
  const s = scoreAdLibrary(lib)
  const ids = (raw: Record<string, string>) => viewAdLibrary(lib, s, parseAdLibraryParams(raw)).rows.map((r) => r.id)

  it('reads angle, tone and the minimums, dropping unknown values', () => {
    expect(parseAdLibraryParams({ angle: 'how-to', tone: 'calm', minEng: '5%', minDays: '30' })).toMatchObject({
      angle: 'how-to',
      tone: 'calm',
      minEngagement: 5,
      minDays: 30,
    })
    expect(parseAdLibraryParams({ angle: 'haul', tone: 'edgy', minEng: 'abc', minDays: '0' })).toMatchObject({
      angle: null,
      tone: null,
      minEngagement: null,
      minDays: null,
    })
  })

  it('filters by angle and tone; rows with no labels yet never match', () => {
    expect(ids({ angle: 'how-to' }).sort()).toEqual(['howto-hi', 'howto-lo'])
    expect(ids({ angle: 'how-to', tone: 'calm' })).toEqual(['howto-lo'])
    expect(ids({ tone: 'hype' })).toEqual(['meta'])
  })

  it('"how-to ads above 5% engagement", best engagement first', () => {
    expect(ids({ angle: 'how-to', minEng: '5' })).toEqual(['howto-hi'])
    expect(ids({ minEng: '5' })).toEqual(['unlabelled', 'skit', 'howto-hi'])
    // Paid ads have no engagement rate, so a minimum leaves them out.
    expect(ids({ minEng: '1' })).not.toContain('meta')
  })

  it('"running 30+ days", longest first, unless a sort is chosen', () => {
    expect(ids({ minDays: '30' })).toEqual(['unlabelled', 'meta', 'howto-lo'])
    expect(parseAdLibraryParams({ minDays: '30' }).sort).toBe('days')
    expect(parseAdLibraryParams({ minEng: '5', minDays: '30' }).sort).toBe('engagement')
    expect(parseAdLibraryParams({ minDays: '30', sort: 'plays' }).sort).toBe('plays')
    expect(parseAdLibraryParams({}).sort).toBe('type')
  })

  it('keeps the new filters in links, and leaves out a sort the minimum already implies', () => {
    const params = parseAdLibraryParams({ angle: 'how-to', tone: 'calm', minEng: '5', category: 'coffee' })
    expect(adLibraryHref(params, { page: 2 })).toBe('/mission-control/ads?category=coffee&angle=how-to&tone=calm&minEng=5&page=2')
    expect(adLibraryHref(parseAdLibraryParams({ minDays: '30', sort: 'plays' }))).toBe('/mission-control/ads?minDays=30&sort=plays')
  })
})
