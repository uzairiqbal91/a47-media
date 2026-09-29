/**
 * ENG-890 follow-up — background topics: every part of the ask in ONE article.
 *
 * Staging run ffaf47da ("Top Glove — its origin story and its business outlook"): the agent's
 * combined topic ("…founding history annual report financial results production capacity and
 * business outlook") kept one source whose excerpt window was the references section, then a second
 * research call on the latest results REPLACED that article, and the carousel had no origin story.
 * A background part is searched and judged on its own, with no date window, and its survivors join
 * the main search's through the ONE `selectCitedSurvivors` cut. Same mocking as `research-topic.test.ts`.
 */
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

vi.mock('@/lib/ai', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/ai')>()
  return { ...actual, callOpenRouter: vi.fn() }
})
vi.mock('@/lib/ai/read-operator-url', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/ai/read-operator-url')>()
  return { ...actual, readOperatorUrls: vi.fn(async () => []) }
})
vi.mock('@/lib/ai/verify-sources', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/ai/verify-sources')>()
  return { ...actual, verifySources: vi.fn() }
})
vi.mock('@/lib/ai/source-quality', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/ai/source-quality')>()
  return { ...actual, judgeSourceRelevance: vi.fn() }
})
vi.mock('@/lib/ai/embeddings', () => ({
  generateEmbedding: vi.fn(async () => new Array(1536).fill(0.01)),
  generateEmbeddings: vi.fn(async (texts: string[]) => texts.map(() => new Array(1536).fill(0.01))),
}))
vi.mock('@/lib/ai/research-cache', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/ai/research-cache')>()
  return { ...actual, findReusableResearch: vi.fn(async () => null) }
})

import {
  anchorBackgroundTopics,
  anchorSubjects,
  containsWords,
  interleaveSearchedSurvivors,
  normalizeBackgroundTopics,
  researchTopicToArticle,
  searchSlotShares,
  MAX_BACKGROUND_TOPICS,
  type WebSource,
} from '@/lib/ai/research-topic'
import {
  verifySources,
  MAX_BATCH_BYTES,
  type VerifiedSource,
  type VerifySourcesResult,
} from '@/lib/ai/verify-sources'
import { judgeSourceRelevance } from '@/lib/ai/source-quality'
import { recordResearchThinness } from '@/lib/agent/widen-guard'
import { readOperatorUrls } from '@/lib/ai/read-operator-url'
import { findReusableResearch } from '@/lib/ai/research-cache'
import { generateEmbedding } from '@/lib/ai/embeddings'
import { callOpenRouter } from '@/lib/ai'
import { MAX_BACKGROUND_TOPICS as SCHEMA_MAX } from '@/lib/agent/research-source-limits'
import { getAgentToolRegistration } from '@/lib/agent/tool-registry'

const MAIN = 'Top Glove latest results and business outlook'
const ORIGIN = 'Top Glove founding history and origin story'

const RESULTS_PAGES = [
  { title: 'Top Glove 3Q net profit more than doubles', url: 'https://theedgemalaysia.com/node/807364', content: 'Top Glove net profit rose 133.1%.', published_date: '2026-06-18' },
  { title: 'Top Glove most active on stronger FY25 earnings', url: 'https://www.thestar.com.my/business/top-glove-fy25', content: 'FY25 net profit RM109.07 million.', published_date: '2025-10-10' },
  { title: 'Top Glove shares rise after results', url: 'https://www.nst.com.my/business/top-glove-shares', content: 'Shares rose after the results.', published_date: '2026-06-19' },
]
const ORIGIN_PAGES = [
  { title: 'Top Glove - Wikipedia', url: 'https://en.wikipedia.org/wiki/Top_Glove', content: 'Founded in 1991 by Lim Wee Chai in Klang with one production line.' },
  { title: 'How Lim Wee Chai built the world’s largest glove maker', url: 'https://www.theedgemalaysia.com/lim-wee-chai-profile', content: 'Lim started Top Glove with RM180,000.' },
]

function survivor(candidate: WebSource): VerifiedSource {
  return {
    candidate,
    finalUrl: candidate.url,
    excerpt: `verified excerpt for ${candidate.title}`,
    excerptHash: `hash-${candidate.title}`,
    excerptVersion: 2,
    score: 8,
    headSlice: `verified excerpt for ${candidate.title}`,
  }
}

const TAVILY = 'https://api.tavily.com/search'

/**
 * Tavily answers by QUERY, so each parallel search gets its own pages whatever order they run in.
 * Anything else (the source-image backfill) is answered with a miss.
 */
type TavilyPage = { title: string; url: string; content: string; published_date?: string }

type FakeResponse = { ok: boolean; status?: number; json: () => Promise<unknown>; text?: () => Promise<string> }

function tavilyByQuery(pages: Record<string, readonly TavilyPage[]>) {
  return vi.fn(async (url: string, init?: { body?: string }): Promise<FakeResponse> => {
    if (url !== TAVILY || !init?.body) return { ok: false, status: 404, json: async () => ({}), text: async () => '' }
    const body = JSON.parse(init.body) as { query: string }
    return { ok: true, json: async () => ({ results: pages[body.query] ?? [] }) }
  })
}

const tavilyBodies = (fetchMock: ReturnType<typeof tavilyByQuery>) => fetchMock.mock.calls
  .filter((call) => call[0] === TAVILY)
  .map((call) => JSON.parse(String(call[1]?.body)) as { query: string; topic: string })

