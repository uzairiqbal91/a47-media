/**
 * ENG-1070 — the AI same-story check, the two-website rule and the owner's one-click trust
 * (Andre, 6 Oct 2026), on the cases that prompted them: A47 News's Salman Khan post that Khaleej
 * Times had reported, and Snoopy Beats, which only What's On and a sponsored Lovin page carried.
 */
import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/ai/research-topic', () => ({
  tavilySearchWithStatus: vi.fn(async () => ({ sources: null, status: 'unavailable' })),
}))

const { memoryOutletVerdictStore } = await import('../outlet-reputability')
const { findTwoReputableSources, isPostersOwnSite, isSponsoredReport } = await import('../two-source-search')
const { parseSameStoryAnswer, worthAsking, aiSameStoryJudge } = await import('../same-story-judge')
const { decideConfirmation, hasPendingOutlets } = await import('../plan-store')
const { HELD_REASONS } = await import('../types')

const NOW = new Date('2026-10-05T17:04:00.000Z')
const report = (url: string, title: string) => ({ url, title, summary: title, source_name: new URL(url).hostname, published_date: '2026-10-05T07:20:00.000Z', key_facts: [] })
const unsureJudge = vi.fn(async (items: readonly { host: string }[]) =>
  new Map(items.map((item) => [item.host, { verdict: 'unsure' as const, reason: 'events guide' }])))
const outlets = (over: Record<string, unknown> = {}) => ({ feeds: [], store: memoryOutletVerdictStore(), judge: unsureJudge, ...over })

const SNOOPY = { key: 's', query: 'Snoopy Beats is back in the UAE', matchText: 'Snoopy Beats is back in the UAE', web: true, posters: ['@timeoutdubai'] }

describe('the two-website rule', () => {
  it('two independent sites carry a story no news outlet has; unsure sites are pending', async () => {
    const search = vi.fn(async (_q: string, topic: string) => ({
      status: 'ok' as const,
      sources: topic === 'news' ? [] : [
        report('https://www.dubaiweek.ae/events/snoopy-beats-fujairah-beach-festival/', 'Snoopy Beats is back in the UAE for a beach festival in Fujairah'),
        report('https://www.sheerluxe.me/events/snoopy-beats-fujairah', 'Snoopy Beats is back in the UAE this Halloween'),
      ],
    }))
    const { results } = await findTwoReputableSources([SNOOPY], { now: NOW, search, outlets: outlets() })
    const r = results.get('s')!
    expect(r).toMatchObject({ qualifies: true, viaWeb: true, status: 'two' })
    expect(r.pending.map((p) => p.host).sort()).toEqual(['dubaiweek.ae', 'sheerluxe.me'])
    expect(search.mock.calls.map((c) => c[1]).sort()).toEqual(['general', 'news'])
  })

  it('⚠ never counts the poster\'s own site or a sponsored page (Andre\'s Snoopy Beats example)', async () => {
    const search = vi.fn(async (_q: string, topic: string) => ({
      status: 'ok' as const,
      sources: topic === 'news' ? [] : [
        report('https://www.dubaiweek.ae/events/snoopy-beats-fujairah-beach-festival/', 'Snoopy Beats is back in the UAE for a beach festival in Fujairah'),
        report('https://lovin.co/dubai/en/sponsored/snoopy-beats-is-turning-fujairah-into-milkshake-ranch/', 'Snoopy Beats is back in the UAE as Milkshake Ranch'),
        report('https://www.snoopybeats.com/fujairah', 'Snoopy Beats is back in the UAE in Fujairah'),
      ],
    }))
    const { results } = await findTwoReputableSources([{ ...SNOOPY, posters: ['@snoopybeats'] }], { now: NOW, search, outlets: outlets() })
    // Lovin's page is sponsored; snoopybeats.com is the poster's own site — only one site is left.
    expect(results.get('s')).toMatchObject({ qualifies: false, viaWeb: false })
  })

  it('a site the owner trusted is no longer pending; one they refused never counts', async () => {
    const search = vi.fn(async (_q: string, topic: string) => ({
      status: 'ok' as const,
      sources: topic === 'news' ? [] : [
        report('https://www.dubaiweek.ae/x', 'Snoopy Beats is back in the UAE for a beach festival'),
        report('https://www.sheerluxe.me/y', 'Snoopy Beats is back in the UAE this Halloween'),
      ],
    }))
    const trusted = await findTwoReputableSources([SNOOPY], { now: NOW, search, outlets: outlets({ workspaceTrust: new Map([['dubaiweek.ae', true]]) }) })
    expect(trusted.results.get('s')!.pending.map((p) => p.host)).toEqual(['sheerluxe.me'])
    const refused = await findTwoReputableSources([SNOOPY], { now: NOW, search, outlets: outlets({ workspaceTrust: new Map([['dubaiweek.ae', false]]) }) })
    expect(refused.results.get('s')).toMatchObject({ qualifies: false })
  })

  it('stays off for a story without `web` (the post-model gate\'s feed picks)', async () => {
    const search = vi.fn(async () => ({ status: 'ok' as const, sources: [report('https://www.dubaiweek.ae/x', 'Snoopy Beats is back in the UAE')] }))
    const { results } = await findTwoReputableSources([{ ...SNOOPY, web: false }], { now: NOW, search, outlets: outlets() })
    expect(search).toHaveBeenCalledTimes(1)
    expect(results.get('s')).toMatchObject({ qualifies: false, viaWeb: false })
  })
})

