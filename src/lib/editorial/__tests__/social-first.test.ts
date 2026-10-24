import { describe, it, expect, vi } from 'vitest'

vi.mock('@/lib/ai/research-topic', () => ({
  tavilySearchWithStatus: vi.fn(async () => ({ sources: null, status: 'unavailable' })),
}))

const {
  aiOutletJudge,
  hardNoReason,
  judgeOutlets,
  memoryOutletVerdictStore,
  outletKey,
  parseOutletVerdicts,
} = await import('../outlet-reputability')
const { findTwoReputableSources, isPopularWatchStory, POPULAR_MIN_ACCOUNTS, POPULAR_MIN_ENGAGEMENT } = await import('../two-source-search')
const { alsoTrendingOn, rankWatchStories, sourceTheWatchList, withoutWatchListDuplicates } = await import('../social-first')
const { enforceTwoSources, ONE_OUTLET_REASON } = await import('../two-source-gate')
const { parseNewsIndices } = await import('../watch-list-news-screen')
const { sourcesForCandidate } = await import('../morning-validate')
const { sourceModeLines } = await import('../morning-prompt')

const NOW = new Date('2026-10-04T04:30:00.000Z')
const FEEDS = [{ name: 'Khaleej Times', feed_url: 'https://www.khaleejtimes.com/rss', homepage_url: 'https://www.khaleejtimes.com', enabled: true }]

function report(url: string, title: string, published = '2026-10-04T02:00:00.000Z') {
  return { url, title, summary: title, source_name: new URL(url).hostname, published_date: published, key_facts: [] }
}

const neverJudge = vi.fn(async () => null)
/** An AI judge that vouches for a few outlets that are neither client feeds nor in the catalogue. */
const minorJudge = vi.fn(async (items: readonly { host: string }[]) =>
  new Map(items.map((item) => [item.host, { verdict: 'reputable' as const, reason: 'regional daily' }])))

describe('ENG-1025 outlet reputability', () => {
  it('the hard no-list refuses social, video, press-release, aggregator, blog and forum hosts whatever a judge says', () => {
    for (const url of [
      'https://www.instagram.com/p/abc',
      'https://www.youtube.com/watch?v=1',
      'https://www.prnewswire.com/news-releases/x.html',
      'https://news.google.com/articles/x',
      'https://someone.substack.com/p/x',
      'https://medium.com/@a/x',
      'https://blog.example.com/x',
      'https://www.example.com/forums/thread-1',
      'https://www.msn.com/en-ae/news/x',
    ]) {
      expect(hardNoReason(url), url).not.toBeNull()
    }
    expect(hardNoReason('https://www.thenationalnews.com/news/uae/2026/10/04/x/')).toBeNull()
  })

  it('one registrable domain is one outlet, however many subdomains it has', () => {
    expect(outletKey('https://edition.cnn.com/x')).toBe('cnn.com')
    expect(outletKey('https://www.bbc.co.uk/news/x')).toBe('bbc.co.uk')
    expect(outletKey('https://www.khaleejtimes.com/uae/x')).toBe('khaleejtimes.com')
  })

  it('client feeds and the catalogue are reputable by rule; an unknown host is judged once and remembered', async () => {
    const store = memoryOutletVerdictStore()
    const judge = vi.fn(async () => new Map([['newsdaily.example', { verdict: 'not_reputable' as const, reason: 'unknown site' }]]))
    const first = await judgeOutlets(
      [
        { url: 'https://www.khaleejtimes.com/a', title: 'a' },
        { url: 'https://www.reuters.com/b', title: 'b' },
        { url: 'https://newsdaily.example/c', title: 'c' },
      ],
      { feeds: FEEDS, store, judge },
    )
    expect(first.get('khaleejtimes.com')).toMatchObject({ verdict: 'reputable', basis: 'client_feed', publisher: 'Khaleej Times' })
    expect(first.get('reuters.com')).toMatchObject({ verdict: 'reputable', basis: 'catalogue', publisher: 'Reuters' })
    expect(first.get('newsdaily.example')).toMatchObject({ verdict: 'not_reputable', basis: 'ai' })
    expect(store.rows.get('newsdaily.example')).toMatchObject({ verdict: 'not_reputable', sample_url: 'https://newsdaily.example/c' })

    // The next morning: the same outlet gets the same answer, without asking again.
    const second = await judgeOutlets([{ url: 'https://newsdaily.example/d', title: 'd' }], { feeds: FEEDS, store, judge })
    expect(second.get('newsdaily.example')).toMatchObject({ verdict: 'not_reputable', basis: 'remembered' })
    expect(judge).toHaveBeenCalledTimes(1)
  })

  it('a judge failure is not reputable for THIS call and is never remembered', async () => {
    const store = memoryOutletVerdictStore()
    const out = await judgeOutlets([{ url: 'https://newsdaily.example/c', title: 'c' }], { feeds: [], store, judge: neverJudge })
    expect(out.get('newsdaily.example')).toMatchObject({ verdict: 'not_reputable', basis: 'judge_failed' })
    expect(store.rows.size).toBe(0)
  })

  it('a person\'s correction is never overwritten by a later AI verdict', async () => {
    const store = memoryOutletVerdictStore([{ host: 'agbi.com', verdict: 'reputable', reason: 'checked', judged_by: 'person', sample_url: null }])
    await store.put([{ host: 'agbi.com', verdict: 'not_reputable', reason: 'x', judged_by: 'model', sample_url: null }])
    expect(store.rows.get('agbi.com')?.judged_by).toBe('person')
  })

  it('the judge\'s answer is kept only for hosts it was asked about and the two allowed verdicts', () => {
    const parsed = parseOutletVerdicts(
      JSON.stringify({ verdicts: [{ n: 1, verdict: 'reputable', reason: 'daily' }, { n: 2, verdict: 'maybe' }, { n: 9, verdict: 'reputable' }] }),
      ['a.com', 'b.com'],
    )
    expect([...parsed!.keys()]).toEqual(['a.com'])
  })
})

