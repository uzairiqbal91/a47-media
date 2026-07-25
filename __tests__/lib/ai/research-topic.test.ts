/**
 * researchTopicToArticle — the web-search content-sourcing engine.
 *
 * A client's content should be sourced from the live web, not only the pre-indexed library (a local
 * brand has no wire there). This researches the topic (Tavily primary, Grok :online fallback),
 * synthesizes a reference article, and persists it to `news` so the existing generation pipeline
 * consumes it unchanged. Network calls (callOpenRouter, fetch) are mocked; parsing runs for real.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

vi.mock('@/lib/ai', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/ai')>()
  return { ...actual, callOpenRouter: vi.fn() }
})

// U3: the verifier fetches real pages + calls the judge. Mock it so these tests exercise the
// three-state WIRING (research-topic → verifySources → synthesis/persist) without live network/LLM.
vi.mock('@/lib/ai/verify-sources', () => ({ verifySources: vi.fn() }))

import {
  researchTopicToArticle,
  tavilySearch,
  searchWeb,
  RESEARCH_SCORE_FLOOR,
} from '@/lib/ai/research-topic'
import type { WebSource } from '@/lib/ai/research-topic'
import { verifySources } from '@/lib/ai/verify-sources'
import type { VerifiedSource, VerifySourcesResult } from '@/lib/ai/verify-sources'
import { callOpenRouter } from '@/lib/ai'
import { freshnessLabel } from '@/components/workspace/ChatMessage'

/** Build a VerifiedSource survivor from a candidate — mirrors what U2 returns (finalUrl + excerpt). */
function survivor(candidate: WebSource, over: Partial<VerifiedSource> = {}): VerifiedSource {
  return {
    candidate,
    finalUrl: candidate.url,
    excerpt: `verified excerpt for ${candidate.title}`,
    excerptHash: `hash-${candidate.title}`,
    // ENG-135 U3: the evidence-contract marker every post-fix survivor carries.
    excerptVersion: 2,
    score: 8,
    ...over,
  }
}

/** Default verifier behaviour: every retrieved candidate survives, unchanged. Overridden per-test. */
function verifierPassesAll(): void {
  vi.mocked(verifySources).mockImplementation(
    async ({ candidates }): Promise<VerifySourcesResult> => ({
      verified: candidates.map((c) => survivor(c)),
      rejected: [],
      outage: false,
    }),
  )
}

function serviceClient(capture: { insert?: Record<string, unknown> }, insertError: unknown = null) {
  return {
    from() {
      return {
        insert(payload: Record<string, unknown>) {
          capture.insert = payload
          return Promise.resolve({ error: insertError })
        },
      }
    },
  } as unknown as SupabaseClient
}

const RESEARCH_JSON = JSON.stringify([
  {
    title: 'Budget 2026 unveiled',
    url: 'https://news.example/1',
    source_name: 'Example News',
    summary: 'The 2026 budget introduces housing measures.',
    key_facts: ['RM100b allocation', 'First-time buyer focus'],
  },
  {
    title: 'Analysts react',
    url: 'https://news.example/2',
    source_name: 'Biz Daily',
    summary: 'Economists give mixed reviews.',
    key_facts: ['Mixed reception'],
  },
])
const SYNTH_MD = `# Malaysia Budget 2026

## Overview
The 2026 budget introduces sweeping housing measures and a record allocation aimed at first-time buyers, drawing mixed reactions from economists.

## Details
Key provisions include a RM100b allocation and targeted incentives.`

beforeEach(() => {
  vi.clearAllMocks()
  delete process.env.TAVILY_API_KEY // default: no Tavily key → the Grok fallback path
  verifierPassesAll() // default: all retrieved candidates verify (overridden in the U3 suite)
})

