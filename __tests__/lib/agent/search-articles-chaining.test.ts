/**
 * ENG-336 — the library search hands the agent what its NEXT call needs.
 *
 * The change this pins: `search_articles` read each row's `sources` to decide the article was usable,
 * then dropped them before replying. The agent got a title and a 200-character summary and nothing to
 * act on — so the only thing it could do with a library hit was write from the summary, which is why
 * it was told to prefer live web search instead.
 *
 * WHAT THESE TESTS ARE FOR. Measured on production: 0 of the 820 sourced editorial rows in the last
 * 7 days carry a cached `excerpt`, so a library row is a summary over BARE links and there is no
 * article text here to write from. The `source_urls` are therefore not a nicety — they are the only
 * thing that makes a library hit usable at all, by letting the agent pin them into `research_topic`
 * and read the real pages. A test that only asserted "articles came back" would pass against the
 * exact bug this change exists to fix.
 *
 * The `chainable` count is asserted separately from `count` throughout, because they genuinely differ:
 * a legacy row whose `sources` is a bare string passes the sourced-ness gate and yields no URLs.
 */
import { describe, it, expect, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

vi.mock('@/lib/workspace/resolve-workspace-actor', () => ({
  resolveWorkspaceActor: vi.fn(async (workspaceId: string, actorUserId: string) => ({
    ok: true,
    workspaceId,
    actorUserId,
    via: 'owner',
    workspace: { id: workspaceId, created_by: actorUserId },
    client: {},
  })),
}))

import { executeAgentTool } from '@/lib/agent/agent-tools'
import { RESEARCH_SOURCE_URL_LIMIT } from '@/lib/agent/research-source-limits'

const USER_ID = 'user-336'
const WORKSPACE_ID = 'ws-336'

type NewsRow = {
  news_id: string
  title: string
  summary?: string | null
  date?: string | null
  source_type?: string
  publisher_id?: string | null
  sources: unknown
}

/** Mirrors the sourcing suite's client: two AND-combined filters, real paging. */
function makeClient(rows: NewsRow[]) {
  const builder = () => {
    const orFilters: string[] = []
    let ftsQuery: string | null = null
    const chain: Record<string, unknown> = {}
    const self = () => chain
    chain.select = self
    chain.gte = self
    chain.eq = self
    chain.order = self
    chain.or = (expr: string) => { orFilters.push(expr); return chain }
    chain.textSearch = (_col: string, query: string) => { ftsQuery = query; return chain }
    chain.range = (from: number, to: number) => {
      const privacy = orFilters.find((f) => f.includes('source_type.eq.'))
      const visible = rows.filter((r) => {
        if (privacy) {
          const owner = privacy.split('publisher_id.eq.')[1]
          if (!(r.source_type === 'editorial' || r.publisher_id === owner)) return false
        }
        if (ftsQuery) {
          const lex = (t: string) => (t.toLowerCase().match(/[a-z0-9]+/g) ?? [])
          const have = new Set(lex(`${r.title} ${r.summary ?? ''}`))
          const want = lex(ftsQuery)
          if (!(want.length > 0 && want.every((term) => have.has(term)))) return false
        }
        return true
      })
      return Promise.resolve({ data: visible.slice(from, to + 1), error: null })
    }
    return chain
  }
  return {
    from(table: string) {
      if (table === 'client_workspaces') {
        const chain: Record<string, unknown> = {}
        const self = () => chain
        chain.select = self
        chain.eq = self
        chain.single = () => Promise.resolve({ data: { agent_config: {} }, error: null })
        return chain
      }
      return builder()
    },
  } as unknown as SupabaseClient
}

function article(overrides: Partial<NewsRow> & { news_id: string }): NewsRow {
  return {
    title: 'Ringgit steadies against the dollar',
    summary: 'Currency desk note',
    date: '2026-08-28T09:00:00.000Z',
    source_type: 'editorial',
    publisher_id: null,
    sources: [{ id: 1, url: 'https://reuters.com/a' }, { id: 2, url: 'https://ft.com/b' }],
    ...overrides,
  }
}

type SearchData = {
  articles: { id: string; title: string; summary?: string; date?: string; source_urls: string[] }[]
  count: number
  next_step: { chainable: number; note: string }
}

async function search(client: SupabaseClient, keywords = 'ringgit'): Promise<SearchData> {
  const result = await executeAgentTool('search_articles', { keywords }, WORKSPACE_ID, USER_ID, client)
  expect(result.success).toBe(true)
  return result.data as SearchData
}

describe('search_articles — the links the agent needs to chain', () => {
  it('returns each article\'s source URLs, not just its title', async () => {
    const data = await search(makeClient([article({ news_id: 'n1' })]))

    expect(data.articles).toHaveLength(1)
    // The assertion that fails against the pre-ENG-336 tool, which dropped `sources` entirely.
    expect(data.articles[0].source_urls).toEqual(['https://reuters.com/a', 'https://ft.com/b'])
  })

  it('carries the article date, so an old story cannot be called breaking', async () => {
    const data = await search(makeClient([article({ news_id: 'n1', date: '2026-08-20T00:00:00.000Z' })]))
    expect(data.articles[0].date).toBe('2026-08-20T00:00:00.000Z')
  })

  it('caps the URL list at what research_topic will accept', async () => {
    // One more than the ceiling. Returning 11 would produce a call the schema rejects at the wire —
    // and a rejected tool call is silent: the operator's request dies looking like it worked.
    const sources = Array.from({ length: RESEARCH_SOURCE_URL_LIMIT + 1 }, (_, i) => ({
      id: i, url: `https://example.com/${i}`,
    }))
    const data = await search(makeClient([article({ news_id: 'n1', sources })]))

    expect(data.articles[0].source_urls).toHaveLength(RESEARCH_SOURCE_URL_LIMIT)
  })

  it('keeps the summary short — it is a cue for choosing, never evidence', async () => {
    const data = await search(makeClient([article({ news_id: 'n1', summary: 'ringgit '.repeat(200) })]))
    expect((data.articles[0].summary ?? '').length).toBeLessThanOrEqual(200)
  })
})

describe('search_articles — the next_step block', () => {
  it('names the chaining recipe when there is something to chain', async () => {
    const data = await search(makeClient([article({ news_id: 'n1' })]))

    expect(data.next_step.chainable).toBe(1)
    expect(data.next_step.note).toContain('source_urls')
    // The instruction that stops the model writing from a 200-character summary.
    expect(data.next_step.note).toContain('Do NOT write from')
  })

  it('sends the agent to the web when the library matched nothing', async () => {
    const data = await search(makeClient([]), 'nothing-matches-this')

    expect(data.next_step.chainable).toBe(0)
    expect(data.next_step.note).toContain('research_topic')
    expect(data.next_step.note).toContain('live web')
  })

  it('treats matches with no usable links exactly like an empty result', async () => {
    // A legacy row: `sources` is a bare string. It passes the sourced-ness gate (unchanged, ENG-298)
    // and yields no URLs — so it is returned but cannot be researched, and saying otherwise would
    // send the agent to build a call it cannot make.
    const data = await search(makeClient([article({ news_id: 'n1', sources: 'Reuters, FT' })]))

    expect(data.count).toBe(1)
    expect(data.articles[0].source_urls).toEqual([])
    expect(data.next_step.chainable).toBe(0)
    expect(data.next_step.note).toContain('no usable source links')
  })

  it('counts only the chainable ones when a page mixes both', async () => {
    const data = await search(makeClient([
      article({ news_id: 'n1' }),
      article({ news_id: 'n2', sources: 'legacy string' }),
      article({ news_id: 'n3' }),
    ]))

    expect(data.count).toBe(3)
    expect(data.next_step.chainable).toBe(2)
  })
})