describe('the AI same-story check (A47 News, Salman Khan, 5 Oct)', () => {
  const SALMAN = { key: 'k', query: 'Salman khan is coming to dubai tomorrow', matchText: 'SALMAN KHAN IS COMING TO DUBAI TOMORROW!', web: true, posters: ['@gulfbuzz', '@lovindubai'] }
  const kt = report('https://www.khaleejtimes.com/lifestyle/salman-khan-dubai-beautyworld-middle-east-kenz-de-rasasi-launch', 'Salman Khan is coming to Dubai for Kenz De Rasasi launch at Beautyworld 2026')
  const pilot = report('https://gulfnews.com/entertainment/salman-khan-flydubai-pilot', 'Shah Rukh Khan and Salman Khan applaud flydubai pilot')

  it('a page the word matcher turned down is used when the model says it is the same event', async () => {
    const search = vi.fn(async () => ({ status: 'ok' as const, sources: [kt, pilot] }))
    const sameStory = vi.fn(async () => new Map([['k', new Set([0])]]))
    const { results } = await findTwoReputableSources([SALMAN], { now: NOW, search, outlets: outlets(), sameStory })
    // Khaleej Times is in the catalogue: a major outlet carries it alone.
    expect(results.get('k')).toMatchObject({ qualifies: true, viaWeb: false })
    expect(results.get('k')!.reports.map((r) => r.url)).toEqual([kt.url])
    // Both pages were put to the model; the pilot story was not accepted.
    expect(((sameStory.mock.calls as unknown as unknown[][])[0][0] as { results: unknown[] }[])[0].results).toHaveLength(2)
  })

  it('without the model\'s yes, the story is not carried', async () => {
    const search = vi.fn(async () => ({ status: 'ok' as const, sources: [kt, pilot] }))
    const { results } = await findTwoReputableSources([SALMAN], { now: NOW, search, outlets: outlets(), sameStory: async () => new Map() })
    expect(results.get('k')).toMatchObject({ qualifies: false })
  })

  it('a failing model call means no extra matches, never a thrown morning', async () => {
    const call = vi.fn(async () => { throw new Error('timeout') })
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const out = await aiSameStoryJudge({ call: call as never })([{ key: 'k', text: 'x', results: [{ title: 'y' }] }])
    expect(out.size).toBe(0)
  })
})

