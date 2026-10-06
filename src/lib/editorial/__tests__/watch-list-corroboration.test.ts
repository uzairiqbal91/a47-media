/**
 * ENG-643 (U5, step 2) — the web proves it.
 *
 * The story is REAL: Fintech Futures' one unreported watch-list story at 14:13 UTC on 2026-09-14,
 * "Some of the world's top hedge funds are opening offices in Greece" from @bloombergbusiness, with
 * Bloomberg (Markets) among the feeds the workspace reads.
 */
import { describe, expect, it, vi } from 'vitest'

import type { TavilySearchOutcome, WebSource } from '@/lib/ai/research-topic'

import type { UnreportedStory } from '../social-origin'
import {
  CORROBORATION_CAP,
  CORROBORATION_POOL,
  corroborateWatchList,
  corroborationQuery,
  sameStoryResult,
  type CorroborationSearch,
} from '../watch-list-corroboration'

const NOW = new Date('2026-09-14T14:20:00.000Z')

const story = (title: string, over: Partial<UnreportedStory> = {}): UnreportedStory => ({
  title,
  accounts: ['@bloombergbusiness'],
  firstBy: '@bloombergbusiness',
  topEngagement: 12_400,
  postUrl: `https://instagram.com/p/${title.slice(0, 6).replace(/\W/g, '')}`,
  firstPostedAt: '2026-09-14T09:00:00.000Z',
  ...over,
})

const GREECE = story("Some of the world's top hedge funds are opening offices in Greece — new tax breaks are drawing them in 🇬🇷")

const FEEDS = [
  { name: 'Bloomberg (Markets)', feed_url: 'https://www.bloomberg.com/feeds/markets/news.rss', homepage_url: 'https://www.bloomberg.com', tier: 'tier1' as const, enabled: true },
  { name: 'Finextra', feed_url: 'https://www.finextra.com/rss/headlines.aspx', homepage_url: 'https://www.finextra.com', tier: 'tier1' as const, enabled: true },
  { name: 'Khaleej Times — UAE', feed_url: 'https://www.khaleejtimes.com/api/v1/collections/uae/rss', homepage_url: 'https://www.khaleejtimes.com', tier: 'tier1' as const, enabled: false },
]

const source = (over: Partial<WebSource>): WebSource => ({
  title: 'Hedge Funds Open Greece Offices as Tax Breaks Draw Top Firms',
  url: 'https://www.bloomberg.com/news/articles/2026-09-14/hedge-funds-open-greece-offices',
  summary: "Some of the world's top hedge funds are opening offices in Greece, drawn by new tax breaks for high earners.",
  source_name: 'bloomberg.com',
  published_at: undefined,
  key_facts: [],
  ...over,
} as WebSource)

const found = (...sources: WebSource[]): TavilySearchOutcome => ({ sources, status: 'ok' })
const searching = (outcome: TavilySearchOutcome) => vi.fn<CorroborationSearch>(async () => outcome)