describe('ENG-1025 two reputable sources, by the morning', () => {
  const outlets = { feeds: FEEDS, store: memoryOutletVerdictStore(), judge: neverJudge }
  const story = { key: 's1', query: 'etihad rail fares', matchText: 'Etihad Rail announces Dubai Abu Dhabi fares from Dh39' }

  it('two different reputable outlets → two; a second link from the SAME outlet does not count', async () => {
    const search = vi.fn(async () => ({
      status: 'ok' as const,
      sources: [
        report('https://www.khaleejtimes.com/a', 'Etihad Rail fares Dubai Abu Dhabi from Dh39 announced'),
        report('https://www.khaleejtimes.com/b', 'Etihad Rail Dubai Abu Dhabi fares start at Dh39'),
        report('https://www.reuters.com/c', 'Etihad Rail sets Dubai Abu Dhabi fares from Dh39'),
      ],
    }))
    const { results } = await findTwoReputableSources([story], { now: NOW, outlets, search })
    const result = results.get('s1')!
    expect(result.status).toBe('two')
    expect(result.reports.map((r) => r.outlet)).toEqual(['khaleejtimes.com', 'reuters.com'])
  })

  it('⚠ no hindsight: an article published after the morning never counts, and the replay drops an undated one', async () => {
    const search = vi.fn(async () => ({
      status: 'ok' as const,
      sources: [
        report('https://www.khaleejtimes.com/a', 'Etihad Rail fares Dubai Abu Dhabi from Dh39 announced'),
        report('https://www.reuters.com/c', 'Etihad Rail sets Dubai Abu Dhabi fares from Dh39', '2026-10-04T09:00:00.000Z'),
        { ...report('https://www.thenationalnews.com/d', 'Etihad Rail Dubai Abu Dhabi fares Dh39 confirmed'), published_date: undefined },
      ],
    }))
    const live = await findTwoReputableSources([story], { now: NOW, outlets, search })
    expect(live.results.get('s1')!.reports.map((r) => r.outlet)).toEqual(['khaleejtimes.com', 'thenationalnews.com'])
    const replay = await findTwoReputableSources([story], { now: NOW, outlets, search, requireDatedBefore: true })
    expect(replay.results.get('s1')).toMatchObject({ status: 'one' })
    // The search itself is bounded to the morning's day.
    expect(search.mock.calls[0][2]).toMatchObject({ startDate: '2026-10-02', endDate: '2026-10-04' })
  })

  it('a search outage is "failed", never "none"', async () => {
    const { results, failed } = await findTwoReputableSources([story], {
      now: NOW,
      outlets,
      search: vi.fn(async () => ({ status: 'unavailable' as const, sources: null })),
    })
    expect(results.get('s1')!.status).toBe('failed')
    expect(failed).toBe(1)
  })
})