describe('helpers', () => {
  it('parses the answer, wrapped or bare, keeping only asked keys and in-range numbers', () => {
    const asked = new Map([['k', 2]])
    expect(parseSameStoryAnswer('{"matches":[{"post":"k","results":[1,9]},{"post":"z","results":[1]}]}', asked)?.get('k')).toEqual(new Set([0]))
    expect(parseSameStoryAnswer('[{"post":"k","results":[2]}]', asked)?.get('k')).toEqual(new Set([1]))
    expect(parseSameStoryAnswer('nope', asked)).toBeNull()
  })

  it('only asks about pages that share a distinctive word with the post', () => {
    expect(worthAsking('Salman Khan is coming to Dubai', { title: 'Salman Khan praises pilot' })).toBe(true)
    expect(worthAsking('Salman Khan is coming to Dubai', { title: 'Nobel prize for medicine announced in Dubai' })).toBe(false)
  })

  it('sponsored pages and the poster\'s own site are recognised', () => {
    expect(isSponsoredReport('https://lovin.co/dubai/en/sponsored/x/', 'x')).toBe(true)
    expect(isSponsoredReport('https://whatson.ae/2026/09/x/', 'Sponsored: a festival')).toBe(true)
    expect(isSponsoredReport('https://whatson.ae/2026/09/x/', 'A festival is coming')).toBe(false)
    expect(isPostersOwnSite('https://lovin.co/dubai/x', ['@lovindubai'])).toBe(true)
    expect(isPostersOwnSite('https://whatson.ae/x', ['@lovindubai'])).toBe(false)
    expect(isPostersOwnSite('https://www.timeoutdubai.com/x', ['@timeoutdubai'])).toBe(true)
  })
})

describe('the hold: shown, but held until the owner answers (Andre, 6 Oct)', () => {
  const item = (over: Record<string, unknown> = {}) => ({
    id: 'i1', kind: 'pick', decision: null, execution_status: 'pending', risk_flag: true, swapped_from_item_id: null, swapped_with_item_id: null, position: 1,
    material: { story_from: 'watch_list', via_web: true, pending_outlets: [{ host: 'whatson.ae', publisher: 'whatson.ae', url: 'https://whatson.ae/x' }] },
    ...over,
  }) as never

  it('is held on a person\'s Confirm as well as on silence', () => {
    for (const kind of ['human', 'silence'] as const) {
      const [decision] = decideConfirmation([item()], kind, 3, 'publish')
      expect(decision).toMatchObject({ target: 'held', heldReason: HELD_REASONS.outletTrustPending })
    }
  })

  it('a story with nothing pending is queued as before', () => {
    const [decision] = decideConfirmation([item({ material: { story_from: 'watch_list', via_web: true, pending_outlets: [] } })], 'human', 3, 'publish')
    expect(decision.target).toBe('queued')
    expect(hasPendingOutlets({ material: {} } as never)).toBe(false)
  })
})

describe('⚠ review 4: the two websites must report the same story as each other', () => {
  it('a roundup matched on its two halves by two different sites does not qualify', async () => {
    const roundup = { key: 'r', query: 'Today in Dubai', matchText: 'Today: a new Snoopy Beats beach festival in Fujairah and a Mina Creamery ice cream shop opens in Dubai', web: true, posters: ['@timeoutdubai'] }
    const search = vi.fn(async (_q: string, topic: string) => ({
      status: 'ok' as const,
      sources: topic === 'news' ? [] : [
        report('https://www.dubaiweek.ae/a', 'Snoopy Beats beach festival comes to Fujairah'),
        report('https://www.sheerluxe.me/b', 'Mina Creamery opens its first Dubai ice cream shop'),
      ],
    }))
    const { results } = await findTwoReputableSources([roundup], { now: NOW, search, outlets: outlets() })
    expect(results.get('r')).toMatchObject({ qualifies: false })
  })
})