function serviceClient(capture: { insert?: Record<string, unknown> }) {
  return {
    from() {
      return {
        insert(payload: Record<string, unknown>) {
          capture.insert = payload
          return Promise.resolve({ error: null })
        },
        select() { return this },
        eq() { return this },
        in() { return Promise.resolve({ data: [], error: null }) },
        maybeSingle() { return Promise.resolve({ data: null, error: null }) },
        update() { return { eq: () => Promise.resolve({ error: null }) } },
      }
    },
  } as unknown as SupabaseClient
}

const SYNTH = `# Top Glove: record quarter, and the glove maker Lim Wee Chai started in 1991

## Overview
Top Glove's third-quarter profit more than doubled; the company Lim Wee Chai founded in Klang in 1991 is now the world's largest glove maker.

## Origins
Founded in 1991 with one production line.`

const deadlineAt = () => Date.now() + 120_000

beforeEach(() => {
  vi.clearAllMocks()
  process.env.TAVILY_API_KEY = 'tvly-test'
  vi.mocked(verifySources).mockImplementation(async ({ candidates }): Promise<VerifySourcesResult> => ({
    verified: candidates.map((candidate) => survivor(candidate)),
    rejected: [],
    outage: false,
  }))
  vi.mocked(judgeSourceRelevance).mockResolvedValue({ verdict: 'on_topic', score: 9 })
  vi.mocked(callOpenRouter).mockReset()
  vi.mocked(callOpenRouter).mockResolvedValue(SYNTH)
})
afterEach(() => {
  delete process.env.TAVILY_API_KEY
  vi.unstubAllGlobals()
})

/** What the searches were asked, in order: the Grok fallback and the synthesis are told apart by prompt. */
function synthOrGrok(grok: () => Promise<string>) {
  vi.mocked(callOpenRouter).mockImplementation(async (system: string) => (
    String(system).includes('research synthesis specialist') ? SYNTH : await grok()
  ))
}

const run = (over: Partial<Parameters<typeof researchTopicToArticle>[0]> = {}, cap: { insert?: Record<string, unknown> } = {}) =>
  researchTopicToArticle({
    deadlineAt: deadlineAt(),
    topic: MAIN,
    backgroundTopics: [ORIGIN],
    posture: 'current_news',
    userId: 'u',
    serviceClient: serviceClient(cap),
    ...over,
  })

/** `count` operator links, read and pinned. */
function pasted(count: number, title = (url: string) => `Top Glove story ${url}`) {
  const urls = Array.from({ length: count }, (_, index) => `https://example.com/story-${index}`)
  vi.mocked(readOperatorUrls).mockResolvedValueOnce(urls.map((url) => ({
    ok: true as const,
    url,
    source: survivor({ title: title(url), url, source_name: 'example.com' }),
    thin: false,
    excerptChars: 40,
    outboundLinks: [],
  })) as never)
  return urls
}

const judgedTopics = () => vi.mocked(verifySources).mock.calls.map((call) => call[0].topic)