describe('ENG-1025 the watch list leads', () => {
  const story = (title: string, accounts: string[], engagement: number | null) => ({
    title,
    accounts,
    firstBy: accounts[0],
    topEngagement: engagement,
    postUrl: 'https://www.instagram.com/p/x',
    firstPostedAt: '2026-10-03T20:00:00.000Z',
  })

  it('ranks by accounts × engagement with the trending boost live, and by accounts first in the replay', () => {
    const a = { key: 'a', story: story('A', ['@1', '@2'], 100), alsoTrending: [] }
    const b = { key: 'b', story: story('B', ['@1'], 1_000_000), alsoTrending: ['X'] }
    expect(rankWatchStories([a, b], 'accounts_first').map((s) => s.key)).toEqual(['a', 'b'])
    expect(rankWatchStories([a, b], 'engagement_boost').map((s) => s.key)).toEqual(['b', 'a'])
  })

  it('"also trending" comes only from the X and Reddit scans, never from the watch list itself', () => {
    const leads = [
      { platform: 'x', rank: 1, topic: 'UAE national football team beats Qatar in semifinal to reach Gulf Cup final in Kuwait', whyTrending: 'fans celebrating national team semifinal', traction: '' },
      { platform: 'instagram_watch', rank: 1, topic: 'UAE national football team beats Qatar in semifinal to reach Gulf Cup final in Kuwait', whyTrending: '', traction: '' },
    ]
    expect(alsoTrendingOn('UAE national football team beats Qatar semifinal, reaches Gulf Cup final in Kuwait', leads as never)).toEqual(['X'])
    // ENG-1369 — the TikTok and Instagram trending scans count too; a watched account still never does.
    const tiktok = { ...leads[0], platform: 'tiktok' }
    expect(alsoTrendingOn('UAE national football team beats Qatar semifinal, reaches Gulf Cup final in Kuwait', [...leads, tiktok] as never)).toEqual(['X', 'TikTok'])
  })

  it('a story with two outlets becomes a watch_list candidate carrying both; one minor outlet alone stays on the watch list', async () => {
    const search = vi.fn(async (query: string) => ({
      status: 'ok' as const,
      sources: query.includes('Gulf Cup')
        ? [
          report('https://www.khaleejtimes.com/a', 'UAE national football team beats Qatar in semifinal to reach Gulf Cup final in Kuwait'),
          report('https://www.reuters.com/b', 'Football: UAE national team beats Qatar semifinal, reaches Gulf Cup final Kuwait'),
        ]
        : [report('https://www.gulftoday.ae/c', 'Dubai opens new metro station on the Red Line serving Expo City commuters')],
    }))
    const result = await sourceTheWatchList({
      stories: [
        story('UAE national football team beats Qatar in semifinal to reach Gulf Cup final in Kuwait #GulfCup', ['@a', '@b'], 5_000),
        story('Dubai opens new metro station on the Red Line serving Expo City commuters', ['@c'], 900),
      ],
      feedCandidates: [],
      leads: [],
      now: NOW,
      nextCandidateNumber: 5,
      rankMode: 'accounts_first',
      two: { now: NOW, search, outlets: { feeds: FEEDS, store: memoryOutletVerdictStore(), judge: minorJudge } },
    })
    expect(result.watchCandidates).toHaveLength(1)
    expect(result.watchCandidates[0]).toMatchObject({ id: 'c5', origin: 'watch_list', publisher: 'Khaleej Times' })
    expect(result.watchCandidates[0].sources?.map((s) => s.publisher)).toEqual(['Khaleej Times', 'Reuters'])
    expect(result.stillUnreported).toHaveLength(1)
    // One outlet the AI vouched for, not a major one: not enough on its own.
    expect(result.stillUnreported[0].reportedBy).toMatchObject({ publisher: 'gulftoday.ae' })
  })

  it('a watch-list candidate puts BOTH sources on the plan item', () => {
    const sources = sourcesForCandidate({
      id: 'c1', title: 't', summary: '', publisher: 'Khaleej Times', url: 'https://www.khaleejtimes.com/a', tier: 'x',
      publishedAt: null, feedArticleId: null,
      sources: [
        { url: 'https://www.khaleejtimes.com/a', title: 'a', publisher: 'Khaleej Times', publishedAt: null },
        { url: 'https://www.reuters.com/b', title: 'b', publisher: 'Reuters', publishedAt: null },
      ],
    })
    expect(sources.map((s) => s.publisher)).toEqual(['Khaleej Times', 'Reuters'])
  })

  it('the prompt says how the morning was sourced, and says it in the fallback too', () => {
    expect(sourceModeLines({ sourceMode: 'social_first', candidates: [] }).join(' ')).toMatch(/\[watch list\]/)
    expect(sourceModeLines({ sourceMode: 'feeds_fallback', candidates: [] }).join(' ')).toMatch(/from the news feeds/)
    expect(sourceModeLines({ candidates: [] })).toEqual([])
  })
})

