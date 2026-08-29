/**
 * ENG-298 U1 / R1 — the agent's article-library search returns SOURCED articles only.
 *
 * The failure this pins: 16,847 editorial rows carry zero sources and every one of them was offered
 * to the agent as writing material, because the library was trusted wholesale by its `source_type`
 * rather than tested for the thing that trust assumed. These tests exercise the tool through
 * `executeAgentTool`, the way the runtime reaches it — the executor itself is not exported.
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

const USER_ID = 'user-298'
const WORKSPACE_ID = 'ws-298'

type NewsRow = {
  news_id: string
  title: string
  summary?: string | null
  date?: string | null
  source_type?: string
  publisher_id?: string | null
  sources: unknown
}

/**
 * A `news` mock that honours the two AND-combined `.or()` calls and PostgREST's `.range()`, so the
 * privacy filter and the paging are both really exercised rather than assumed.
 */
function makeClient(rows: NewsRow[], opts: { queryError?: string } = {}) {
  const ranges: [number, number][] = []

  const builder = () => {
    const orFilters: string[] = []
    // ENG-336 — the keyword filter moved from a title/summary `.ilike` disjunction to full-text on
    // `search_tsv`, and arrives on its own `.textSearch()` call rather than as a second `.or()`.
    let ftsQuery: string | null = null
    const chain: Record<string, unknown> = {}
    const self = () => chain
    chain.select = self
    chain.gte = self
    chain.eq = self
    chain.order = self
    chain.or = (expr: string) => {
      orFilters.push(expr)
      return chain
    }
    chain.textSearch = (_col: string, query: string) => {
      ftsQuery = query
      return chain
    }
    chain.range = (from: number, to: number) => {
      ranges.push([from, to])
      if (opts.queryError) return Promise.resolve({ data: null, error: { message: opts.queryError } })
      // The privacy `.or()` is the one naming source_type/publisher_id, and it is now the ONLY
      // `.or()` the executor issues. The keyword filter is `.textSearch()`. Both must hold — that is
      // what AND-combining means, and it is the property that keeps a foreign publisher's article
      // invisible no matter what the operator typed.
      const privacy = orFilters.find((f) => f.includes('source_type.eq.'))
      const visible = rows.filter((r) => {
        if (privacy) {
          const owner = privacy.split('publisher_id.eq.')[1]
          if (!(r.source_type === 'editorial' || r.publisher_id === owner)) return false
        }
        if (ftsQuery) {
          // Lexeme + AND semantics, matching `websearch_to_tsquery`. Whole words, so `DAP` does not
          // match `HKDAP`; every term required, so adding a word narrows rather than widens.
          const lex = (t: string) => (t.toLowerCase().match(/[a-z0-9]+/g) ?? [])
            .map((w) => w.replace(/ies$/, 'y').replace(/(?<=.{3})(es|s)$/, ''))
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
    _ranges: ranges,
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
  } as unknown as SupabaseClient & { _ranges: [number, number][] }
}

const SOURCE = [{ url: 'https://reuters.com/a', title: 'Reuters piece' }]

function article(overrides: Partial<NewsRow> & { news_id: string }): NewsRow {
  return {
    title: 'Ringgit steadies against the dollar',
    summary: 'Currency desk note',
    date: new Date().toISOString(),
    source_type: 'editorial',
    publisher_id: null,
    sources: SOURCE,
    ...overrides,
  }
}

async function search(client: SupabaseClient, keywords = 'ringgit') {
  const result = await executeAgentTool('search_articles', { keywords }, WORKSPACE_ID, USER_ID, client)
  expect(result.success).toBe(true)
  return result.data as {
    articles: { id: string }[]
    count: number
    sourcing: { excluded_unsourced: number; scanned: number; exhausted: boolean; note: string }
  }
}

describe('search_articles — sourced-only library (ENG-298 R1)', () => {
  it('returns a sourced editorial article that matches the keywords', async () => {
    const data = await search(makeClient([article({ news_id: 'sourced-1' })]))
    expect(data.articles.map((a) => a.id)).toEqual(['sourced-1'])
    expect(data.count).toBe(1)
    expect(data.sourcing.excluded_unsourced).toBe(0)
  })

  it('AE1: excludes an unsourced editorial article that matches the keywords', async () => {
    const data = await search(
      makeClient([
        article({ news_id: 'unsourced-1', sources: [] }),
        article({ news_id: 'sourced-1' }),
      ]),
    )
    expect(data.articles.map((a) => a.id)).toEqual(['sourced-1'])
    expect(data.sourcing.excluded_unsourced).toBe(1)
  })

  it('counts a legacy string-typed sources row (a bare URL) as sourced', async () => {
    // 506 live editorial rows from Jan–Mar 2026 store ONE URL as a jsonb string, not an array.
    const data = await search(
      makeClient([
        article({ news_id: 'legacy-string', sources: 'https://www.bloomberg.com/news/articles/x' }),
        article({ news_id: 'legacy-empty-string', sources: '' }),
      ]),
    )
    expect(data.articles.map((a) => a.id)).toEqual(['legacy-string'])
    expect(data.sourcing.excluded_unsourced).toBe(1)
  })

  it('treats an array of junk entries as unsourced', async () => {
    const data = await search(
      makeClient([article({ news_id: 'junk', sources: [{ note: 'no url here' }, 'not-a-url'] })]),
    )
    expect(data.count).toBe(0)
    expect(data.sourcing.excluded_unsourced).toBe(1)
  })

  it('pages past a full page of unsourced matches and counts exclusions across every page', async () => {
    const rows = [
      ...Array.from({ length: 30 }, (_, i) => article({ news_id: `unsourced-${i}`, sources: [] })),
      ...Array.from({ length: 30 }, (_, i) => article({ news_id: `sourced-${i}` })),
    ]
    const client = makeClient(rows)
    const data = await search(client)

    expect(data.count).toBe(10)
    expect(data.articles.map((a) => a.id)).toEqual(
      Array.from({ length: 10 }, (_, i) => `sourced-${i}`),
    )
    // The excluded count describes the WHOLE scanned set, not just the returned page.
    expect(data.sourcing.excluded_unsourced).toBe(30)
    expect(data.sourcing.scanned).toBe(60)
    expect(client._ranges).toEqual([[0, 29], [30, 59]])
  })

  it('stops at the three-page bound rather than crawling the legacy pool', async () => {
    const client = makeClient(
      Array.from({ length: 200 }, (_, i) => article({ news_id: `unsourced-${i}`, sources: [] })),
    )
    const data = await search(client)

    expect(data.count).toBe(0)
    expect(client._ranges).toHaveLength(3)
    expect(data.sourcing.scanned).toBe(90)
    expect(data.sourcing.exhausted).toBe(false)
  })

  it('AE7: a zero-result response names how many matches were excluded for missing sources', async () => {
    const data = await search(
      makeClient([
        article({ news_id: 'u1', sources: [] }),
        article({ news_id: 'u2', sources: [] }),
      ]),
    )
    expect(data.count).toBe(0)
    expect(data.sourcing.excluded_unsourced).toBe(2)
    expect(data.sourcing.note).toContain('2')
    // The whole point of AE7: the agent must not report this as "the library has nothing".
    expect(data.sourcing.note).toMatch(/no sources/i)
    expect(data.sourcing.note).toMatch(/research_topic/)
  })

  it('keeps the privacy filter: another publisher\'s user_url article stays invisible', async () => {
    const data = await search(
      makeClient([
        article({ news_id: 'foreign', source_type: 'user_url', publisher_id: 'someone-else' }),
        article({ news_id: 'mine', source_type: 'user_url', publisher_id: USER_ID }),
      ]),
    )
    expect(data.articles.map((a) => a.id)).toEqual(['mine'])
  })

  it('surfaces a query error instead of reporting an empty, healthy-looking library', async () => {
    const result = await executeAgentTool(
      'search_articles',
      { keywords: 'ringgit' },
      WORKSPACE_ID,
      USER_ID,
      makeClient([], { queryError: 'connection reset' }),
    )
    expect(result.success).toBe(false)
    expect(result.error).toContain('connection reset')
  })
})

// ── The block has to survive the two contract layers, or the model never reads it ───────────────

/**
 * ENG-217's failure, and the reason `recencyWindowFields` carries a whole essay about it: a field
 * declared in `TOOL_OUTPUT_SCHEMAS` but not in `TOOL_SAFE_OUTPUT_CONTRACTS` (or the reverse) is
 * deleted before the model sees it, while the tool description keeps pointing at it. The tool then
 * looks fine, tells the operator the library is empty, and nobody can see why.
 */
describe('the sourcing block reaches the model', () => {
  it('survives renderSafeResult — declared in BOTH contract layers', async () => {
    const { getAgentToolRegistration } = await import('@/lib/agent/tool-registry')
    const registration = getAgentToolRegistration('search_articles')!

    const safe = registration.renderSafeResult({
      success: true,
      data: {
        articles: [{ id: 'a', title: 'T', summary: 's', date: '2026-08-19' }],
        count: 1,
        sourcing: { excluded_unsourced: 4, scanned: 30, exhausted: true, note: 'four withheld' },
      },
    }) as { data?: { sourcing?: Record<string, unknown> } }

    expect(safe.data?.sourcing).toEqual({
      excluded_unsourced: 4,
      scanned: 30,
      exhausted: true,
      note: 'four withheld',
    })
  })

  it('and the layers really do strip — an undeclared sibling key does NOT survive', async () => {
    // Non-vacuity for the assertion above: if these layers passed everything through, the test
    // would prove nothing about the declaration.
    const { getAgentToolRegistration } = await import('@/lib/agent/tool-registry')
    const registration = getAgentToolRegistration('search_articles')!
    const safe = registration.renderSafeResult({
      success: true,
      data: { articles: [], count: 0, undeclaredSibling: 'should vanish' },
    }) as { data?: Record<string, unknown> }
    expect(safe.data).toBeDefined()
    expect(safe.data).not.toHaveProperty('undeclaredSibling')
  })
})

describe('the zero-match case is distinguishable from the all-withheld case', () => {
  it('says nothing was withheld when the library simply had no keyword match', async () => {
    const data = await search(makeClient([]))
    expect(data.count).toBe(0)
    expect(data.sourcing.excluded_unsourced).toBe(0)
    expect(data.sourcing.scanned).toBe(0)
    // The two zero-result notes must not read alike: one means "we have nothing", the other means
    // "we have some and none of them can back a piece", and the operator hears different answers.
    expect(data.sourcing.note).toMatch(/nothing was withheld/i)
  })
})