describe('⚠ review round 2 C: a shared name alone never pairs two events', () => {
  it('two sites about two different things one person did do not qualify', async () => {
    const story = { key: 'm', query: 'Sheikh Mohammed', matchText: 'Sheikh Mohammed opens a new park and approves a housing plan', web: true, posters: ['@dubaimediaoffice'] }
    const search = vi.fn(async (_q: string, topic: string) => ({
      status: 'ok' as const,
      sources: topic === 'news' ? [] : [
        report('https://www.dubaiweek.ae/a', 'Sheikh Mohammed opens a new park in Al Barsha'),
        report('https://www.sheerluxe.me/b', 'Sheikh Mohammed approves a housing plan for citizens'),
      ],
    }))
    const { results } = await findTwoReputableSources([story], { now: NOW, search, outlets: outlets() })
    expect(results.get('m')).toMatchObject({ qualifies: false })
  })
})

describe('the second search engine (Andre, 6 Oct: Khaleej Times was not in the first engine at all)', () => {
  const SALMAN = { key: 'k', query: 'Salman Khan is coming to Dubai tomorrow', matchText: 'SALMAN KHAN IS COMING TO DUBAI TOMORROW!', web: true, posters: ['@gulfbuzz'] }
  // As the second engine returns it: no publish date.
  const kt = { ...report('https://www.khaleejtimes.com/lifestyle/salman-khan-dubai-beautyworld-middle-east-kenz-de-rasasi-launch', 'Salman Khan is coming to Dubai for Kenz De Rasasi launch at Beautyworld 2026'), published_date: undefined }
  const pilot = report('https://gulfnews.com/entertainment/salman-khan-flydubai-pilot', 'Shah Rukh Khan and Salman Khan applaud flydubai pilot')
  const firstEngine = vi.fn(async () => ({ status: 'ok' as const, sources: [pilot] }))

  it('finds the page the first engine never had, once the same-story judge confirms it', async () => {
    const secondSearch = vi.fn(async () => ({ status: 'ok' as const, sources: [kt] }))
    const sameStory = vi.fn(async (questions: readonly { results: readonly { title: string }[] }[]) =>
      new Map([['k', new Set([questions[0].results.findIndex((r) => r.title.includes('Beautyworld'))])]]))
    const { results } = await findTwoReputableSources([SALMAN], { now: NOW, search: firstEngine, secondSearch, outlets: outlets(), sameStory })
    expect(secondSearch).toHaveBeenCalledTimes(1)
    // Khaleej Times is in the catalogue: one major outlet carries it.
    expect(results.get('k')).toMatchObject({ qualifies: true, viaWeb: false })
    expect(results.get('k')!.reports.map((r) => r.url)).toEqual([kt.url])
    // The judge was told today's date, so an earlier visit is not taken for this one.
    expect((sameStory.mock.calls[0] as unknown[])[1]).toEqual({ today: '2026-10-05' })
  })

  it('⚠ an undated page from the second engine never counts on matching words alone', async () => {
    const lookalike = { ...kt, title: 'SALMAN KHAN IS COMING TO DUBAI TOMORROW!' }
    const secondSearch = vi.fn(async () => ({ status: 'ok' as const, sources: [lookalike] }))
    const sameStory = vi.fn(async () => new Map<string, Set<number>>())
    const { results } = await findTwoReputableSources([SALMAN], { now: NOW, search: firstEngine, secondSearch, outlets: outlets(), sameStory })
    expect(results.get('k')).toMatchObject({ qualifies: false })
    expect(((sameStory.mock.calls as unknown as unknown[][])[0][0] as { results: { title: string }[] }[])[0].results.map((r) => r.title)).toContain(lookalike.title)
  })

  it('is not searched without the judge, and its outage alone is not a failed search', async () => {
    const secondSearch = vi.fn(async () => ({ status: 'unavailable' as const, sources: null }))
    await findTwoReputableSources([SALMAN], { now: NOW, search: firstEngine, secondSearch, outlets: outlets() })
    expect(secondSearch).not.toHaveBeenCalled()
    const { results, failed } = await findTwoReputableSources([SALMAN], { now: NOW, search: firstEngine, secondSearch, outlets: outlets(), sameStory: async () => new Map() })
    expect(failed).toBe(0)
    expect(results.get('k')!.searchFailed).toBe(false)
  })

  it('⚠ the first engine down is still reported as down, even when the second carries the story', async () => {
    const down = vi.fn(async () => ({ status: 'unavailable' as const, sources: null }))
    const secondSearch = vi.fn(async () => ({ status: 'ok' as const, sources: [kt] }))
    const { results, failed } = await findTwoReputableSources([SALMAN], { now: NOW, search: down, secondSearch, outlets: outlets(), sameStory: async () => new Map([['k', new Set([0])]]) })
    expect(results.get('k')).toMatchObject({ qualifies: true, searchFailed: true })
    expect(failed).toBe(1)
  })

  it('the judge is shown each page\'s date or "date unknown", and its address', async () => {
    const call = vi.fn(async () => '{"matches": []}')
    await aiSameStoryJudge({ call: call as never })(
      [{ key: 'k', text: 'Salman Khan is coming to Dubai', results: [
        { title: 'A', url: 'https://www.khaleejtimes.com/lifestyle/a', publishedAt: null },
        { title: 'B', url: 'https://gulfnews.com/b', publishedAt: '2026-10-05T07:20:00.000Z' },
      ] }],
      { today: '2026-10-05' },
    )
    const prompt = (call.mock.calls[0] as unknown as string[])[1]
    expect(prompt).toContain('Today is 2026-10-05.')
    expect(prompt).toContain('1. [date unknown · https://www.khaleejtimes.com/lifestyle/a] A')
    expect(prompt).toContain('2. [dated 2026-10-05 · https://gulfnews.com/b] B')
  })

  it('a page the first engine dated after the morning does not return as the second engine\'s undated copy', async () => {
    const later = { ...pilot, url: 'https://gulfnews.com/later', title: 'Salman Khan Dubai later page', published_date: '2026-10-06T09:00:00.000Z' }
    const first = vi.fn(async () => ({ status: 'ok' as const, sources: [later] }))
    const secondSearch = vi.fn(async () => ({ status: 'ok' as const, sources: [{ ...later, published_date: undefined }] }))
    const sameStory = vi.fn(async () => new Map<string, Set<number>>())
    await findTwoReputableSources([SALMAN], { now: NOW, search: first, secondSearch, outlets: outlets(), sameStory })
    expect(sameStory).not.toHaveBeenCalled()
  })

  it('a page both engines found is asked about once, under either spelling', async () => {
    const both = vi.fn(async () => ({ status: 'ok' as const, sources: [pilot] }))
    const secondSearch = vi.fn(async () => ({ status: 'ok' as const, sources: [{ ...pilot, url: 'https://www.gulfnews.com/entertainment/salman-khan-flydubai-pilot/' }] }))
    const sameStory = vi.fn(async () => new Map<string, Set<number>>())
    await findTwoReputableSources([SALMAN], { now: NOW, search: both, secondSearch, outlets: outlets(), sameStory })
    expect(((sameStory.mock.calls as unknown as unknown[][])[0][0] as { results: unknown[] }[])[0].results).toHaveLength(1)
  })
})