describe('ENG-1025 the code gate: a major outlet, or two reputable ones', () => {
  const draft = (headline: string, urls: string[], slot: string | null = null) => ({
    headline,
    angle: null,
    bucket: 'daily_brief' as const,
    format: 'carousel' as const,
    slide_count: 6,
    slot_time: slot,
    sources: urls.map((url) => ({ title: headline, url, publisher: null, published_at: null, feed_article_id: null })),
    reason: 'r',
    scores: null,
    risk_flag: false,
    risk_note: null,
    material: {},
    rejection_gate: null,
    rejection_reason: null,
  })
  const plan = (picks: ReturnType<typeof draft>[], backups: ReturnType<typeof draft>[]) => ({
    picks, backups, rejected: [], parked: [], thinDay: false, thinDayReason: null, notes: [],
  })
  const outlets = { feeds: FEEDS, store: memoryOutletVerdictStore(), judge: minorJudge }

  it('a pick from a major outlet needs no search at all', async () => {
    const search = vi.fn(async () => ({ status: 'ok' as const, sources: [] }))
    const { plan: out, searched } = await enforceTwoSources(
      plan([draft('Fuel prices for October announced in UAE', ['https://www.khaleejtimes.com/fuel'], '08:00')], []),
      { candidates: [] },
      { now: NOW, search, outlets },
    )
    expect(searched).toBe(0)
    expect(out.picks).toHaveLength(1)
  })

  it('a pick from a minor outlet is carried by the major report one search finds', async () => {
    const search = vi.fn(async () => ({
      status: 'ok' as const,
      sources: [report('https://www.reuters.com/x', 'Fuel prices for October announced in UAE')],
    }))
    const { plan: out, searched } = await enforceTwoSources(
      plan([draft('Fuel prices for October announced in UAE', ['https://www.gulftoday.ae/fuel'], '08:00')], []),
      { candidates: [] },
      { now: NOW, search, outlets },
    )
    expect(searched).toBe(1)
    // A major report carries it alone, and a minor outlet is not shown beside a major one.
    expect(out.picks[0].sources.map((s) => s.url)).toEqual(['https://www.reuters.com/x'])
  })

  it('⚠ a pick with one outlet is passed over at G2 and the first qualifying backup takes its slot', async () => {
    const search = vi.fn(async () => ({ status: 'ok' as const, sources: [] }))
    const { plan: out, dropped } = await enforceTwoSources(
      plan(
        [draft('Lonely story', ['https://www.gulftoday.ae/one'], '13:00')],
        [draft('Backup with two', ['https://www.khaleejtimes.com/two', 'https://www.reuters.com/two'])],
      ),
      { candidates: [] },
      { now: NOW, search, outlets },
    )
    expect(dropped).toBe(1)
    expect(out.picks).toHaveLength(1)
    expect(out.picks[0]).toMatchObject({ headline: 'Backup with two', slot_time: '13:00' })
    expect(out.backups).toEqual([])
    expect(out.rejected[0]).toMatchObject({ headline: 'Lonely story', rejection_gate: 'G2', rejection_reason: ONE_OUTLET_REASON })
  })

  it('a pick whose second outlet the morning already searched for is refused without searching again', async () => {
    const search = vi.fn(async () => ({ status: 'ok' as const, sources: [] }))
    const { searched } = await enforceTwoSources(
      plan([draft('Watched but alone', ['https://www.gulftoday.ae/w'])], []),
      { candidates: [{ id: 'c1', title: '', summary: '', publisher: '', url: 'https://www.gulftoday.ae/w', tier: '', publishedAt: null, feedArticleId: null, secondSourceSearched: true }] },
      { now: NOW, search, outlets },
    )
    expect(searched).toBe(0)
    expect(search).not.toHaveBeenCalled()
  })

  it('a day whose every pick lacks a second outlet is a thin day, said plainly', async () => {
    const { plan: out } = await enforceTwoSources(
      plan([draft('Alone', ['https://www.gulftoday.ae/a'])], []),
      { candidates: [] },
      { now: NOW, search: vi.fn(async () => ({ status: 'ok' as const, sources: [] })), outlets },
    )
    expect(out.thinDay).toBe(true)
    expect(out.thinDayReason).toMatch(/major news outlet, or two reputable ones/)
  })
})

