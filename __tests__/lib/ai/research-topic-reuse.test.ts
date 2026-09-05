/**
 * ENG-442 — the reuse path inside `researchTopicToArticle`, asserted at the WIRING.
 *
 * `research-cache.test.ts` covers the rule (what matches, what fails toward a fresh search). This
 * file covers the only question that file cannot: whether the rule is actually CONNECTED. A cache
 * that computes a perfect verdict and is never consulted looks identical, in every unit test, to one
 * that works — and this repo has shipped that shape before.
 *
 * So every test here asserts on the SEARCH: a hit must reach neither `verifySources` nor `fetch`,
 * and a miss must reach both. Asserting only the returned article would pass against a version that
 * researched from scratch and happened to return the same row.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

vi.mock('@/lib/ai', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/ai')>()
  return { ...actual, callOpenRouter: vi.fn(async () => '# T\n\n## Overview\n\nBody.') }
})
vi.mock('@/lib/ai/read-operator-url', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/ai/read-operator-url')>()
  return { ...actual, readOperatorUrls: vi.fn(async () => []) }
})
vi.mock('@/lib/ai/verify-sources', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/ai/verify-sources')>()
  return { ...actual, verifySources: vi.fn(async () => ({ verified: [], rejected: [], outage: false })) }
})
vi.mock('@/lib/ai/embeddings', () => ({
  generateEmbedding: vi.fn(async () => new Array(1536).fill(0.01)),
  generateEmbeddings: vi.fn(async (t: string[]) => t.map(() => new Array(1536).fill(0.01))),
}))
vi.mock('@/lib/ai/research-cache', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/ai/research-cache')>()
  return {
    ...actual,
    findReusableResearch: vi.fn(async () => null),
    claimResearchServe: vi.fn(async () => true),
  }
})

import { researchTopicToArticle } from '@/lib/ai/research-topic'
import { findReusableResearch, claimResearchServe } from '@/lib/ai/research-cache'
import { verifySources } from '@/lib/ai/verify-sources'

const ACTOR = '11111111-1111-1111-1111-111111111111'
const MATE = '22222222-2222-2222-2222-222222222222'
const WORKSPACE = '33333333-3333-3333-3333-333333333333'
const TOPIC = 'Loke resignation as Negri Sembilan DAP chief'

/** A saved research row, in the shape `loadReusableArticle` reads it back. */
function savedRow(over: Record<string, unknown> = {}) {
  return {
    news_id: 'cached-news-id',
    title: 'Anthony Loke Steps Down as Negri Sembilan DAP Chief',
    summary: 'He resigned after 22 years.',
    deep_research_article: '# Anthony Loke\n\n## Overview\n\nHe resigned.',
    sources: [{
      url: 'https://straitstimes.com/loke',
      title: 'Loke resigns',
      source_name: 'straitstimes.com',
      excerpt: 'x'.repeat(120),
      excerpt_hash: 'h',
      excerpt_v: 2,
      final_url: 'https://straitstimes.com/loke',
    }],
    research_recency: {
      window: {
        requested_days: 7, effective_days: 7, widened: false,
        newest_source_date: '2026-08-04', posture: 'current_news', forced_news: false,
      },
      sources: [{ url: 'https://straitstimes.com/loke' }],
      dropped: [{ url: 'https://ad.example', reason: 'paid_placement' }],
    },
    category: 'Business',
    'Geo region': 'Global',
    image_scrape_url: null,
    ...over,
  }
}

function client(opts: { row?: unknown; inserts?: Record<string, unknown>[] } = {}) {
  const inserts = opts.inserts ?? []
  return {
    rpc: vi.fn(async () => ({ data: [], error: null })),
    from: () => ({
      select: () => ({
        eq: () => ({ maybeSingle: async () => ({ data: opts.row ?? null, error: null }) }),
      }),
      insert: (payload: Record<string, unknown>) => {
        inserts.push(payload)
        return Promise.resolve({ error: null })
      },
      update: () => ({ eq: async () => ({ error: null }) }),
    }),
  } as unknown as SupabaseClient
}

const call = (sb: SupabaseClient, over: Record<string, unknown> = {}) =>
  researchTopicToArticle({
    topic: TOPIC,
    userId: ACTOR,
    workspaceId: WORKSPACE,
    serviceClient: sb,
    deadlineAt: Date.now() + 60_000,
    ...over,
  })