describe('ENG-1071: which engine found each source', () => {
  const STORY = { key: 'k', query: 'Salman Khan is coming to Dubai tomorrow', matchText: 'SALMAN KHAN IS COMING TO DUBAI TOMORROW!', web: true, posters: ['@gulfbuzz'] }
  const kt = { ...report('https://www.khaleejtimes.com/lifestyle/salman-khan-dubai-beautyworld', 'Salman Khan is coming to Dubai for Kenz De Rasasi launch at Beautyworld 2026'), published_date: undefined }
  const gn = report('https://gulfnews.com/entertainment/salman-khan-coming-to-dubai-tomorrow', 'Salman Khan is coming to Dubai tomorrow')
  const confirmAll = vi.fn(async (questions: readonly { key: string; results: readonly unknown[] }[]) =>
    new Map(questions.map((q) => [q.key, new Set(q.results.map((_, i) => i))])))

  it('a page only the second engine returned is "exa"; one the first returned is "tavily"', async () => {
    const onlySecond = await findTwoReputableSources([STORY], {
      now: NOW, outlets: outlets(), sameStory: confirmAll,
      search: vi.fn(async () => ({ status: 'ok' as const, sources: [] })),
      secondSearch: vi.fn(async () => ({ status: 'ok' as const, sources: [kt] })),
    })
    expect(onlySecond.results.get('k')!.reports.map((r) => r.foundBy)).toEqual([['exa']])
    const onlyFirst = await findTwoReputableSources([STORY], {
      now: NOW, outlets: outlets(), sameStory: confirmAll,
      search: vi.fn(async () => ({ status: 'ok' as const, sources: [gn] })),
      secondSearch: vi.fn(async () => ({ status: 'ok' as const, sources: [] })),
    })
    expect(onlyFirst.results.get('k')!.reports.map((r) => r.foundBy)).toEqual([['tavily']])
  })

  it('a page both engines returned, under either spelling, is both', async () => {
    const { results } = await findTwoReputableSources([STORY], {
      now: NOW, outlets: outlets(), sameStory: confirmAll,
      search: vi.fn(async () => ({ status: 'ok' as const, sources: [gn] })),
      secondSearch: vi.fn(async () => ({ status: 'ok' as const, sources: [{ ...gn, url: `${gn.url.replace('https://', 'https://www.')}/?utm=x` }] })),
    })
    expect(results.get('k')!.reports[0].foundBy).toEqual(['tavily', 'exa'])
  })

  it('a report already in hand from the client\'s feed is "feed"', async () => {
    const { results } = await findTwoReputableSources([{ ...STORY, web: false, known: [{ url: gn.url, title: gn.title, publishedAt: gn.published_date }] }], {
      now: NOW, outlets: outlets(),
      search: vi.fn(async () => ({ status: 'ok' as const, sources: [] })),
    })
    expect(results.get('k')!.reports[0].foundBy).toEqual(['feed'])
  })
})