describe('researchTopicToArticle — Grok fallback (no Tavily key)', () => {
  it('web-researches, synthesizes, and persists a source article', async () => {
    vi.mocked(callOpenRouter)
      .mockResolvedValueOnce(RESEARCH_JSON) // step 1: Grok web research (fallback)
      .mockResolvedValueOnce(SYNTH_MD) // step 2: synthesis
    const cap: { insert?: Record<string, unknown> } = {}

    const result = await researchTopicToArticle({
      topic: 'Malaysia Budget 2026 housing measures',
      userId: 'user-1',
      serviceClient: serviceClient(cap),
    })

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.article.title).toBe('Malaysia Budget 2026')
    expect(result.article.news_id).toBeTruthy()
    expect(result.article.summary).toContain('housing measures')
    expect(result.article.sources).toHaveLength(2)

    // With no Tavily key, the FIRST OpenRouter call is the Grok :online web search (current model).
    expect(vi.mocked(callOpenRouter).mock.calls[0]?.[2]).toMatchObject({
      model: 'x-ai/grok-4.3:online',
    })
    expect(cap.insert).toMatchObject({
      source_type: 'user_topic',
      publisher_id: 'user-1',
      news_id: result.article.news_id,
    })
    expect(String(cap.insert!.deep_research_article)).toContain('Overview')
  })

  it('rejects a too-short topic without calling the model', async () => {
    const result = await researchTopicToArticle({
      topic: 'ab',
      userId: 'u',
      serviceClient: serviceClient({}),
    })
    expect(result.ok).toBe(false)
    expect(callOpenRouter).not.toHaveBeenCalled()
  })

  it('maps BOTH-backends-empty retrieval to an OUTAGE (not no-survivors), and does not persist', async () => {
    vi.mocked(callOpenRouter).mockResolvedValueOnce('[]') // Grok returns nothing; no Tavily key
    const cap: { insert?: Record<string, unknown> } = {}
    const result = await researchTopicToArticle({
      topic: 'an extremely obscure nonexistent subject',
      userId: 'u',
      serviceClient: serviceClient(cap),
    })
    expect(result.ok).toBe(false)
    if (result.ok) return
    // Retrieval-empty is a transient backend outage, NOT a "we couldn't verify" verdict (KTD8).
    expect(result.reason).toBe('backend_unavailable')
    expect(result.error).toMatch(/temporarily unavailable/i)
    expect(cap.insert).toBeUndefined()
    // The verifier is never reached when retrieval returns nothing.
    expect(verifySources).not.toHaveBeenCalled()
  })
})

describe('researchTopicToArticle — Tavily primary (key set)', () => {
  it('searches via Tavily and does NOT call Grok for research', async () => {
    process.env.TAVILY_API_KEY = 'tvly-test'
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        results: [
          { title: 'BNM raises 2026 forecast', url: 'https://www.bnm.gov.my/x', content: 'Bank Negara raised the forecast to 4-5%.' },
          { title: 'Reuters coverage', url: 'https://www.reuters.com/y', content: 'Analysts note resilience.' },
        ],
      }),
    }))
    vi.stubGlobal('fetch', fetchMock)
    // Synthesis is the ONLY OpenRouter call now — Tavily supplied the sources.
    vi.mocked(callOpenRouter).mockResolvedValueOnce(SYNTH_MD)
    const cap: { insert?: Record<string, unknown> } = {}

    const result = await researchTopicToArticle({
      topic: "Malaysia's economic outlook 2026",
      userId: 'u',
      serviceClient: serviceClient(cap),
    })

    expect(result.ok).toBe(true)
    // Tavily endpoint hit with Bearer auth.
    expect(fetchMock).toHaveBeenCalledWith(
      'https://api.tavily.com/search',
      expect.objectContaining({
        headers: expect.objectContaining({ Authorization: 'Bearer tvly-test' }),
      }),
    )
    // Grok research was NOT used — callOpenRouter fired once, for synthesis only.
    expect(callOpenRouter).toHaveBeenCalledTimes(1)
    if (!result.ok) return
    expect(result.article.sources[0].source_name).toBe('bnm.gov.my') // host, www-stripped

    vi.unstubAllGlobals()
  })

  it('falls back to Grok when the Tavily call fails', async () => {
    process.env.TAVILY_API_KEY = 'tvly-test'
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, json: async () => ({}) })))
    vi.mocked(callOpenRouter)
      .mockResolvedValueOnce(RESEARCH_JSON) // Grok fallback kicks in
      .mockResolvedValueOnce(SYNTH_MD)

    const result = await researchTopicToArticle({
      topic: 'Malaysia Budget 2026',
      userId: 'u',
      serviceClient: serviceClient({}),
    })

    expect(result.ok).toBe(true)
    // Grok research + synthesis = two OpenRouter calls.
    expect(callOpenRouter).toHaveBeenCalledTimes(2)
    vi.unstubAllGlobals()
  })
})