describe('a background topic is researched on its own, into the same article', () => {
  it('its own query, judged against itself, unwindowed — and one cited set that carries every part', async () => {
    const fetchMock = tavilyByQuery({ [MAIN]: RESULTS_PAGES, [ORIGIN]: ORIGIN_PAGES })
    vi.stubGlobal('fetch', fetchMock)
    const cap: { insert?: Record<string, unknown> } = {}

    const result = await run({}, cap)

    expect(result.ok).toBe(true)
    if (!result.ok) return
    // One search per part. The background part searches the dateless index even on a news call.
    const bodies = tavilyBodies(fetchMock)
    expect(bodies.find((body) => body.query === MAIN)?.topic).toBe('news')
    expect(bodies.find((body) => body.query === ORIGIN)?.topic).toBe('general')
    // Each part's pages are judged against THAT part, so its excerpt window is its own.
    const judged = vi.mocked(verifySources).mock.calls.map((call) => [call[0].topic, call[0].candidates.map((c) => c.url)])
    expect(judged).toContainEqual([ORIGIN, ORIGIN_PAGES.map((page) => page.url)])
    expect(judged.find(([topic]) => topic === MAIN)?.[1]).not.toContain(ORIGIN_PAGES[0].url)
    // ONE cut, a share for every part: the cited set interleaves the two searches.
    const urls = result.article.sources.map((source) => source.url)
    expect(urls).toHaveLength(5)
    expect(urls).toEqual(expect.arrayContaining(ORIGIN_PAGES.map((page) => page.url)))
    expect(urls.slice(0, 2).some((url) => ORIGIN_PAGES.some((page) => page.url === url))).toBe(true)
    // The writer, the stored sources and the claim gate read the same set: what was persisted IS it.
    expect((cap.insert!.sources as Array<{ url: string }>).map((source) => source.url)).toEqual(urls)
    // Round 1, finding 2 — the protected topic is the MAIN topic; the background parts are recorded apart.
    expect(cap.insert!.search_keyword).toBe(MAIN)
    const recency = cap.insert!.research_recency as { background?: Array<{ topic: string }> }
    expect(recency.background?.map((part) => part.topic)).toEqual([ORIGIN])
    // Round 2, finding 13 — and on the article's content field, which the deck may read.
    expect(cap.insert!.article_detail_json).toEqual({ background_topics: [ORIGIN] })
    // The synthesis is told to cover the background, in its prompt and in its input.
    const [system, input] = vi.mocked(callOpenRouter).mock.calls.at(-1)!
    expect(String(system)).toContain('BACKGROUND THE ARTICLE MUST ALSO COVER')
    expect(String(system)).toContain(`- ${ORIGIN}`)
    expect(String(input)).toContain(`Background the article must also cover: ${ORIGIN}`)
    // A composite article is never a reuse candidate, and no cached one is served for it.
    expect(cap.insert!.research_cacheable).toBe(false)
    expect(cap.insert!.research_topic_embedding).toBeNull()
    expect(findReusableResearch).not.toHaveBeenCalled()
  })

  it('round 1, finding 2 — an evergreen call keeps the MAIN topic as its exact title', async () => {
    vi.stubGlobal('fetch', tavilyByQuery({ [MAIN]: RESULTS_PAGES, [ORIGIN]: ORIGIN_PAGES }))
    const cap: { insert?: Record<string, unknown> } = {}
    const result = await run({ posture: 'evergreen' }, cap)
    expect(result.ok).toBe(true)
    expect(cap.insert!.title).toBe(MAIN)
    expect(cap.insert!.search_keyword).toBe(MAIN)
  })

  it('round 2, finding 1 — the main search runs FIRST on the one budget at full size; the parts draw what it left', async () => {
    vi.stubGlobal('fetch', tavilyByQuery({ [MAIN]: RESULTS_PAGES, [ORIGIN]: ORIGIN_PAGES }))
    await run()
    const calls = vi.mocked(verifySources).mock.calls
    expect(calls[0][0].topic).toBe(MAIN)
    // ONE budget object for the whole call, never a share: the main search sees all of it.
    const budgets = new Set(calls.map((call) => call[0].budget))
    expect(budgets.size).toBe(1)
    expect([...budgets][0]).toMatchObject({ used: expect.any(Number) })
    expect(([...budgets][0] as unknown as Record<string, unknown>).cap).toBeUndefined()
  })

  it('round 2 finding 1 + round 3 finding 7 — two parts and a pasted link on the one budget: parts the main search leaves no bytes for are listed as not researched, and the paid main research is KEPT', async () => {
    const urls = pasted(1)
    const second = 'Top Glove labour record and worker housing'
    // With a pasted link the main search's query is the corroboration query: every other query gets the results.
    const parts = tavilyByQuery({ [ORIGIN]: ORIGIN_PAGES, [second]: [ORIGIN_PAGES[1]] })
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: { body?: string }): Promise<FakeResponse> => {
      const query = url === TAVILY && init?.body ? (JSON.parse(init.body) as { query: string }).query : ''
      return query && query !== ORIGIN && query !== second
        ? { ok: true, json: async () => ({ results: RESULTS_PAGES }) }
        : parts(url, init)
    }))
    // The main search spends the whole budget; the parts find nothing left to fetch with.
    vi.mocked(verifySources).mockImplementation(async ({ candidates, topic, budget }): Promise<VerifySourcesResult> => {
      // The main search is judged against the pasted page's subject; the parts against themselves.
      if (topic !== ORIGIN && topic !== second && budget) budget.used = MAX_BATCH_BYTES
      return { verified: candidates.map((candidate) => survivor(candidate)), rejected: [], outage: false }
    })
    const cap: { insert?: Record<string, unknown> } = {}
    const result = await run({ sourceUrls: urls, backgroundTopics: [ORIGIN, second] }, cap)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    // Each part with its OWN reason; no futile retry is suggested.
    expect(result.article.background_not_researched).toEqual([
      { part: ORIGIN, reason: 'out_of_time' },
      { part: second, reason: 'out_of_time' },
    ])
    // The parts never got to verify: the budget stop came first. The article is the main research.
    expect(judgedTopics()).toHaveLength(1)
    expect(judgedTopics()).not.toContain(ORIGIN)
    expect(result.article.sources.map((source) => source.url)).toEqual(expect.arrayContaining([...urls, RESULTS_PAGES[0].url]))
    // Nothing claims the parts: not the synthesis, not the article's recorded background.
    const [system] = vi.mocked(callOpenRouter).mock.calls.at(-1)!
    expect(String(system)).not.toContain('BACKGROUND THE ARTICLE MUST ALSO COVER')
    expect(cap.insert!.article_detail_json).toBeUndefined()
  })

  it('round 3, finding 7 — each part keeps its own reason: a nothing-found part fails for itself, and an out-of-time one is named beside it', async () => {
    const second = 'Top Glove labour record and worker housing'
    vi.stubGlobal('fetch', tavilyByQuery({ [MAIN]: RESULTS_PAGES, [ORIGIN]: ORIGIN_PAGES, [second]: [ORIGIN_PAGES[1]] }))
    synthOrGrok(async () => '[]')
    vi.mocked(verifySources).mockImplementation(async ({ candidates, topic, budget }): Promise<VerifySourcesResult> => {
      // The origin part is judged and rejected (a real finding) and spends the rest of the budget,
      // so the second part never gets to verify.
      if (topic === ORIGIN) {
        if (budget) budget.used = MAX_BATCH_BYTES
        return { verified: [], rejected: candidates.map((c) => ({ url: c.url, finalUrl: c.url, reason: 'off_topic' as const, httpStatus: 200 })), outage: false }
      }
      return { verified: candidates.map((candidate) => survivor(candidate)), rejected: [], outage: false }
    })
    const result = await run({ backgroundTopics: [ORIGIN, second] })
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.reason).toBe('background_uncovered')
    expect(result.error).toContain(`Research found no verified source for this background part of the request: "${ORIGIN}"`)
    expect(result.error).toContain(`"${second}" could not be researched in time`)
    expect(judgedTopics()).not.toContain(second)
  })

  it('round 3, finding 2 — four pasted X posts and a part: the corroboration search still runs, and no background page can stand in for it', async () => {
    const urls = pasted(4, (url) => `post ${url}`).map((url) => url)
    // The pasted posts are all social (x.com), so only the corroboration search may corroborate them.
    vi.mocked(readOperatorUrls).mockReset()
    const posts = Array.from({ length: 4 }, (_, index) => `https://x.com/topglove/status/${index + 1}`)
    vi.mocked(readOperatorUrls).mockResolvedValueOnce(posts.map((url) => ({
      ok: true as const, url, source: survivor({ title: `post ${url}`, url, source_name: 'x.com' }),
      thin: false, excerptChars: 40, outboundLinks: [],
    })) as never)
    expect(urls).toHaveLength(4)
    const fetchMock = tavilyByQuery({ [ORIGIN]: ORIGIN_PAGES })
    vi.stubGlobal('fetch', fetchMock)
    synthOrGrok(async () => '[]')
    const result = await run({ sourceUrls: posts })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    // The corroboration search ran (its query is not the part's) …
    expect(tavilyBodies(fetchMock).some((body) => body.query !== ORIGIN)).toBe(true)
    // … found nothing independent, so no background was added and the piece stays unverified.
    expect(result.article.sources.map((source) => source.url)).toEqual(posts)
    expect(result.article.unverified_reason).toBe('social_only')
    expect(result.article.background_not_researched?.map((entry) => entry.part)).toEqual([ORIGIN])
  })

  it('round 3, finding 2 — three pasted X posts, a part with a page and a silent corroboration search: the part\'s page is never added as corroboration', async () => {
    const posts = Array.from({ length: 3 }, (_, index) => `https://x.com/topglove/status/${index + 1}`)
    vi.mocked(readOperatorUrls).mockResolvedValueOnce(posts.map((url) => ({
      ok: true as const, url, source: survivor({ title: `post ${url}`, url, source_name: 'x.com' }),
      thin: false, excerptChars: 40, outboundLinks: [],
    })) as never)
    const fetchMock = tavilyByQuery({ [ORIGIN]: ORIGIN_PAGES })
    vi.stubGlobal('fetch', fetchMock)
    synthOrGrok(async () => '[]')
    const result = await run({ sourceUrls: posts })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.article.sources.map((source) => source.url)).toEqual(posts)
    expect(result.article.unverified_reason).toBe('social_only')
    expect(result.article.background_not_researched).toEqual([{ part: ORIGIN, reason: 'uncorroborated_social' }])
    // The part was never even searched.
    expect(tavilyBodies(fetchMock).map((body) => body.query)).not.toContain(ORIGIN)
  })

  it('round 2, finding 12 — three pasted links and two parts: the weave gives the main search no slot, so it never runs', async () => {
    const urls = pasted(3)
    const second = 'Top Glove labour record and worker housing'
    const fetchMock = tavilyByQuery({ [MAIN]: RESULTS_PAGES, [ORIGIN]: [ORIGIN_PAGES[0]], [second]: [ORIGIN_PAGES[1]] })
    vi.stubGlobal('fetch', fetchMock)
    const result = await run({ sourceUrls: urls, backgroundTopics: [ORIGIN, second] })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(tavilyBodies(fetchMock).map((body) => body.query)).not.toContain(MAIN)
    expect(judgedTopics().sort()).toEqual([ORIGIN, second].sort())
    expect(result.article.sources.map((source) => source.url)).toEqual(expect.arrayContaining([...urls, ORIGIN_PAGES[0].url, ORIGIN_PAGES[1].url]))
    expect(result.article.search_fill_target).toBe(0)
  })

  it('round 1, finding 10 — the main search is sized to its share: the report\'s fill target is 3, not 5', async () => {
    vi.stubGlobal('fetch', tavilyByQuery({ [MAIN]: RESULTS_PAGES, [ORIGIN]: ORIGIN_PAGES }))
    const result = await run()
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.article.search_fill_target).toBe(3)
  })

  it('round 1, finding 4 — a background part\'s drops and refill never reach the MAIN search\'s report', async () => {
    vi.stubGlobal('fetch', tavilyByQuery({ [MAIN]: RESULTS_PAGES, [ORIGIN]: ORIGIN_PAGES }))
    vi.mocked(judgeSourceRelevance).mockImplementation(async ({ excerpt }) => (
      excerpt.includes(ORIGIN_PAGES[1].title) ? { verdict: 'off_topic', score: 1 } : { verdict: 'on_topic', score: 9 }
    ))
    const cap: { insert?: Record<string, unknown> } = {}
    const result = await run({}, cap)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.article.source_quality).toMatchObject({ dropped_count: 0, refill_ran: false, refill_skipped_no_budget: false })
    expect(result.article.source_quality.final_searched_count).toBe(RESULTS_PAGES.length)
    const recency = cap.insert!.research_recency as { dropped: unknown[]; background: Array<{ dropped: unknown[] }> }
    expect(recency.dropped).toEqual([])
    expect(recency.background[0].dropped).toHaveLength(1)
    const turn = { thinSearchSeen: false } as { thinSearchSeen?: boolean }
    recordResearchThinness(turn as never, { ok: true, recency: result.article.recency, sourceQuality: result.article.source_quality })
    expect(turn.thinSearchSeen).toBe(false)
  })

  it('round 1, finding 3 — a part whose search found NO candidates is "nothing found" for that part, not a 503', async () => {
    vi.stubGlobal('fetch', tavilyByQuery({ [MAIN]: RESULTS_PAGES, [ORIGIN]: [] }))
    synthOrGrok(async () => '[]')
    const cap: { insert?: Record<string, unknown> } = {}
    const result = await run({}, cap)
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.reason).toBe('background_uncovered')
    expect(result.status).toBe(422)
    expect(result.error).toContain(`"${ORIGIN}"`)
    expect(result.error).toContain('reworded in `background_topics`')
    expect(cap.insert).toBeUndefined()
  })

  it('round 1, finding 3 — a part whose search reached no provider at all is the retryable outage', async () => {
    const tavily = tavilyByQuery({ [MAIN]: RESULTS_PAGES })
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: { body?: string }): Promise<FakeResponse> => (
      url === TAVILY && init?.body && JSON.parse(init.body).query === ORIGIN
        ? { ok: false, status: 503, json: async () => ({}), text: async () => '' }
        : tavily(url, init)
    )))
    synthOrGrok(async () => { throw new Error('grok down') })
    const result = await run()
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.reason).toBe('backend_unavailable')
  })

  it('round 2, finding 7 — a part whose JUDGE was down (the degenerate-batch canary, no verdict) is the retryable outage too', async () => {
    vi.stubGlobal('fetch', tavilyByQuery({ [MAIN]: RESULTS_PAGES, [ORIGIN]: ORIGIN_PAGES }))
    vi.mocked(verifySources).mockImplementation(async ({ candidates, topic }): Promise<VerifySourcesResult> => (
      topic === ORIGIN
        ? { verified: [], rejected: candidates.map((c) => ({ url: c.url, finalUrl: c.url, reason: 'judge_failed' as const, httpStatus: 200 })), outage: true }
        : { verified: candidates.map((candidate) => survivor(candidate)), rejected: [], outage: false }
    ))
    synthOrGrok(async () => '[]')
    const result = await run()
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.reason).toBe('backend_unavailable')
    expect(result.status).toBe(503)
  })

  it('round 1, findings 3 and 4 — a part with nothing verifiable has its own code, which never marks the turn thin', async () => {
    vi.stubGlobal('fetch', tavilyByQuery({ [MAIN]: RESULTS_PAGES, [ORIGIN]: ORIGIN_PAGES }))
    vi.mocked(verifySources).mockImplementation(async ({ candidates, topic }): Promise<VerifySourcesResult> => (
      topic === ORIGIN
        ? { verified: [], rejected: candidates.map((c) => ({ url: c.url, finalUrl: c.url, reason: 'off_topic' as const, httpStatus: 200 })), outage: false }
        : { verified: candidates.map((candidate) => survivor(candidate)), rejected: [], outage: false }
    ))
    synthOrGrok(async () => '[]')
    const result = await run({ posture: 'evergreen' })
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.reason).toBe('background_uncovered')
    expect(result.error).toContain(`"${ORIGIN}"`)
    const turn = { thinSearchSeen: false } as { thinSearchSeen?: boolean }
    recordResearchThinness(turn as never, { ok: false, reason: result.reason })
    expect(turn.thinSearchSeen).toBe(false)
  })

  it('round 1, finding 12 — a part whose only page the cut drops (no title) is uncovered, not silently gone', async () => {
    const untitled = [{ title: '', url: 'https://example.org/top-glove-founding', content: 'Founded in 1991.' }]
    vi.stubGlobal('fetch', tavilyByQuery({ [MAIN]: RESULTS_PAGES, [ORIGIN]: untitled }))
    vi.mocked(verifySources).mockImplementation(async ({ candidates }): Promise<VerifySourcesResult> => ({
      verified: candidates.map((candidate) => survivor({ ...candidate, title: candidate.url.includes('founding') ? '' : candidate.title })),
      rejected: [],
      outage: false,
    }))
    const result = await run()
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.reason).toBe('background_uncovered')
  })

  it('round 2, finding 5 — a page both searches found covers BOTH, whichever reached it first (the shared-Wikipedia case)', async () => {
    // The main search ranks Wikipedia first (evergreen keeps it), the part's only page is the same Wikipedia.
    vi.stubGlobal('fetch', tavilyByQuery({ [MAIN]: [ORIGIN_PAGES[0], ...RESULTS_PAGES], [ORIGIN]: [ORIGIN_PAGES[0]] }))
    const result = await run({ posture: 'evergreen' })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.article.sources.map((source) => source.url)).toContain(ORIGIN_PAGES[0].url)
  })

  it('round 2, finding 5 — so does a pasted link the part also found', async () => {
    const wiki = ORIGIN_PAGES[0].url
    vi.mocked(readOperatorUrls).mockResolvedValueOnce([{
      ok: true as const,
      url: wiki,
      source: survivor({ title: 'Top Glove - Wikipedia', url: wiki, source_name: 'en.wikipedia.org' }),
      thin: false,
      excerptChars: 40,
      outboundLinks: [],
    }] as never)
    vi.stubGlobal('fetch', tavilyByQuery({ [MAIN]: RESULTS_PAGES, [ORIGIN]: [ORIGIN_PAGES[0]] }))
    const result = await run({ sourceUrls: [wiki] })
    expect(result.ok).toBe(true)
  })

  it('round 1, finding 9 — a part with no name in it is anchored to the topic\'s subject, in its query and its judge', async () => {
    const anchored = 'Top Glove founding history and origin story'
    const fetchMock = tavilyByQuery({ [MAIN]: RESULTS_PAGES, [anchored]: ORIGIN_PAGES })
    vi.stubGlobal('fetch', fetchMock)
    const result = await run({ backgroundTopics: ['founding history and origin story'] })
    expect(result.ok).toBe(true)
    expect(tavilyBodies(fetchMock).map((body) => body.query)).toContain(anchored)
    expect(judgedTopics()).toContain(anchored)
  })

  it('round 1, finding 9 — a part with no subject under a topic that names none is refused before anything is fetched', async () => {
    const fetchMock = tavilyByQuery({})
    vi.stubGlobal('fetch', fetchMock)
    const result = await run({ topic: 'malaysia budget housing measures', backgroundTopics: ['founding history and origin story'] })
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.reason).toBe('invalid_input')
    expect(result.error).toContain('"founding history and origin story"')
    expect(tavilyBodies(fetchMock)).toEqual([])
  })

  it('round 2, finding 4 — with a pasted link the part borrows the PAGE\'s subject, after the read — never "YouTube"', async () => {
    const reel = 'https://www.youtube.com/watch?v=abc'
    vi.mocked(readOperatorUrls).mockResolvedValueOnce([{
      ok: true as const,
      url: reel,
      source: survivor({ title: 'Lim Wee Chai on building Top Glove from one line in Klang', url: reel, source_name: 'youtube.com' }),
      thin: false,
      excerptChars: 40,
      outboundLinks: [],
    }] as never)
    const fetchMock = tavilyByQuery({})
    vi.stubGlobal('fetch', fetchMock)
    synthOrGrok(async () => '[]')
    await run({ topic: 'a carousel about this YouTube video', sourceUrls: [reel], backgroundTopics: ['founding history'] })
    const queries = tavilyBodies(fetchMock).map((body) => body.query)
    const partQuery = queries.find((query) => query.endsWith('founding history'))
    expect(partQuery).toBeDefined()
    expect(partQuery).toContain('Lim Wee Chai')
    expect(partQuery).not.toMatch(/youtube/i)
  })

  it('round 3, finding 11 — a pasted page that names no subject: the part is left out and said, never refused after the (paid) read', async () => {
    const link = 'https://example.com/market-note'
    vi.mocked(readOperatorUrls).mockResolvedValueOnce([{
      ok: true as const, url: link, source: survivor({ title: 'how the local market grew this year', url: link, source_name: 'example.com' }),
      thin: false, excerptChars: 40, outboundLinks: [],
    }] as never)
    vi.stubGlobal('fetch', tavilyByQuery({}))
    synthOrGrok(async () => '[]')
    const result = await run({ topic: 'a carousel about this link', sourceUrls: [link], backgroundTopics: ['founding history'] })
    expect(readOperatorUrls).toHaveBeenCalledTimes(1)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.article.background_not_researched).toEqual([{ part: 'founding history', reason: 'needs_subject' }])
  })

  it('round 3, finding 11 — pages a pasted post points to that fill every slot leave the part out, said, not refused', async () => {
    const link = 'https://example.com/story-0'
    vi.mocked(readOperatorUrls).mockResolvedValueOnce(Array.from({ length: 5 }, (_, index) => ({
      ok: true as const, url: `https://example.com/page-${index}`,
      source: survivor({ title: `Top Glove page ${index}`, url: `https://example.com/page-${index}`, source_name: 'example.com' }),
      thin: false, excerptChars: 40, outboundLinks: [],
    })) as never)
    vi.stubGlobal('fetch', tavilyByQuery({}))
    const result = await run({ sourceUrls: [link] })
    expect(readOperatorUrls).toHaveBeenCalledTimes(1)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.article.background_not_researched).toEqual([{ part: ORIGIN, reason: 'no_slot' }])
  })

  it('round 1, finding 13 — filler in any wording is no background: the call is a plain one', async () => {
    const fetchMock = tavilyByQuery({ [MAIN]: RESULTS_PAGES })
    vi.stubGlobal('fetch', fetchMock)
    const cap: { insert?: Record<string, unknown> } = {}
    const result = await run({
      posture: 'evergreen',
      backgroundTopics: ['none', ' ', 'No background', 'none needed', 'n/a', 'not applicable', 'N/A — none'],
    }, cap)
    expect(result.ok).toBe(true)
    expect(tavilyBodies(fetchMock).map((body) => body.query)).toEqual([MAIN])
    expect(cap.insert!.search_keyword).toBe(MAIN)
    expect(findReusableResearch).toHaveBeenCalledTimes(1)
    expect(generateEmbedding).toHaveBeenCalled()
  })

  it('round 2, finding 6 — parts are deduped AFTER anchoring; a part that anchors to the topic itself is dropped', async () => {
    const fetchMock = tavilyByQuery({ [MAIN]: RESULTS_PAGES, 'Top Glove founding history': ORIGIN_PAGES })
    vi.stubGlobal('fetch', fetchMock)
    const result = await run({ backgroundTopics: ['founding history', 'Top Glove founding history', 'latest results and business outlook'] })
    expect(result.ok).toBe(true)
    expect(tavilyBodies(fetchMock).map((body) => body.query).sort()).toEqual([MAIN, 'Top Glove founding history'].sort())
  })

  it('a URL in a background part is refused like one in the topic', async () => {
    const result = await run({ backgroundTopics: ['Top Glove history https://en.wikipedia.org/wiki/Top_Glove'] })
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.reason).toBe('url_in_topic')
  })

  it('round 1, finding 11 — pasted links that leave no slot are refused BEFORE any link is read (a paid read never starts)', async () => {
    const urls = Array.from({ length: 5 }, (_, index) => `https://example.com/story-${index}`)
    const result = await run({ sourceUrls: urls })
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.reason).toBe('invalid_input')
    expect(result.error).toContain(`"${ORIGIN}"`)
    expect(result.error).toContain('The 5 pasted links')
    expect(readOperatorUrls).not.toHaveBeenCalled()
  })

  it('round 1, finding 11 — four pasted links leave the one slot a single part needs, and the part is woven in first', async () => {
    const urls = pasted(4)
    vi.stubGlobal('fetch', tavilyByQuery({ [ORIGIN]: ORIGIN_PAGES }))
    const result = await run({ sourceUrls: urls })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    const cited = result.article.sources.map((source) => source.url)
    expect(cited.slice(0, 4)).toEqual(urls)
    expect(ORIGIN_PAGES.map((page) => page.url)).toContain(cited[4])
  })
})