describe('ENG-1025 news screen parsing', () => {
  it('keeps only numbers it was given, and an empty list means none of them is news', () => {
    expect([...parseNewsIndices('{"news":[1,3,9]}', 3)!]).toEqual([0, 2])
    expect(parseNewsIndices('{"news":[]}', 3)!.size).toBe(0)
    expect(parseNewsIndices('not json', 3)).toBeNull()
  })
})

describe('ENG-1025 review fixes', () => {
  const outlets = () => ({ feeds: FEEDS, store: memoryOutletVerdictStore(), judge: minorJudge })
  const draft = (headline: string, urls: string[]) => ({
    headline, angle: null, bucket: 'daily_brief' as const, format: 'carousel' as const, slide_count: 6, slot_time: '08:00',
    sources: urls.map((url) => ({ title: headline, url, publisher: null, published_at: null, feed_article_id: null })),
    reason: 'r', scores: null, risk_flag: false, risk_note: null, material: {}, rejection_gate: null, rejection_reason: null,
  })
  const plan = (picks: ReturnType<typeof draft>[]) => ({ picks, backups: [], rejected: [], parked: [], thinDay: false, thinDayReason: null, notes: [] })

  it('⚠ two outlets are not enough when one is not reputable: the item becomes the two reputable reports', async () => {
    const search = vi.fn(async () => ({
      status: 'ok' as const,
      sources: [
        report('https://www.gulftoday.ae/k', 'Fuel prices for October announced across the UAE'),
        report('https://www.zawya.example/r', 'Fuel prices for October announced across the UAE today'),
      ],
    }))
    const { plan: out } = await enforceTwoSources(
      plan([draft('Fuel prices for October announced across the UAE', ['https://www.prnewswire.com/news-releases/fuel.html', 'https://www.zawya.example/r'])]),
      { candidates: [] },
      { now: NOW, search, outlets: outlets() },
    )
    expect(search).toHaveBeenCalledTimes(1)
    expect(out.picks[0].sources.map((s) => s.url).sort()).toEqual(['https://www.gulftoday.ae/k', 'https://www.zawya.example/r'])
  })

  it('⚠ a search OUTAGE is said as one, never as "nothing had been reported"', async () => {
    const { plan: out, searchUnavailable } = await enforceTwoSources(
      plan([draft('Alone', ['https://www.gulftoday.ae/a'])]),
      { candidates: [] },
      { now: NOW, search: vi.fn(async () => ({ status: 'unavailable' as const, sources: null })), outlets: outlets() },
    )
    expect(searchUnavailable).toBe(true)
    expect(out.thinDayReason).toMatch(/search was unavailable/)
    expect(out.rejected[0].rejection_reason).toMatch(/search was unavailable/)
  })
})

