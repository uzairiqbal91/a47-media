/**
 * ENG-298 U2 / R2 — the podcast candidate pool is sourced-only.
 */
import { describe, it, expect, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

vi.mock('@/lib/ai', () => ({
  callOpenRouter: vi.fn(),
  parseAIResponse: vi.fn(),
}))

import { fetchCandidateArticles, selectArticlesByTopic } from '@/lib/podcast/article-selector'

type Row = { news_id: string; title: string; sources: unknown; source_type?: string | null }

const orGroups: string[] = []
function client(rows: Row[]) {
  const chain: Record<string, unknown> = {}
  const self = () => chain
  chain.select = self
  chain.or = (group: string) => { orGroups.push(group); return chain }
  chain.gte = self
  chain.order = self
  chain.limit = () => Promise.resolve({ data: rows, error: null })
  return { from: () => chain } as unknown as SupabaseClient
}

const SOURCED = [{ url: 'https://reuters.com/a' }]

describe('fetchCandidateArticles — never an own-copy grounding row (ENG-893)', () => {
  it('asks the database to leave own-copy rows out (so they never take a slot), and drops any that arrive', async () => {
    orGroups.length = 0
    const pool = await fetchCandidateArticles('pub-1', client([
      { news_id: 'a', title: 'A', sources: SOURCED, source_type: 'user_topic' },
      { news_id: 'own', title: 'Own copy: Bursa Malaysia', sources: SOURCED, source_type: 'operator_copy' },
    ]))
    expect(orGroups).toContain('source_type.is.null,source_type.neq.operator_copy')
    expect(pool.map((article) => article.news_id)).toEqual(['a'])
  })
})

describe('fetchCandidateArticles — sourced-only pool (ENG-298 R2)', () => {
  it('drops unsourced articles before they can be ranked', async () => {
    const pool = await fetchCandidateArticles(
      'pub-1',
      client([
        { news_id: 'a', title: 'A', sources: SOURCED },
        { news_id: 'b', title: 'B', sources: [] },
        { news_id: 'c', title: 'C', sources: 'https://bloomberg.com/legacy' },
        { news_id: 'd', title: 'D', sources: '' },
      ]),
    )
    expect(pool.map((a) => a.news_id)).toEqual(['a', 'c'])
  })

  it('returns an empty pool rather than throwing when every match is unsourced', async () => {
    const pool = await fetchCandidateArticles(
      'pub-1',
      client([
        { news_id: 'a', title: 'A', sources: [] },
        { news_id: 'b', title: 'B', sources: [] },
      ]),
    )
    expect(pool).toEqual([])
  })

  it('a filtered pool below MIN_ARTICLES takes the existing not-enough-articles path', async () => {
    const pool = await fetchCandidateArticles(
      'pub-1',
      client([
        { news_id: 'a', title: 'A', sources: SOURCED },
        { news_id: 'b', title: 'B', sources: [] },
        { news_id: 'c', title: 'C', sources: [] },
      ]),
    )
    expect(pool).toHaveLength(1)
    // MIN_ARTICLES is 3: the selector returns [] without calling the model, no crash.
    await expect(selectArticlesByTopic('anything', pool)).resolves.toEqual([])
  })
})
