/**
 * researchTopicToArticle — the web-search content-sourcing engine.
 *
 * A client's content should be sourced from the live web, not only the pre-indexed library (a local
 * brand has no wire there). This researches the topic via Grok :online, synthesizes a reference
 * article, and persists it to `news` so the existing generation pipeline consumes it unchanged.
 * Only the network call (callOpenRouter) is mocked; parsing/synthesis-extraction run for real.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

vi.mock('@/lib/ai', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/ai')>()
  return { ...actual, callOpenRouter: vi.fn() }
})

import { researchTopicToArticle } from '@/lib/ai/research-topic'
import { callOpenRouter } from '@/lib/ai'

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

beforeEach(() => vi.clearAllMocks())

describe('researchTopicToArticle', () => {
  it('web-researches, synthesizes, and persists a source article', async () => {
    vi.mocked(callOpenRouter)
      .mockResolvedValueOnce(RESEARCH_JSON) // step 1: live web research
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

    // The FIRST OpenRouter call must be the live web search (Grok :online, current model).
    expect(vi.mocked(callOpenRouter).mock.calls[0]?.[2]).toMatchObject({
      model: 'x-ai/grok-4.3:online',
    })
    // Persisted as a web-sourced article the generation pipeline consumes, with rich grounding.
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