describe('the pieces', () => {
  it('normalizeBackgroundTopics drops what GPT-6 Sol fills optional fields with, and keeps the rest for anchoring', () => {
    expect(normalizeBackgroundTopics([ORIGIN, 'unused', 'omit?', '.', 'N/A', 'No background', 'none needed', 'N/A — none', 'Lim Wee Chai biography']))
      .toEqual([ORIGIN, 'Lim Wee Chai biography'])
    expect(normalizeBackgroundTopics('not an array')).toEqual([])
    expect(normalizeBackgroundTopics(['丰田汽车的历史'])).toEqual(['丰田汽车的历史'])
  })

  it('round 2, findings 3 and 15 — anchorSubjects reuses the proper-noun cutter: a sentence-case opening word names no one', () => {
    expect(anchorSubjects(MAIN)).toEqual(['Top Glove'])
    expect(anchorSubjects('Bursa Malaysia-listed Top Glove FY2026 results')).toEqual(['Bursa Malaysia', 'Top Glove'])
    expect(anchorSubjects('Q3 results at Maybank and CIMB')).toEqual(['Maybank', 'CIMB'])
    expect(anchorSubjects('Growth since 1991')).toEqual([])
    expect(anchorSubjects('Timeline of the company')).toEqual([])
    expect(anchorSubjects('a carousel about this YouTube video')).toEqual([])
  })

  it('round 2, finding 3 — generic sentence-case parts are anchored, not searched bare', () => {
    expect(anchorBackgroundTopics(['Growth since 1991', 'Timeline of the company'], { topic: MAIN }).anchored)
      .toEqual(['Top Glove Growth since 1991', 'Top Glove Timeline of the company'])
  })

  it('anchorBackgroundTopics keeps a part that names the subject, prefixes every other one, and hands back one it cannot anchor', () => {
    expect(anchorBackgroundTopics([ORIGIN, 'Lim Wee Chai biography'], { topic: MAIN })).toEqual({
      anchored: [ORIGIN, 'Top Glove Lim Wee Chai biography'],
      unanchored: [],
    })
    expect(anchorBackgroundTopics(['founding history'], { topic: 'malaysia budget' })).toEqual({ anchored: [], unanchored: ['founding history'] })
    // With no subject to borrow, a real name of the part's own stands.
    expect(anchorBackgroundTopics(['Lim Wee Chai biography'], { topic: 'malaysia budget' }).anchored).toEqual(['Lim Wee Chai biography'])
  })

  it('round 3, finding 1 — a generic marker, a Title-Case background phrase or a place is never the part\'s own subject', () => {
    expect(anchorBackgroundTopics([
      'Company founding history and origin story',
      'Company background',
      'Origin Story',
      'History of the company in Malaysia',
    ], { topic: MAIN }).anchored).toEqual([
      'Top Glove Company founding history and origin story',
      'Top Glove Company background',
    ])
    // The cap is two parts; each of the four is prefixed on its own.
    for (const part of ['Company founding history and origin story', 'Company background', 'Origin Story', 'History of the company in Malaysia']) {
      expect(anchorBackgroundTopics([part], { topic: MAIN }).anchored).toEqual([`Top Glove ${part}`])
    }
    // With no subject to borrow, a generic word is no name at all.
    expect(anchorBackgroundTopics(['Origin Story', 'Company background'], { topic: 'malaysia budget' }).unanchored)
      .toEqual(['Origin Story', 'Company background'])
  })

  it('round 2, finding 6 — dedupe after anchoring, case and punctuation aside; a part equal to the topic goes', () => {
    expect(anchorBackgroundTopics(['founding history', 'Top Glove founding history', 'TOP GLOVE: founding history!'], { topic: MAIN }).anchored)
      .toEqual(['Top Glove founding history'])
    expect(anchorBackgroundTopics(['latest results and business outlook'], { topic: MAIN }).anchored).toEqual([])
  })

  it('round 2, finding 8 — a subject is matched on whole words: "US" is not in "industry", "AI" not in "Malaysia", "EU" not in "Europe"', () => {
    expect(containsWords('chip industry history', 'US')).toBe(false)
    expect(containsWords('Malaysia data centre history', 'AI')).toBe(false)
    expect(containsWords('Europe carmakers history', 'EU')).toBe(false)
    expect(containsWords('the US chip industry', 'US')).toBe(true)
    expect(anchorBackgroundTopics(['chip industry history'], { topic: 'New tariffs hit US exporters' }).anchored).toEqual(['US chip industry history'])
    // A substring match would have called these parts named ("AI" in "Malaysia", "EU" in "Europe")
    // and searched them bare; on whole words they borrow the topic's subject.
    expect(anchorBackgroundTopics(['taiwanese chip history'], { topic: 'Nvidia and AI chips in Johor' }).anchored[0]).toMatch(/^AI /)
    const eu = anchorBackgroundTopics(['european carmakers history'], { topic: 'New EU tariffs on Chinese EVs' }).anchored[0]
    expect(eu).not.toBe('european carmakers history')
    expect(containsWords(eu, 'EU')).toBe(true)
  })

  it('round 2, finding 9 — a caseless script is never refused: a shared word keeps the part, else the topic\'s first words lead it', () => {
    const topic = 'أرامكو السعودية نتائج الربع الثالث'
    expect(anchorBackgroundTopics(['تاريخ أرامكو السعودية'], { topic })).toEqual({ anchored: ['تاريخ أرامكو السعودية'], unanchored: [] })
    expect(anchorBackgroundTopics(['تاريخ التأسيس'], { topic })).toEqual({ anchored: ['أرامكو السعودية نتائج الربع تاريخ التأسيس'], unanchored: [] })
    // A Latin part under a caseless topic, too.
    expect(anchorBackgroundTopics(['founding history'], { topic }).unanchored).toEqual([])
  })

  it('round 2, finding 4 — a platform name is never an anchor', () => {
    expect(anchorBackgroundTopics(['founding history'], { topic: 'a carousel about this YouTube video' }).unanchored).toEqual(['founding history'])
    expect(anchorBackgroundTopics(['founding history'], { topic: 'a carousel about this YouTube video', subject: 'Lim Wee Chai on building Top Glove' }).anchored[0])
      .toMatch(/^Lim Wee Chai/)
  })

  it('searchSlotShares gives each search its round-robin share of the searched slots', () => {
    expect(Object.fromEntries(searchSlotShares([-1, 0], 5))).toEqual({ '-1': 3, 0: 2 })
    expect(Object.fromEntries(searchSlotShares([-1, 0, 1], 5))).toEqual({ '-1': 2, 0: 2, 1: 1 })
    expect(Object.fromEntries(searchSlotShares([0, 1, -1], 2))).toEqual({ 0: 1, 1: 1, '-1': 0 })
  })

  it('the schema and the engine share one cap; the schema admits what Sol sends and the engine cleans it', () => {
    expect(MAX_BACKGROUND_TOPICS).toBe(SCHEMA_MAX)
    const schema = getAgentToolRegistration('research_topic')!.inputSchema
    const accepts = (background: unknown) => schema.safeParse({ topic: MAIN, background_topics: background }).success
    expect(accepts([ORIGIN])).toBe(true)
    expect(accepts(['none'])).toBe(true)
    expect(accepts([' '])).toBe(true)
    expect(accepts([])).toBe(true)
    expect(accepts([ORIGIN, 'Lim Wee Chai biography', 'Top Glove labour record'])).toBe(false)
    expect(schema.safeParse({ topic: MAIN }).success).toBe(true)
  })

  it('interleaveSearchedSurvivors takes each search\'s best first, a shared page once, and names EVERY search that found it', () => {
    const a = RESULTS_PAGES.map((page) => survivor(page))
    const b = [survivor(ORIGIN_PAGES[0]), survivor(RESULTS_PAGES[0]), survivor(ORIGIN_PAGES[1])]
    const { woven, origins } = interleaveSearchedSurvivors([{ origin: -1, list: a }, { origin: 0, list: b }])
    expect(woven.map((sv) => sv.candidate.url)).toEqual([
      RESULTS_PAGES[0].url, ORIGIN_PAGES[0].url, RESULTS_PAGES[1].url, RESULTS_PAGES[2].url, ORIGIN_PAGES[1].url,
    ])
    expect([...origins.get(RESULTS_PAGES[0].url)!].sort()).toEqual([-1, 0])
    expect([...origins.get(ORIGIN_PAGES[1].url)!]).toEqual([0])
  })
})