describe('researchTopicToArticle — three-state verification wiring (U3)', () => {
  /** Find the synthesis OpenRouter call (the one fed TOPIC_SYNTHESIS_PROMPT as its system prompt). */
  function synthesisInput(): string {
    const call = vi.mocked(callOpenRouter).mock.calls.find((c) =>
      String(c[0]).includes('research synthesis specialist'),
    )
    return String(call?.[1] ?? '')
  }

  it('all candidates failing verification → no_survivors, no news row, synthesis never runs (AE1)', async () => {
    vi.mocked(callOpenRouter).mockResolvedValueOnce(RESEARCH_JSON) // retrieval yields 2 candidates
    vi.mocked(verifySources).mockResolvedValueOnce({
      verified: [],
      rejected: [
        { url: 'https://news.example/1', finalUrl: 'https://news.example/1', reason: 'off_topic', httpStatus: 200 },
        { url: 'https://news.example/2', finalUrl: 'https://news.example/2', reason: 'off_topic', httpStatus: 200 },
      ],
      outage: false,
    })
    const cap: { insert?: Record<string, unknown> } = {}

    const result = await researchTopicToArticle({
      topic: 'placenta smoothie miracle cure',
      userId: 'u',
      serviceClient: serviceClient(cap),
    })

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.reason).toBe('no_survivors')
    expect(result.error).toMatch(/verify/i)
    expect(cap.insert).toBeUndefined()
    // Only retrieval called the model — synthesis never ran on unverified retrieval.
    expect(callOpenRouter).toHaveBeenCalledTimes(1)
  })

  it('verifier outage → backend_unavailable, DISTINCT from no_survivors (AE8)', async () => {
    vi.mocked(callOpenRouter).mockResolvedValueOnce(RESEARCH_JSON)
    vi.mocked(verifySources).mockResolvedValueOnce({ verified: [], rejected: [], outage: true })
    const cap: { insert?: Record<string, unknown> } = {}

    const result = await researchTopicToArticle({
      topic: 'Malaysia Budget 2026',
      userId: 'u',
      serviceClient: serviceClient(cap),
    })

    expect(result.ok).toBe(false)
    if (result.ok) return
    // A judge outage is transient — NOT the same class as "candidates existed but none verified".
    expect(result.reason).toBe('backend_unavailable')
    expect(result.reason).not.toBe('no_survivors')
    expect(cap.insert).toBeUndefined()
  })

  it('partial survival → ONLY survivors persisted to news.sources, each with excerpt + final_url', async () => {
    vi.mocked(callOpenRouter)
      .mockResolvedValueOnce(RESEARCH_JSON) // 2 candidates retrieved
      .mockResolvedValueOnce(SYNTH_MD) // synthesis
    // Only the first candidate survives; the verifier reports its POST-redirect final URL + excerpt.
    vi.mocked(verifySources).mockImplementation(async ({ candidates }) => ({
      verified: [
        survivor(candidates[0], {
          finalUrl: 'https://news.example/1-canonical',
          excerpt: 'The 2026 budget allocates RM100b.',
          excerptHash: 'sha-abc',
        }),
      ],
      rejected: [
        { url: candidates[1].url, finalUrl: candidates[1].url, reason: 'off_topic', httpStatus: 200 },
      ],
      outage: false,
    }))
    const cap: { insert?: Record<string, unknown> } = {}

    const result = await researchTopicToArticle({
      topic: 'Malaysia Budget 2026',
      userId: 'u',
      serviceClient: serviceClient(cap),
    })

    expect(result.ok).toBe(true)
    const persisted = cap.insert!.sources as Array<Record<string, unknown>>
    expect(persisted).toHaveLength(1) // the dropped candidate is NOT persisted
    expect(persisted[0]).toMatchObject({
      url: 'https://news.example/1-canonical', // canonical = final URL
      final_url: 'https://news.example/1-canonical',
      excerpt: 'The 2026 budget allocates RM100b.',
      excerpt_hash: 'sha-abc',
      source_name: 'Example News',
    })
  })

  it('synthesis input carries outlet names AND wraps each source block in <web_source> (R6/R22)', async () => {
    vi.mocked(callOpenRouter)
      .mockResolvedValueOnce(RESEARCH_JSON)
      .mockResolvedValueOnce(SYNTH_MD)

    const result = await researchTopicToArticle({
      topic: 'Malaysia Budget 2026',
      userId: 'u',
      serviceClient: serviceClient({}),
    })

    expect(result.ok).toBe(true)
    const input = synthesisInput()
    // Outlet name is passed so the writer attributes from verified data, not memory.
    expect(input).toContain('Example News')
    expect(input).toContain('Biz Daily')
    // The untrusted per-source block is delimited as data via the registered wrapper tag.
    expect(input).toContain('<web_source>')
    expect(input).toContain('</web_source>')
  })

  it('the ok:true return carries CITATION-ONLY sources — no excerpt/hash/final_url crosses back', async () => {
    vi.mocked(callOpenRouter)
      .mockResolvedValueOnce(RESEARCH_JSON)
      .mockResolvedValueOnce(SYNTH_MD)

    const result = await researchTopicToArticle({
      topic: 'Malaysia Budget 2026',
      userId: 'u',
      serviceClient: serviceClient({}),
    })

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.article.sources.length).toBeGreaterThan(0)
    for (const s of result.article.sources) {
      expect(s).toHaveProperty('url')
      expect(s).toHaveProperty('title')
      expect(s).toHaveProperty('source_name')
      // Fetched page text and its hash must NOT re-enter the model context / chat chips.
      expect(s).not.toHaveProperty('excerpt')
      expect(s).not.toHaveProperty('excerpt_hash')
      expect(s).not.toHaveProperty('final_url')
    }
  })
})

