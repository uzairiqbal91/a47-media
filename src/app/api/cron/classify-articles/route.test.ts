/**
 * ENG-652 — classify-articles reads the unclassified editorial list with
 * keyset order, never OFFSET. The set shrinks as topic_tags are written.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

type RecordedNewsQuery = {
  eq: Array<[string, unknown]>
  is: Array<[string, unknown]>
  order: Array<[string, { ascending?: boolean } | undefined]>
  or: string[]
  range: Array<[number, number]>
  limit: number | null
}

const newsRows: { news_id: string; title: string; summary: string }[] = []
let recorded: RecordedNewsQuery

vi.mock('@/lib/supabase/server', () => ({
  createServiceClient: async () => ({
    from(table: string) {
      if (table !== 'news') throw new Error(`unexpected table ${table}`)
      recorded = { eq: [], is: [], order: [], or: [], range: [], limit: null }
      const chain: Record<string, unknown> = {}
      const self = () => chain
      chain.select = self
      chain.eq = (column: string, value: unknown) => {
        recorded.eq.push([column, value])
        return chain
      }
      chain.is = (column: string, value: unknown) => {
        recorded.is.push([column, value])
        return chain
      }
      chain.order = (column: string, options?: { ascending?: boolean }) => {
        recorded.order.push([column, options])
        return chain
      }
      chain.or = (expression: string) => {
        recorded.or.push(expression)
        return chain
      }
      chain.range = (from: number, to: number) => {
        recorded.range.push([from, to])
        return chain
      }
      chain.limit = (n: number) => {
        recorded.limit = n
        return Promise.resolve({ data: newsRows, error: null })
      }
      chain.update = () => ({
        eq: () => Promise.resolve({ error: null }),
      })
      return chain
    },
  }),
}))

vi.mock('@/lib/ai/article-classifier', () => ({
  classifyArticleTopics: vi.fn(async () => ['markets']),
}))

import { GET } from './route'

const SECRET = 'classify-cron-secret'

function req(auth: string | null = `Bearer ${SECRET}`) {
  return {
    headers: { get: (h: string) => (h === 'authorization' ? auth : null) },
  } as never
}

beforeEach(() => {
  process.env.CRON_SECRET = SECRET
  newsRows.length = 0
  recorded = { eq: [], is: [], order: [], or: [], range: [], limit: null }
})

afterEach(() => {
  delete process.env.CRON_SECRET
})

describe('GET /api/cron/classify-articles — unclassified list (ENG-652)', () => {
  it('filters editorial + topic_tags IS NULL with keyset order and no OFFSET', async () => {
    const res = await GET(req())
    expect(res.status).toBe(200)
    expect(recorded.eq).toContainEqual(['source_type', 'editorial'])
    expect(recorded.is).toContainEqual(['topic_tags', null])
    expect(recorded.order).toEqual([
      ['created_at', { ascending: false }],
      ['news_id', { ascending: false }],
    ])
    expect(recorded.range).toEqual([])
    expect(recorded.or).toEqual([])
    expect(recorded.limit).toBe(20)
    await expect(res.json()).resolves.toMatchObject({ classified: 0, errors: 0 })
  })

  it('refuses an unauthenticated request without touching news', async () => {
    const res = await GET(req(null))
    expect(res.status).toBe(401)
    expect(recorded.eq).toEqual([])
  })
})