describe('corroborateWatchList', () => {
  it('⚠ a story one of the client\'s own publications reported becomes a candidate at the front, with the head start', async () => {
    const search = searching(found(source({ published_date: '2026-09-14T12:30:00.000Z' })))
    const result = await corroborateWatchList({ stories: [GREECE], feeds: FEEDS, now: NOW, nextCandidateNumber: 81, search })

    expect(result.searched).toBe(1)
    expect(result.failed).toBe(0)
    expect(result.confirmed.has(GREECE)).toBe(true)
    expect(result.candidates).toHaveLength(1)
    expect(result.candidates[0]).toMatchObject({
      id: 'c81',
      publisher: 'Bloomberg (Markets)',
      tier: 'tier1',
      url: 'https://www.bloomberg.com/news/articles/2026-09-14/hedge-funds-open-greece-offices',
      feedArticleId: null,
      origin: 'corroborated',
      agreement: { accounts: ['@bloombergbusiness'], firstBy: '@bloombergbusiness' },
      // Posted 09:00, published 12:30: three whole hours before Bloomberg.
      headStart: { firstBy: '@bloombergbusiness', hours: 3, publisher: 'Bloomberg (Markets)' },
    })
    expect(result.summary).toMatchObject({ platform: 'web', status: 'ok', topics_found: 1 })
    expect(result.summary?.note).toBe('searched 1 watch-list story; 1 confirmed by a publication you read')
    // The query is the caption, minus the flag and the dash — no handle, which pulls social pages (6 Oct).
    expect(search.mock.calls[0][0]).toMatch(/^Some of the world's top hedge funds are opening offices in Greece/)
    expect(search.mock.calls[0][1]).toBe('news')
    expect(search.mock.calls[0][2]).toMatchObject({ startDate: '2026-09-12', maxResults: 5 })
  })

  it('an undated article earns the candidate but no head start — the credit is dropped, not guessed', async () => {
    const result = await corroborateWatchList({ stories: [GREECE], feeds: FEEDS, now: NOW, nextCandidateNumber: 5, search: searching(found(source({}))) })
    expect(result.candidates[0]).not.toHaveProperty('headStart')
    expect(result.candidates[0].publishedAt).toBeNull()
  })

  it('⚠ a catalogue publisher the client does not read (Reuters) makes a candidate, counted apart on the receipt', async () => {
    // Andre, 2026-09-15: an outlet in the verified catalogue may become the source even when the
    // client never ticked it. The tier is the one the client would have got by ticking it.
    const reuters = source({ url: 'https://www.reuters.com/markets/hedge-funds-greece-2026-09-14/', source_name: 'reuters.com' })
    const result = await corroborateWatchList({ stories: [GREECE], feeds: FEEDS, now: NOW, nextCandidateNumber: 5, search: searching(found(reuters)) })
    expect(result.candidates).toHaveLength(1)
    expect(result.candidates[0]).toMatchObject({ publisher: 'Reuters', tier: 'tier1', url: reuters.url, origin: 'corroborated' })
    expect(result.confirmed.has(GREECE)).toBe(true)
    expect(result.confirmedByKnownPublisher).toBe(1)
    expect(result.reportedBy.size).toBe(0)
    expect(result.summary?.note).toBe('searched 1 watch-list story; 0 confirmed by a publication you read; 1 by a known publisher you don’t read')
  })

  it('⚠ an outlet nobody has verified annotates the story and does NOT make a candidate', async () => {
    const blog = source({ url: 'https://www.hedgefundwire.example/greece-offices', source_name: 'hedgefundwire.example' })
    const result = await corroborateWatchList({ stories: [GREECE], feeds: FEEDS, now: NOW, nextCandidateNumber: 5, search: searching(found(blog)) })
    expect(result.candidates).toEqual([])
    expect(result.confirmed.size).toBe(0)
    expect(result.reportedBy.get(GREECE)).toMatchObject({ url: blog.url, publisher: 'hedgefundwire.example' })
    expect(result.summary?.note).toBe('searched 1 watch-list story; 0 confirmed by a publication you read; 1 reported elsewhere')
  })

  it('⚠ a paper whose articles we cannot open (FT) says the story was reported, and never makes a pick (ENG-999)', async () => {
    const ft = source({ url: 'https://www.ft.com/content/97200b07-755c-40ce-a50b-b51666bd4b7e', source_name: 'ft.com' })
    const result = await corroborateWatchList({ stories: [GREECE], feeds: FEEDS, now: NOW, nextCandidateNumber: 5, search: searching(found(ft)) })
    expect(result.candidates).toEqual([])
    expect(result.confirmed.size).toBe(0)
    expect(result.confirmedByKnownPublisher).toBe(0)
    expect(result.reportedBy.get(GREECE)).toMatchObject({ publisher: 'Financial Times', url: ft.url })
  })

  it('a readable report lower in the results beats a paywalled one at the top', async () => {
    const ft = source({ url: 'https://www.ft.com/content/97200b07-755c-40ce-a50b-b51666bd4b7e', source_name: 'ft.com' })
    const result = await corroborateWatchList({ stories: [GREECE], feeds: FEEDS, now: NOW, nextCandidateNumber: 5, search: searching(found(ft, source({}))) })
    expect(result.candidates).toHaveLength(1)
    expect(result.candidates[0]).toMatchObject({ publisher: 'Bloomberg (Markets)' })
    expect(result.reportedBy.size).toBe(0)
  })

  it('the same holds for one of the client\'s OWN feeds whose articles we cannot open (Finextra)', async () => {
    const finextra = source({ url: 'https://www.finextra.com/newsarticle/48526/hedge-funds-greece', source_name: 'finextra.com' })
    const result = await corroborateWatchList({ stories: [GREECE], feeds: FEEDS, now: NOW, nextCandidateNumber: 5, search: searching(found(finextra)) })
    expect(result.candidates).toEqual([])
    expect(result.reportedBy.get(GREECE)).toMatchObject({ publisher: 'Finextra', url: finextra.url })
  })

  it('a disabled feed does not count as a publication the client reads — the catalogue still knows it', async () => {
    const kt = source({ url: 'https://www.khaleejtimes.com/business/hedge-funds-greece', title: 'Hedge funds open Greece offices as tax breaks draw top firms' })
    const result = await corroborateWatchList({ stories: [GREECE], feeds: FEEDS, now: NOW, nextCandidateNumber: 5, search: searching(found(kt)) })
    // Khaleej Times is in the catalogue, so the article still becomes a candidate — as a known
    // publisher the client does not read, not as one of their own.
    expect(result.candidates[0]).toMatchObject({ publisher: 'Khaleej Times', tier: 'tier1' })
    expect(result.confirmedByKnownPublisher).toBe(1)
    expect(result.reportedBy.has(GREECE)).toBe(false)
  })

  it('⚠ a RELATED article from the same outlet is not a confirmation', async () => {
    const related = source({
      title: 'Bloomberg Markets Wrap: Stocks Slip as Fed Signals Caution on Rate Cuts',
      summary: 'US equities fell on Monday as Federal Reserve officials tempered expectations of a rate cut this month.',
    })
    const result = await corroborateWatchList({ stories: [GREECE], feeds: FEEDS, now: NOW, nextCandidateNumber: 5, search: searching(found(related)) })
    expect(result.candidates).toEqual([])
    expect(result.reportedBy.size).toBe(0)
    expect(result.summary?.note).toBe('searched 1 watch-list story; 0 confirmed by a publication you read')
  })

  it('social, video, wire and aggregator hosts are never reports', async () => {
    const junk = [
      source({ url: 'https://www.instagram.com/p/abc/' }),
      source({ url: 'https://www.youtube.com/watch?v=abc' }),
      source({ url: 'https://www.prnewswire.com/news-releases/hedge-funds-greece-301.html' }),
      source({ url: 'https://news.google.com/articles/abc' }),
    ]
    expect(sameStoryResult(GREECE, junk)).toBeNull()
    const result = await corroborateWatchList({ stories: [GREECE], feeds: FEEDS, now: NOW, nextCandidateNumber: 5, search: searching(found(...junk)) })
    expect(result.candidates).toEqual([])
    expect(result.reportedBy.size).toBe(0)
  })

  it('⚠ nothing found and search failed are different claims, on the receipt too', async () => {
    const nothing = await corroborateWatchList({ stories: [GREECE], feeds: FEEDS, now: NOW, nextCandidateNumber: 5, search: searching({ sources: null, status: 'empty' }) })
    expect(nothing.failed).toBe(0)
    expect(nothing.summary).toMatchObject({ status: 'ok', topics_found: 0 })
    expect(nothing.summary?.note).toBe('searched 1 watch-list story; 0 confirmed by a publication you read')

    const failed = await corroborateWatchList({ stories: [GREECE], feeds: FEEDS, now: NOW, nextCandidateNumber: 5, search: searching({ sources: null, status: 'unavailable' }) })
    expect(failed.failed).toBe(1)
    expect(failed.summary?.status).toMatch(/^error:/)
    expect(failed.summary?.note).toBe('1 watch-list story could not be searched')

    const search = vi.fn<CorroborationSearch>(async (query) => (query.includes('Greece') ? found(source({})) : { sources: null, status: 'unavailable' as const }))
    const mixed = await corroborateWatchList({ stories: [GREECE, story('Revolut is hiring 3,000 people across Europe this year')], feeds: FEEDS, now: NOW, nextCandidateNumber: 5, search })
    expect(mixed.summary?.status).toBe('ok')
    expect(mixed.summary?.note).toBe('searched 2 watch-list stories; 1 confirmed by a publication you read; 1 search failed')
  })

  it('caps at the most-agreed stories, three at a time, and never searches a caption too short to be a query', async () => {
    const inFlight: number[] = []
    let running = 0
    const search = vi.fn<CorroborationSearch>(async () => {
      running += 1
      inFlight.push(running)
      await new Promise((resolve) => setTimeout(resolve, 5))
      running -= 1
      return { sources: null, status: 'empty' as const }
    })
    const stories = [
      story('Don\'t mind us 😂'),
      ...Array.from({ length: CORROBORATION_CAP + 2 }, (_, i) => story(`Hedge fund number ${i} opens an office in Athens Greece this week`)),
    ]
    const result = await corroborateWatchList({ stories, feeds: FEEDS, now: NOW, nextCandidateNumber: 5, search })
    expect(result.searched).toBe(CORROBORATION_CAP)
    expect(search).toHaveBeenCalledTimes(CORROBORATION_CAP)
    expect(Math.max(...inFlight)).toBeLessThanOrEqual(CORROBORATION_POOL)
    expect(search.mock.calls.some(([query]) => /mind us/.test(query))).toBe(false)
  })

  it('with nothing to search, does nothing and says nothing', async () => {
    const search = vi.fn()
    const result = await corroborateWatchList({ stories: [], feeds: FEEDS, now: NOW, nextCandidateNumber: 5, search })
    expect(result.summary).toBeNull()
    expect(result.searched).toBe(0)
    expect(search).not.toHaveBeenCalled()
  })
})

describe('corroborationQuery', () => {
  it('searches the first line, without hashtags or pictures — and without the handle, which pulls social pages', () => {
    expect(corroborationQuery(story('Revolut confirms data breach 🚨 #fintech\nMore below'))).toBe('Revolut confirms data breach')
  })

  it('⚠ A47 News, 5 Oct: a shouted caption with an invisible word joiner becomes a plain news query', () => {
    expect(corroborationQuery(story('SALMAN KHAN IS COMING TO DUBAI TOMORROW! 🚨\u2060'))).toBe('Salman khan is coming to dubai tomorrow')
  })

  it('falls back to the handle only when the caption leaves too little to search', () => {
    expect(corroborationQuery(story('🔥🔥 #dubai'))).toBe('bloombergbusiness')
  })
})
