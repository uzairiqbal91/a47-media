/**
 * ENG-298 U2 / R2 — the scheduled-automation picker never auto-selects an unsourced article.
 *
 * This lane is guarded today only by `editor_approved = true`, which matches zero editorial rows —
 * a trust proxy, not a source check. These tests pin the real check, so the lane stays safe if the
 * proxy ever loosens.
 */
import { describe, it, expect, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

const scoreMock = vi.fn()
vi.mock('@/lib/ai', () => ({
  callOpenRouter: (...args: unknown[]) => scoreMock(...args),
  parseAIResponse: (raw: string) => JSON.parse(raw),
}))

import { selectArticle } from '@/lib/automation/article-selector'

type Row = { news_id: string; title: string; sources: unknown }

function client(rows: Row[]) {
  const chain: Record<string, unknown> = {}
  const self = () => chain
  chain.select = self
  chain.or = self
  chain.eq = self
  chain.in = self
  chain.gte = self
  chain.order = self
  chain.limit = () => Promise.resolve({ data: rows, error: null })
  return { from: () => chain } as unknown as SupabaseClient
}

const SOURCED = [{ url: 'https://reuters.com/a' }]

describe('selectArticle — sourced-only pool (ENG-298 R2)', () => {
  it('never returns an unsourced article as the most-recent pick', async () => {
    const picked = await selectArticle(
      {} as never,
      'pub-1',
      client([
        { news_id: 'unsourced', title: 'Unsourced', sources: [] },
        { news_id: 'sourced', title: 'Sourced', sources: SOURCED },
      ]),
    )
    expect(picked?.news_id).toBe('sourced')
  })

  it('filters the pool BEFORE AI scoring, so an unsourced article is never even a candidate', async () => {
    scoreMock.mockResolvedValue(JSON.stringify({ scores: [{ index: 0, score: 9, reason: 'x' }] }))
    const picked = await selectArticle(
      { topic_description: 'currency markets' } as never,
      'pub-1',
      client([
        { news_id: 'unsourced', title: 'Unsourced', sources: [] },
        { news_id: 'sourced', title: 'Sourced', sources: SOURCED },
      ]),
    )
    expect(picked?.news_id).toBe('sourced')
    // Non-vacuity: the scorer really ran, so "the unsourced title is absent" is a fact about a
    // prompt that was built, not about a call that never happened.
    expect(scoreMock).toHaveBeenCalledTimes(1)
    const [, userPrompt] = scoreMock.mock.calls[0] as [string, string]
    expect(userPrompt).toContain('Sourced')
    expect(userPrompt).not.toContain('Unsourced')
  })

  it('returns null when every matching article is unsourced', async () => {
    const picked = await selectArticle(
      {} as never,
      'pub-1',
      client([
        { news_id: 'a', title: 'A', sources: [] },
        { news_id: 'b', title: 'B', sources: '' },
      ]),
    )
    expect(picked).toBeNull()
  })
})
