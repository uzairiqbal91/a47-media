import { describe, it, expect, vi } from 'vitest'

vi.mock('@/lib/ai/research-topic', () => ({
  tavilySearchWithStatus: vi.fn(async () => ({ sources: null, status: 'unavailable' })),
}))

const { memoryOutletVerdictStore } = await import('../outlet-reputability')
const {
  BEAT_SEARCH_LEAD_QUERIES,
  BEAT_SEARCH_MAX_CANDIDATES,
  THIN_STREAK_LOOKBACK,
  beatSearchQueries,
  recentMorningsThin,
  searchTheBeat,
} = await import('../beat-search')
const { sourcesForCandidate } = await import('../morning-validate')

const NOW = new Date('2026-10-16T04:30:00.000Z')
const FEEDS = [{ name: 'Malay Mail (Malaysia)', feed_url: 'https://www.malaymail.com/feed/rss/malaysia', homepage_url: 'https://www.malaymail.com', enabled: true }]

function result(url: string, title: string, summary = title, published = '2026-10-16T01:00:00.000Z') {
  return { url, title, summary, source_name: new URL(url).hostname, published_date: published, key_facts: [] }
}

/** Vouches for every host it is asked about except the ones named. */
function judgeAllBut(...refused: string[]) {
  return vi.fn(async (items: readonly { host: string }[]) =>
    new Map(items.map((item) => [
      item.host,
      refused.includes(item.host)
        ? { verdict: 'not_reputable' as const, reason: 'unknown site' }
        : { verdict: 'reputable' as const, reason: 'national business daily' },
    ])))
}

function outlets(judge = judgeAllBut()) {
  return { feeds: FEEDS, store: memoryOutletVerdictStore(), judge }
}

function plansClient(rows: { thin_day: boolean | null; scan_summaries?: unknown }[] | null, error: unknown = null) {
  const calls: Record<string, unknown[]> = {}
  const chain = {
    select: (...a: unknown[]) => { calls.select = a; return chain },
    eq: (...a: unknown[]) => { calls.eq = a; return chain },
    lt: (...a: unknown[]) => { calls.lt = a; return chain },
    order: (...a: unknown[]) => { calls.order = a; return chain },
    limit: async (...a: unknown[]) => { calls.limit = a; return { data: rows, error } },
  }
  return { client: { from: (table: string) => { calls.from = [table]; return chain } } as never, calls }
}

describe('ENG-1353 — when the beat search runs', () => {
  it('runs after two or more thin mornings in the last seven, read before today', async () => {
    const { client, calls } = plansClient([{ thin_day: true }, { thin_day: false }, { thin_day: true }])
    await expect(recentMorningsThin(client, 'routine-1', '2026-10-16')).resolves.toBe(true)
    expect(calls.from).toEqual(['daily_plans'])
    expect(calls.eq).toEqual(['routine_id', 'routine-1'])
    expect(calls.lt).toEqual(['plan_date', '2026-10-16'])
    expect(calls.limit).toEqual([THIN_STREAK_LOOKBACK])
  })

  it('keeps running once it has run, so a client it fixed does not slide back to empty mornings', async () => {
    const rows = [
      { thin_day: false, scan_summaries: [{ platform: 'web', platform_label: 'Beat news search', status: 'ok' }] },
      { thin_day: false, scan_summaries: [{ platform: 'x', platform_label: 'X', status: 'found' }] },
    ]
    await expect(recentMorningsThin(plansClient(rows).client, 'routine-1', '2026-10-16')).resolves.toBe(true)
  })

  it('does not run after one thin morning, or when the read fails', async () => {
    await expect(recentMorningsThin(plansClient([{ thin_day: true }, { thin_day: false }]).client, 'ws-1', '2026-10-16')).resolves.toBe(false)
    await expect(recentMorningsThin(plansClient(null, { message: 'down' }).client, 'ws-1', '2026-10-16')).resolves.toBe(false)
    const throwing = { from: () => { throw new Error('boom') } } as never
    await expect(recentMorningsThin(throwing, 'ws-1', '2026-10-16')).resolves.toBe(false)
  })
})

describe('ENG-1353 — what is searched', () => {
  it('searches the beat, then the top trending X/Reddit topics, never a watched-account post', () => {
    const leads = [
      { platform: 'x', rank: 2, topic: 'EcoSys ACE Market debut', whyTrending: '', traction: '' },
      { platform: 'instagram_watch', rank: 1, topic: '@someone posted a promo', whyTrending: '', traction: '' },
      { platform: 'x', rank: 1, topic: 'Big Caring Group IPO', whyTrending: '', traction: '' },
      { platform: 'reddit', rank: 3, topic: 'big caring group ipo', whyTrending: '', traction: '' },
      { platform: 'reddit', rank: 4, topic: 'SQAI listing', whyTrending: '', traction: '' },
      { platform: 'x', rank: 5, topic: 'MyDCD prospectus', whyTrending: '', traction: '' },
    ]
    const queries = beatSearchQueries('Malaysian IPOs on\n Bursa Malaysia', leads)
    expect(queries[0]).toEqual({ query: 'Latest news: Malaysian IPOs on Bursa Malaysia' })
    expect(queries.slice(1)).toEqual([
      { query: 'Big Caring Group IPO', trendingOn: 'X' },
      { query: 'EcoSys ACE Market debut', trendingOn: 'X' },
      // The Reddit copy of the same topic is one search, not two.
      { query: 'SQAI listing', trendingOn: 'Reddit' },
    ])
    expect(queries).toHaveLength(1 + BEAT_SEARCH_LEAD_QUERIES)
  })

  it('a long beat is cut to a query the search accepts; no beat and no topic searches nothing', () => {
    const [beatQuery] = beatSearchQueries('x'.repeat(2_000), [])
    expect(beatQuery.query.length).toBeLessThanOrEqual(300)
    expect(beatSearchQueries(null, [])).toEqual([])
  })
})