describe('citation freshness dates (#360.1 / U6)', () => {
  it('uses Tavily topic:"news" and threads published_date onto the sources (anti inert-chip)', async () => {
    process.env.TAVILY_API_KEY = 'tvly-test'
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        results: [
          {
            title: 'Malaysia GDP grows',
            url: 'https://www.thestar.com.my/business/economy',
            content: 'The economy expanded...',
            published_date: 'Sun, 19 Jul 2026 01:30:58 GMT',
          },
          // Undated result — its date field must be OMITTED, not an empty string.
          { title: 'Undated coverage', url: 'https://example.com/x', content: 'No date here' },
        ],
      }),
    }))
    vi.stubGlobal('fetch', fetchMock)
    vi.mocked(callOpenRouter).mockResolvedValueOnce(SYNTH_MD)

    const result = await researchTopicToArticle({
      topic: 'Malaysia economy this week',
      userId: 'u',
      serviceClient: serviceClient({}),
    })

    expect(result.ok).toBe(true)
    if (!result.ok) return
    // The reason a date exists at all: research_topic queries the NEWS topic (dates 8/8 vs 0/8 general).
    expect(JSON.parse((fetchMock.mock.calls[0][1] as { body: string }).body).topic).toBe('news')

    const dated = result.article.sources.find((s) => s.url.includes('thestar'))
    expect(dated?.published_date).toBe('Sun, 19 Jul 2026 01:30:58 GMT')
    const undated = result.article.sources.find((s) => s.url.includes('example.com'))
    expect(undated?.published_date).toBeUndefined()

    vi.unstubAllGlobals()
  })

  it('freshnessLabel renders a relative label for a real date, and null otherwise (no "Invalid Date")', () => {
    const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString()
    expect(freshnessLabel(twoHoursAgo)).toMatch(/ago|just now/)
    expect(freshnessLabel(undefined)).toBeNull()
    expect(freshnessLabel('not-a-date')).toBeNull()
  })
})

/** Read the JSON body of the Nth fetch call (Tavily request-shape assertions). */
function tavilyBody(fetchMock: ReturnType<typeof vi.fn>, n = 0): Record<string, unknown> {
  return JSON.parse((fetchMock.mock.calls[n][1] as { body: string }).body)
}