describe('ENG-1025 — the two outlets must report the same story as each other', () => {
  it('⚠ a roundup post matching two different stories never pairs them as two sources', async () => {
    const roundup = 'Today on The National: Airtel Money seeks Middle East tie-ups and a dual listing in the UAE, and Vithya Ramraj breaks a 42-year Asian Games national record'
    const search = vi.fn(async () => ({
      status: 'ok' as const,
      sources: [
        report('https://www.khaleejtimes.com/business/airtel', 'Airtel Money seeks Middle East tie-ups and is open to a dual listing in the UAE'),
        report('https://www.reuters.com/sports/asian-games-record', 'Asian Games: Vithya Ramraj breaks 42-year national record as India win silver medals'),
      ],
    }))
    const { results } = await findTwoReputableSources(
      [{ key: 's1', query: 'thenationalnews roundup', matchText: roundup }],
      { now: NOW, search, outlets: { feeds: FEEDS, store: memoryOutletVerdictStore(), judge: neverJudge } },
    )
    // Both outlets are reputable by rule and both overlap the roundup; only the pairing check stops it.
    expect(results.get('s1')!.status).not.toBe('two')
  })
})

describe('ENG-1025 — beside a major paper, only another major paper is added', () => {
  it('a minor outlet is not added as the second source when a major one already carries the story', async () => {
    const search = vi.fn(async () => ({
      status: 'ok' as const,
      sources: [
        report('https://www.khaleejtimes.com/a', 'UAE wins three jiu-jitsu golds at the Asian Games in Nagoya'),
        report('https://www.gulftoday.ae/b', 'UAE wins three jiu-jitsu golds at the Asian Games in Nagoya today'),
      ],
    }))
    const { results } = await findTwoReputableSources(
      [{ key: 's1', query: 'jiu-jitsu', matchText: 'UAE wins three jiu-jitsu golds at the Asian Games in Nagoya' }],
      { now: NOW, search, outlets: { feeds: FEEDS, store: memoryOutletVerdictStore(), judge: minorJudge } },
    )
    const result = results.get('s1')!
    expect(result.qualifies).toBe(true)
    expect(result.reports.map((r) => r.outlet)).toEqual(['khaleejtimes.com'])
  })
})

// ── ENG-1025 follow-ups (Andre, 6 Oct): A47 News's first social-first morning took nothing from its
// watch list. One reputable outlet now carries a POPULAR watch-list post; the feed copy of a
// watch-list story is left out; a rejected watch-list story keeps its tag and is never capped away.

