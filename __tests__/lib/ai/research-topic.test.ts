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

import { researchTopicToArticle } from '@/lib/ai/research-topic'
import { callOpenRouter } from '@/lib/ai'
import { freshnessLabel } from '@/components/workspace/ChatMessage'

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

  it('errors (does not persist) when web research finds nothing', async () => {
    vi.mocked(callOpenRouter).mockResolvedValueOnce('[]')
    const cap: { insert?: Record<string, unknown> } = {}
    const result = await researchTopicToArticle({
      topic: 'an extremely obscure nonexistent subject',
      userId: 'u',
      serviceClient: serviceClient(cap),
    })
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error).toMatch(/limited information/i)
    expect(cap.insert).toBeUndefined()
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