describe('ENG-1353 — what the beat search adds to the pack', () => {
  it('adds reputable articles as ordinary candidates carrying their one source; the gate still needs a second', async () => {
    const search = vi.fn(async (query: string, _topic: string) => ({
      status: 'ok' as const,
      sources: query.startsWith('Latest news')
        ? [result('https://www.theedgemalaysia.com/node/1', 'Big Caring Group sets IPO price ahead of ACE Market listing')]
        : [
          result('https://www.thestar.com.my/business/2', 'EcoSys ACE Market debut lifts shares 30%'),
          result('https://www.nst.com.my/business/3', 'Ringgit opens higher against the greenback'),
        ],
    }))
    const found = await searchTheBeat({
      queries: [{ query: 'Latest news: Malaysian IPOs' }, { query: 'EcoSys ACE Market debut', trendingOn: 'X' }],
      existing: [],
      now: NOW,
      outlets: outlets(),
      search,
    })

    expect(search).toHaveBeenCalledTimes(2)
    expect(search.mock.calls[0][1]).toBe('news')
    expect(found.candidates.map((c) => c.url)).toEqual([
      'https://www.theedgemalaysia.com/node/1',
      'https://www.thestar.com.my/business/2',
      'https://www.nst.com.my/business/3',
    ])
    const [first, second, third] = found.candidates
    expect(first.origin).toBe('feed')
    expect(first.feedArticleId).toBeNull()
    expect(first.tier).toContain('found by a news search on the beat')
    expect(first.alsoTrending).toBeUndefined()
    expect(second.alsoTrending).toEqual(['X'])
    // Returned by the trending topic's search, but not that story: no "also trending" claim.
    expect(third.alsoTrending).toBeUndefined()
    // One source each — the post-model gate (G2) finds the second, exactly as for a feed article.
    expect(sourcesForCandidate({ ...first, id: 'c9' })).toEqual([
      expect.objectContaining({ url: 'https://www.theedgemalaysia.com/node/1', feed_article_id: null, found_by: ['tavily'] }),
    ])
    expect(found.summary).toMatchObject({ platform: 'web', platform_label: 'Beat news search', status: 'ok', topics_found: 3 })
    expect(found.summary.note).toContain('3 article(s) from reputable outlets added')
  })

  it('leaves out unreputable, sponsored, undated, future-dated, already-held and same-story results', async () => {
    const search = vi.fn(async () => ({
      status: 'ok' as const,
      sources: [
        result('https://dodgy.example/ipo', 'Penny stock IPO tips'),
        result('https://www.thestar.com.my/sponsored/x', 'Why this IPO is a must-buy'),
        result('https://www.nst.com.my/business/late', 'Tomorrow’s listing', 'x', '2026-10-17T01:00:00.000Z'),
        { ...result('https://www.thestar.com.my/business/undated', 'A guide to listing on the ACE Market'), published_date: undefined },
        result('https://www.malaymail.com/news/money/held', 'Already in the feed'),
        result('https://www.theedgemalaysia.com/node/9', 'Bursa Malaysia approves Big Caring Group IPO listing'),
        result('https://www.thestar.com.my/business/9', 'Bursa Malaysia approves Big Caring Group IPO listing plan'),
        result('https://www.freemalaysiatoday.com/category/business/7', 'Ringgit firms against the US dollar'),
      ],
    }))
    const found = await searchTheBeat({
      queries: [{ query: 'Latest news: Malaysian IPOs' }],
      existing: [{
        id: 'c1',
        title: 'Ringgit firms against the US dollar',
        summary: '',
        publisher: 'Malay Mail',
        url: 'https://www.malaymail.com/news/money/held',
        tier: 'tier1',
        publishedAt: null,
        feedArticleId: null,
      }],
      now: NOW,
      outlets: outlets(judgeAllBut('dodgy.example')),
      search,
    })
    // One copy of the Big Caring story; the ringgit story is already the feed's candidate.
    expect(found.candidates.map((c) => c.url)).toEqual(['https://www.theedgemalaysia.com/node/9'])
  })

  it(`adds at most ${BEAT_SEARCH_MAX_CANDIDATES}`, async () => {
    const topics = ['palm oil', 'semiconductor', 'airline', 'telco', 'bank', 'property', 'plantation', 'logistics', 'insurer', 'glove maker']
    const search = vi.fn(async () => ({
      status: 'ok' as const,
      sources: topics.map((topic, i) => result(`https://www.thestar.com.my/business/${i}`, `Malaysian ${topic} firm ${i} lists on Bursa`)),
    }))
    const found = await searchTheBeat({ queries: [{ query: 'Latest news: Bursa IPOs' }], existing: [], now: NOW, outlets: outlets(), search })
    expect(found.candidates.length).toBeLessThanOrEqual(BEAT_SEARCH_MAX_CANDIDATES)
  })

  it('an unavailable search says so rather than reading as a quiet day', async () => {
    const search = vi.fn(async () => ({ status: 'unavailable' as const, sources: null }))
    const found = await searchTheBeat({ queries: [{ query: 'Latest news: Bursa IPOs' }], existing: [], now: NOW, outlets: outlets(), search })
    expect(found.candidates).toEqual([])
    expect(found.summary.status).toBe('error: the search was unavailable')
  })
})