describe('tavilySearch — relevance score (U1: capture Tavily\'s signal)', () => {
  beforeEach(() => {
    process.env.TAVILY_API_KEY = 'tvly-test'
  })

  it('preserves Tavily per-result score on the WebSource entries', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      json: async () => ({
        results: [
          { title: 'A', url: 'https://a.example/1', content: 'b', score: 0.91 },
          { title: 'B', url: 'https://b.example/2', content: 'b', score: 0.42 },
        ],
      }),
    })))
    const sources = await tavilySearch('malaysia budget', 'news')
    expect(sources).not.toBeNull()
    expect(sources!.map((s) => s.score)).toEqual([0.91, 0.42])
    vi.unstubAllGlobals()
  })

  it('drops results below the floor on the research (news) path', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      json: async () => ({
        results: [
          { title: 'keep', url: 'https://a.example/1', content: 'b', score: 0.72 },
          { title: 'drop', url: 'https://b.example/2', content: 'b', score: 0.10 },
          { title: 'edge', url: 'https://c.example/3', content: 'b', score: RESEARCH_SCORE_FLOOR },
        ],
      }),
    })))
    const sources = await tavilySearch('x', 'news', { scoreFloor: RESEARCH_SCORE_FLOOR })
    // 'drop' (0.10) is below the floor; 'edge' (== floor) is kept.
    expect(sources!.map((s) => s.title)).toEqual(['keep', 'edge'])
    vi.unstubAllGlobals()
  })

  it('keeps everything when NO result carries a score (absence is not a drop signal)', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      json: async () => ({
        results: [
          { title: 'A', url: 'https://a.example/1', content: 'b' },
          { title: 'B', url: 'https://b.example/2', content: 'b' },
        ],
      }),
    })))
    const sources = await tavilySearch('x', 'news', { scoreFloor: RESEARCH_SCORE_FLOOR })
    expect(sources!.map((s) => s.title)).toEqual(['A', 'B'])
    vi.unstubAllGlobals()
  })

  it('news path requests include_raw_content and prefers the fuller raw_content body', async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        results: [
          { title: 'A', url: 'https://a.example/1', content: 'snippet', raw_content: 'FULL PARSED PAGE', score: 0.9 },
        ],
      }),
    }))
    vi.stubGlobal('fetch', fetchMock)
    const sources = await tavilySearch('x', 'news', {
      includeRawContent: true,
      scoreFloor: RESEARCH_SCORE_FLOOR,
    })
    expect(tavilyBody(fetchMock).include_raw_content).toBe(true)
    expect(sources![0].summary).toBe('FULL PARSED PAGE')
    vi.unstubAllGlobals()
  })
})

describe('searchWeb — brand-research path is UNAFFECTED by U1 (topic:general, no floor, no raw)', () => {
  it('sends no raw content, applies no floor, and keeps a low-score result', async () => {
    process.env.TAVILY_API_KEY = 'tvly-test'
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        // A low score that the research floor WOULD cut — must survive here.
        results: [{ title: 'low-but-relevant', url: 'https://a.example/1', content: 'snippet', score: 0.05 }],
      }),
    }))
    vi.stubGlobal('fetch', fetchMock)
    const sources = await searchWeb('competitor positioning teardown')
    const body = tavilyBody(fetchMock)
    expect(body).not.toHaveProperty('include_raw_content')
    expect(body.topic).toBe('general')
    expect(sources.map((s) => s.title)).toEqual(['low-but-relevant'])
    expect(sources[0].summary).toBe('snippet') // fell back to the snippet, no raw body
    vi.unstubAllGlobals()
  })
})

describe('grokSearch fallback — per-field validation (via searchWeb, no Tavily key)', () => {
  it('drops entries with a non-http URL or missing title, keeps the valid ones', async () => {
    vi.mocked(callOpenRouter).mockResolvedValueOnce(
      JSON.stringify([
        { title: 'Good', url: 'https://good.example/a' },
        { title: 'Bad scheme', url: 'ftp://bad.example/a' },
        { title: 'Bare host', url: 'not-a-url' },
        { url: 'https://notitle.example/b' },
        { title: 'Also good', url: 'http://ok.example/c' },
      ]),
    )
    const sources = await searchWeb('some topic')
    expect(sources.map((s) => s.url)).toEqual(['https://good.example/a', 'http://ok.example/c'])
  })

  it('returns [] when the model returns a JSON object rather than an array (grokSearch → null)', async () => {
    vi.mocked(callOpenRouter).mockResolvedValueOnce(
      JSON.stringify({ title: 'X', url: 'https://x.example/a' }),
    )
    expect(await searchWeb('some topic')).toEqual([])
  })

  it('returns [] rather than throwing when both backends fail (never-throws contract)', async () => {
    process.env.TAVILY_API_KEY = 'tvly-test'
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, json: async () => ({}) })))
    vi.mocked(callOpenRouter).mockRejectedValueOnce(new Error('provider exploded'))
    await expect(searchWeb('some topic')).resolves.toEqual([])
    vi.unstubAllGlobals()
  })
})