describe('ENG-1071: the plan item keeps the record', () => {
  it('the saved source format carries found_by rather than silently dropping it', async () => {
    const { planSourceSchema } = await import('../types')
    const parsed = planSourceSchema.parse({ title: 'T', url: 'https://www.khaleejtimes.com/x', found_by: ['tavily', 'exa'] })
    expect(parsed.found_by).toEqual(['tavily', 'exa'])
    expect(planSourceSchema.parse({ title: 'T', url: 'https://x.com/a' }).found_by).toBeUndefined()
  })
})

describe('ENG-1078: a brand\u2019s own websites are not two independent sources (Andre, 6 Oct)', () => {
  it('two sites of one owner count once: newsroom.porsche.com is a press room, iconsofporsche.com + porsche.com are one owner', async () => {
    const { sameOwner, distinctOwners, hardNoReason } = await import('../outlet-reputability')
    expect(hardNoReason('https://newsroom.porsche.com/en/2026/icons.html')).toBe('a company press room')
    expect(hardNoReason('https://press.emirates.com/release')).toBe('a company press room')
    expect(hardNoReason('https://gulfnews.com/uae/x')).toBeNull()
    expect(sameOwner('porsche.com', 'iconsofporsche.com')).toBe(true)
    expect(sameOwner('lovin.co', 'lovindubai.com')).toBe(true)
    // Short words never join two newsrooms.
    expect(sameOwner('gulfnews.com', 'arabnews.com')).toBe(false)
    expect(sameOwner('khaleejtimes.com', 'gulftimes.com')).toBe(false)
    // A newspaper word is not a brand (production's reputable list, 6 Oct).
    expect(sameOwner('today.com', 'gulftoday.ae')).toBe(false)
    expect(sameOwner('today.com', 'indiatoday.in')).toBe(false)
    expect(distinctOwners(['porsche.com', 'iconsofporsche.com', 'gulfnews.com'])).toBe(2)
    // Review, 6 Oct: different papers that share a word, a newspaper named Newsroom, and order.
    expect(sameOwner('thestar.com.my', 'thestar.com')).toBe(false)
    expect(sameOwner('people.com', 'people.cn')).toBe(false)
    expect(sameOwner('aljazeera.com', 'aljazeera.net')).toBe(true)
    expect(sameOwner('thenationalnews.com', 'nation.com.pk')).toBe(false)
    expect(sameOwner('economist.com', 'gulfeconomist.ae')).toBe(false)
    expect(sameOwner('metro.co.uk', 'hmetro.com.my')).toBe(false)
    expect(sameOwner('thenews.com.pk', 'thenewsminute.com')).toBe(false)
    expect(sameOwner('dubai.ae', 'timeoutdubai.com')).toBe(false)
    expect(hardNoReason('https://www.newsroom.co.nz/story')).toBeNull()
    expect(distinctOwners(['lovindubai.com', 'lovin.co', 'lovindubaiextra.com'])).toBe(distinctOwners(['lovin.co', 'lovindubaiextra.com', 'lovindubai.com']))
  })

  it('the Porsche festival does not qualify on two websites', async () => {
    const story = { key: 'p', query: 'Icons of Porsche festival tickets Dubai', matchText: 'Icons of Porsche festival tickets now on sale in Dubai', web: true, posters: ['@lovindubai'] }
    const search = vi.fn(async (_q: string, topic: string) => ({
      status: 'ok' as const,
      sources: topic === 'news' ? [] : [
        report('https://www.iconsofporsche.com/dubai-2026', 'Icons of Porsche festival tickets now on sale in Dubai'),
        report('https://www.porsche.com/middle-east/icons-dubai', 'Icons of Porsche festival tickets now on sale in Dubai'),
      ],
    }))
    const { results } = await findTwoReputableSources([story], { now: NOW, search, outlets: outlets() })
    expect(results.get('p')).toMatchObject({ qualifies: false, viaWeb: false })
  })
})