describe('a cache hit skips the search entirely', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(claimResearchServe).mockResolvedValue(true)
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('no network in this test') }))
  })

  it('returns the saved article and never reaches the verifier or the network', async () => {
    vi.mocked(findReusableResearch).mockResolvedValue({
      newsId: 'cached-news-id', publisherId: ACTOR, similarity: 0.99, date: '2026-08-05',
    })
    const inserts: Record<string, unknown>[] = []
    const result = await call(client({ row: savedRow(), inserts }))

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.article.news_id).toBe('cached-news-id')
    expect(result.article.title).toContain('Anthony Loke')
    // The load-bearing assertions: no search ran, and no row was written.
    expect(verifySources).not.toHaveBeenCalled()
    expect(inserts).toHaveLength(0)
  })

  it('reports the ORIGINAL run\'s window rather than inventing one', async () => {
    // A reused article still has to answer "how far back did you look?" on the next turn. Reporting a
    // default here would be a fabricated recency claim about a search that never happened.
    vi.mocked(findReusableResearch).mockResolvedValue({
      newsId: 'cached-news-id', publisherId: ACTOR, similarity: 0.99, date: '2026-08-05',
    })
    const result = await call(client({ row: savedRow() }))
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.article.recency.effective_days).toBe(7)
    expect(result.article.recency.newest_source_date).toBe('2026-08-04')
    expect(result.article.source_quality.reasons).toEqual(['paid_placement'])
  })

  it('carries no excerpt text back to the model, only its length', async () => {
    // The R22/R23 split. Reuse must not become a second door for fetched page text to re-enter the
    // model's context — the fresh path is careful about this and the cached path has to match it.
    vi.mocked(findReusableResearch).mockResolvedValue({
      newsId: 'cached-news-id', publisherId: ACTOR, similarity: 0.99, date: '2026-08-05',
    })
    const result = await call(client({ row: savedRow() }))
    expect(result.ok).toBe(true)
    if (!result.ok) return
    const source = result.article.sources[0] as Record<string, unknown>
    expect(source.excerpt_chars).toBe(120)
    expect(source.excerpt).toBeUndefined()
    expect(source.excerpt_hash).toBeUndefined()
  })
})

describe('a workspace-mate\'s row is copied, never handed over', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(claimResearchServe).mockResolvedValue(true)
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('no network in this test') }))
  })

  it('writes a row owned by the requesting operator, pointing at the original', async () => {
    // Handing back an id whose `publisher_id` is someone else fails the `news` privacy predicate on
    // the very next read, and the generation loses its sources silently. The copy is what prevents it.
    vi.mocked(findReusableResearch).mockResolvedValue({
      newsId: 'cached-news-id', publisherId: MATE, similarity: 0.99, date: '2026-08-05',
    })
    const inserts: Record<string, unknown>[] = []
    const result = await call(client({ row: savedRow(), inserts }))

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(verifySources).not.toHaveBeenCalled()
    expect(inserts).toHaveLength(1)
    expect(inserts[0].publisher_id).toBe(ACTOR)
    expect(inserts[0].research_reused_from).toBe('cached-news-id')
    expect(inserts[0].client_workspace_id).toBe(WORKSPACE)
    // The returned id must be the COPY's, not the original's — that is the whole point.
    expect(result.article.news_id).toBe(inserts[0].news_id)
    expect(result.article.news_id).not.toBe('cached-news-id')
    // Byte-identical sources: the shared evidence IS the brand-consistency win.
    expect(inserts[0].sources).toEqual(savedRow().sources)
  })
})

describe('reuse falls through to a real search when it cannot be honest', () => {
  /**
   * The probe here is `fetch`, not `verifySources`. A search that finds nothing never reaches the
   * verifier, so asserting the verifier would pass for the wrong reason on a run that searched and
   * came back empty — and would go red on a version that correctly searched. Reaching the SEARCH is
   * the behaviour under test; what the search then found is not this file's question.
   */
  let fetchMock: ReturnType<typeof vi.fn>
  beforeEach(() => {
    vi.clearAllMocks()
    process.env.TAVILY_API_KEY = 'tvly-test'
    vi.mocked(claimResearchServe).mockResolvedValue(true)
    fetchMock = vi.fn(async () => ({ ok: true, json: async () => ({ results: [] }) }))
    vi.stubGlobal('fetch', fetchMock)
  })

  /** Searched, and did not serve the cached row — both halves, or the assertion is half a test. */
  function expectResearched(result: Awaited<ReturnType<typeof call>>) {
    expect(fetchMock).toHaveBeenCalled()
    if (result.ok) expect(result.article.news_id).not.toBe('cached-news-id')
  }

  it('researches when the saved row predates the stored recency window', async () => {
    vi.mocked(findReusableResearch).mockResolvedValue({
      newsId: 'cached-news-id', publisherId: ACTOR, similarity: 0.99, date: '2026-08-05',
    })
    // 45% of the last 90 days' research rows are this shape. They must not be reused, because their
    // window cannot be reported truthfully.
    expectResearched(await call(client({ row: savedRow({ research_recency: null }) })))
  })

  it('researches when this actor has already been served that row', async () => {
    // The escape hatch, asserted at the seam that enforces it: a second ask is a real search.
    vi.mocked(findReusableResearch).mockResolvedValue({
      newsId: 'cached-news-id', publisherId: ACTOR, similarity: 0.99, date: '2026-08-05',
    })
    vi.mocked(claimResearchServe).mockResolvedValue(false)
    expectResearched(await call(client({ row: savedRow() })))
  })

  it('researches when nothing equivalent was found', async () => {
    vi.mocked(findReusableResearch).mockResolvedValue(null)
    expectResearched(await call(client({ row: savedRow() })))
  })
})