describe('ENG-1025 follow-up — a popular watch-list post needs only one reputable outlet', () => {
  it('popular = 2+ watched accounts, or 1,000+ likes and comments on one post', () => {
    expect(POPULAR_MIN_ACCOUNTS).toBe(2)
    expect(POPULAR_MIN_ENGAGEMENT).toBe(1_000)
    expect(isPopularWatchStory(2, 0)).toBe(true)
    expect(isPopularWatchStory(1, 1_000)).toBe(true)
    expect(isPopularWatchStory(1, 999)).toBe(false)
    expect(isPopularWatchStory(1, null)).toBe(false)
  })

  const oneMinor = vi.fn(async () => ({
    status: 'ok' as const,
    sources: [report('https://www.gulftoday.ae/salman', 'Salman Khan to visit Dubai tomorrow for film launch')],
  }))
  const salman = { key: 's', query: 'Salman Khan Dubai', matchText: 'Salman Khan is coming to Dubai tomorrow for his film launch' }

  it('one outlet the AI judges reputable qualifies a popular story, and only a popular one', async () => {
    const outlets = { feeds: FEEDS, store: memoryOutletVerdictStore(), judge: minorJudge }
    const popular = await findTwoReputableSources([{ ...salman, popular: true }], { now: NOW, search: oneMinor, outlets })
    expect(popular.results.get('s')).toMatchObject({ status: 'one', qualifies: true })
    const quiet = await findTwoReputableSources([salman], { now: NOW, search: oneMinor, outlets })
    expect(quiet.results.get('s')).toMatchObject({ status: 'one', qualifies: false })
  })

  it('an outlet judged NOT reputable still carries nothing, however popular the post', async () => {
    const outlets = { feeds: FEEDS, store: memoryOutletVerdictStore(), judge: neverJudge }
    const out = await findTwoReputableSources([{ ...salman, popular: true }], { now: NOW, search: oneMinor, outlets })
    expect(out.results.get('s')).toMatchObject({ status: 'none', qualifies: false })
  })

  const gateDraft = (accounts: string[], engagement: number | null, storyFrom: 'watch_list' | 'feeds' = 'watch_list') => ({
    headline: 'Salman Khan is coming to Dubai',
    angle: null,
    bucket: 'local_flavor' as const,
    format: 'carousel' as const,
    slide_count: 5,
    slot_time: '13:00',
    sources: [{ title: 'Salman Khan to visit Dubai', url: 'https://www.gulftoday.ae/salman', publisher: null, published_at: null, feed_article_id: null }],
    reason: 'r',
    scores: null,
    risk_flag: false,
    risk_note: null,
    material: { story_from: storyFrom, watch_list: { accounts, first_by: accounts[0], top_engagement: engagement } },
    rejection_gate: null,
    rejection_reason: null,
  })
  const gatePlan = (pick: ReturnType<typeof gateDraft>) => ({
    picks: [pick], backups: [], rejected: [], parked: [], thinDay: false, thinDayReason: null, notes: [],
  })

  it('the post-model gate agrees: a popular watch-list pick stands on one reputable outlet, without a search', async () => {
    const search = vi.fn(async () => ({ status: 'ok' as const, sources: [] }))
    const outlets = { feeds: FEEDS, store: memoryOutletVerdictStore(), judge: minorJudge }
    const { plan: out, searched } = await enforceTwoSources(
      gatePlan(gateDraft(['@lovindubai', '@gulfbuzz'], 1_084)),
      { candidates: [] },
      { now: NOW, search, outlets },
    )
    expect(searched).toBe(0)
    expect(out.picks).toHaveLength(1)
  })

  it('…and passes over the same pick when only one account posted it with under 1,000 engagement', async () => {
    const search = vi.fn(async () => ({ status: 'ok' as const, sources: [] }))
    const outlets = { feeds: FEEDS, store: memoryOutletVerdictStore(), judge: minorJudge }
    const { plan: out } = await enforceTwoSources(
      gatePlan(gateDraft(['@gulfbuzz'], 435)),
      { candidates: [] },
      { now: NOW, search, outlets },
    )
    expect(out.picks).toHaveLength(0)
    expect(out.rejected[0]).toMatchObject({ rejection_gate: 'G2', rejection_reason: ONE_OUTLET_REASON })
  })

  it('a FEED pick is never popular, whatever the material says about the watch list', async () => {
    const search = vi.fn(async () => ({ status: 'ok' as const, sources: [] }))
    const outlets = { feeds: FEEDS, store: memoryOutletVerdictStore(), judge: minorJudge }
    const feedPick = gateDraft(['@lovindubai', '@gulfbuzz'], 5_000, 'feeds')
    const { plan: out } = await enforceTwoSources(gatePlan(feedPick), { candidates: [] }, { now: NOW, search, outlets })
    expect(out.picks).toHaveLength(0)
  })
})