describe('ENG-1216: the subject’s or organiser’s own site is not an independent website', () => {
  // A47 News backup e26bcc04 (9 Oct) — exactly the two sources it qualified on.
  const AHK = 'https://vae.ahk.de/en/events-folder/events-2026/ahk-oktoberfest-2026'
  const TIMEOUT = 'https://www.timeoutdubai.com/things-to-do/dubais-biggest-oktoberfest-is-returning-this-october'
  const HEADLINE = 'AHK Oktoberfest returns to Grand Hyatt Dubai this weekend'

  it('names the organiser’s own site, and leaves independent outlets alone', async () => {
    const { isSubjectsOwnSite } = await import('../outlet-reputability')
    expect(isSubjectsOwnSite(AHK, HEADLINE)).toBe(true)
    expect(isSubjectsOwnSite("https://artdubai.ae/fair", 'Art Dubai 2026 opens at Madinat Jumeirah')).toBe(true)
    expect(isSubjectsOwnSite('https://www.gitex.com/news', "GITEX's biggest edition opens Monday")).toBe(true)
    // Independent outlets that merely cover the event.
    expect(isSubjectsOwnSite(TIMEOUT, HEADLINE)).toBe(false)
    expect(isSubjectsOwnSite('https://www.whatson.ae/x', HEADLINE)).toBe(false)
    // ⚠ false positives the rule must never make.
    expect(isSubjectsOwnSite('https://time.com/x', 'For the first time, Dubai opens a night beach')).toBe(false)
    expect(isSubjectsOwnSite('https://time.com/x', 'First Time Buyers Rush To Dubai Marina')).toBe(false)
    expect(isSubjectsOwnSite('https://www.theverge.com/x', 'Dubai startup on The Verge of a record raise')).toBe(false)
    expect(isSubjectsOwnSite('https://www.dubai.ae/x', 'Dubai opens a new beach')).toBe(false)
    expect(isSubjectsOwnSite('https://www.gulfnews.com/x', 'Gulf News readers pick the best brunch')).toBe(true)
    expect(isSubjectsOwnSite('https://www.gulfnews.com/x', 'Best brunch in Dubai, picked by readers')).toBe(false)
    // Review: the tail of a longer name is not a name of its own.
    expect(isSubjectsOwnSite('https://www.designweek.co.uk/x', 'Dubai Design Week 2026 opens')).toBe(false)
    expect(isSubjectsOwnSite('https://lovin.co/dubai/x', "We're Lovin' This New Beach Club")).toBe(false)
    expect(isSubjectsOwnSite(AHK, 'The AHK Oktoberfest returns')).toBe(true)
    expect(isSubjectsOwnSite(AHK, 'Dubai: AHK Oktoberfest returns')).toBe(true)
    // A lower-case word is not a name: "ahk" in running text proves nothing.
    expect(isSubjectsOwnSite(AHK, 'an ahk sound at the oktoberfest')).toBe(false)
  })

  it('the AHK Oktoberfest does not qualify on two websites when the post names AHK', async () => {
    const story = { key: 'o', query: 'AHK Oktoberfest Dubai', matchText: 'AHK Oktoberfest is back at Grand Hyatt Dubai this weekend', web: true, posters: ['@gulfbuzz'] }
    const search = vi.fn(async (_q: string, topic: string) => ({
      status: 'ok' as const,
      sources: topic === 'news' ? [] : [
        report(AHK, 'Oktoberfest is back at Grand Hyatt Dubai this weekend with Bavarian beer tents'),
        report(TIMEOUT, 'Oktoberfest is back at Grand Hyatt Dubai this weekend with Bavarian food'),
      ],
    }))
    const { results } = await findTwoReputableSources([story], { now: NOW, search, outlets: outlets() })
    expect(results.get('o')).toMatchObject({ qualifies: false, viaWeb: false })
    // The same two pages for a post that does not name the organiser still qualify (the gate then
    // checks the plan item's headline).
    const unnamed = await findTwoReputableSources(
      [{ ...story, matchText: 'Oktoberfest is back at Grand Hyatt Dubai this weekend' }],
      { now: NOW, search, outlets: outlets() },
    )
    expect(unnamed.results.get('o')).toMatchObject({ qualifies: true, viaWeb: true })
  })

  it('the post-model gate passes over a two-website item whose second site is the subject’s own', async () => {
    const { enforceTwoSources, ONE_OUTLET_REASON } = await import('../two-source-gate')
    const item = (headline: string, urls: string[]) => ({
      headline,
      angle: null,
      bucket: 'daily_brief' as const,
      format: 'carousel' as const,
      slide_count: 6,
      slot_time: '13:00',
      sources: urls.map((url) => ({ title: headline, url, publisher: null, published_at: null, feed_article_id: null })),
      reason: 'r',
      scores: null,
      risk_flag: false,
      risk_note: null,
      material: { story_from: 'watch_list', via_web: true, watch_list: { accounts: ['@gulfbuzz'], first_by: '@gulfbuzz', top_engagement: 521, post_url: null } },
      rejection_gate: null,
      rejection_reason: null,
    })
    const search = vi.fn(async () => ({ status: 'ok' as const, sources: [] }))
    const run = (headline: string, urls: string[]) => enforceTwoSources(
      { picks: [item(headline, urls)], backups: [], rejected: [], parked: [], thinDay: false, thinDayReason: null, notes: [] } as never,
      { candidates: [] },
      { now: NOW, search, outlets: outlets() },
    )
    const held = await run(HEADLINE, [AHK, TIMEOUT])
    expect(held.plan.picks).toHaveLength(0)
    expect(held.plan.rejected[0]).toMatchObject({ rejection_gate: 'G2', rejection_reason: ONE_OUTLET_REASON })
    // Two independent websites still carry it, exactly as before.
    const kept = await run('Oktoberfest returns to Grand Hyatt Dubai this weekend', [TIMEOUT, 'https://www.whatson.ae/oktoberfest'])
    expect(kept.plan.picks).toHaveLength(1)
  })
})