describe('ENG-1025 follow-up — the feed copy of a watch-list story is left out', () => {
  it('drops the Khaleej Times feed copy of the watch-list Golden Visa story (A47 News, 5 Oct), keeps the rest', () => {
    const watch = [{
      title: 'Dubai awards Golden Visas to outstanding educators in celebration of World Teachers’ Day',
      summary: 'A select group of educators who have demonstrated exceptional performance were awarded the Golden Visa in Dubai on World Teachers Day.',
    }]
    const feeds = [
      { id: 'c20', title: 'Dubai gives Golden Visas to private school teachers', summary: 'Outstanding educators at Dubai private schools receive the Golden Visa to mark World Teachers Day.' },
      { id: 'c31', title: 'Dubai Safari Park opens its eighth season on October 12', summary: 'The park reopens with new animal encounters and night safaris.' },
    ]
    expect(withoutWatchListDuplicates(feeds, watch).map((c) => c.id)).toEqual(['c31'])
  })

  it('with no watch-list candidates every feed candidate stays', () => {
    const feeds = [{ id: 'c1', title: 'a', summary: '' }]
    expect(withoutWatchListDuplicates(feeds, [])).toEqual(feeds)
  })
})

describe('ENG-1025 follow-up — the social-first prompt asks for the watch-list copy and every watch-list rejection', () => {
  it('says so in the social-first lines only', () => {
    const lines = sourceModeLines({ sourceMode: 'social_first', candidates: [] } as never).join(' ')
    expect(lines).toMatch(/same story, keep the \[watch list\] one/)
    expect(lines).toMatch(/Every \[watch list\] candidate you do not pick or back up goes in "rejected"/)
    expect(sourceModeLines({ sourceMode: 'feeds_fallback', candidates: [] } as never).join(' ')).not.toMatch(/\[watch list\]/)
  })
})

describe('outlet judge — an unreadable answer is asked once more (berita ks, 6 Oct)', () => {
  const good = JSON.stringify({ verdicts: [{ n: 1, verdict: 'reputable', reason: 'Malaysian daily' }] })

  it('retries once when the first answer yields no verdict, and uses the second', async () => {
    const call = vi.fn().mockResolvedValueOnce('not json at all').mockResolvedValueOnce(good)
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const out = await aiOutletJudge({ call: call as never })([{ host: 'sinarharian.com.my', sampleTitle: 'x' }])
    expect(call).toHaveBeenCalledTimes(2)
    expect(out?.get('sinarharian.com.my')).toMatchObject({ verdict: 'reputable' })
  })

  it('the post-model gate asks once — its reserved time has no room for a retry', async () => {
    const call = vi.fn().mockResolvedValue('not json')
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const out = await aiOutletJudge({ call: call as never, attempts: 1 })([{ host: 'sinarharian.com.my', sampleTitle: 'x' }])
    expect(call).toHaveBeenCalledTimes(1)
    expect(out).toBeNull()
  })

  it('a readable first answer is not asked again', async () => {
    const call = vi.fn().mockResolvedValue(good)
    await aiOutletJudge({ call: call as never })([{ host: 'sinarharian.com.my', sampleTitle: 'x' }])
    expect(call).toHaveBeenCalledTimes(1)
  })
})

describe('outlet judge — a bare array answer is read, not lost (6 Oct)', () => {
  it('parses `[{"n":1,...}]` the same as `{"verdicts":[...]}`', () => {
    const bare = JSON.stringify([{ n: 1, verdict: 'reputable', reason: 'Malaysian daily' }, { n: 2, verdict: 'not_reputable', reason: 'blog' }])
    const parsed = parseOutletVerdicts(bare, ['sinarharian.com.my', 'someblog.example'])
    expect(parsed?.get('sinarharian.com.my')).toMatchObject({ verdict: 'reputable' })
    expect(parsed?.get('someblog.example')).toMatchObject({ verdict: 'not_reputable' })
  })
})
