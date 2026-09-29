/**
 * search_articles executor — light robust search (#349a / R2).
 *
 * The tool must match beyond a raw title substring (tokenized title+summary), keep the exact same
 * corpus + privacy filter (`source_type = editorial OR publisher_id = me`), keep the `recency_days`
 * clamp, and keep `%`/`_` escaping. The load-bearing PostgREST footgun is that the tokenized search
 * must be its OWN `.or()` group — merged into the privacy `.or()` it flattens to one disjunction and
 * a foreign publisher's article leaks. To prove that, the news mock here actually EVALUATES the
 * filters (two `.or()` groups AND-combine) against an in-memory fixture, rather than rubber-stamping.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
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

const USER_ID = 'user-me'
const WORKSPACE_ID = 'ws-1'

interface NewsRow {
  news_id: string
  title: string
  summary: string | null
  date: string
  source_type: string
  publisher_id: string | null
  /**
   * ENG-298 R1 — the search returns SOURCED articles only, so every fixture row here declares its
   * sources. The sourced-only behaviour has its own suite
   * (`__tests__/lib/agent/search-articles-sourcing.test.ts`); these rows carry one source so the
   * filter/paging concerns this file owns stay the only variable.
   */
  sources: unknown
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** Faithful-enough ilike → RegExp: `%`=any run, `_`=any char, `\%`/`\_` = literal, case-insensitive. */
function ilikeToRegex(pattern: string): RegExp {
  let re = ''
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i]
    if (c === '\\' && i + 1 < pattern.length) {
      re += escapeRegex(pattern[i + 1])
      i++
      continue
    }
    if (c === '%') re += '.*'
    else if (c === '_') re += '.'
    else re += escapeRegex(c)
  }
  return new RegExp('^' + re + '$', 'i')
}

/**
 * ENG-336 — a stand-in for `search_tsv @@ websearch_to_tsquery('english', …)`.
 *
 * Deliberately crude, and the crudeness is the point: it models the TWO properties the change turns
 * on, and nothing else it cannot honestly reproduce.
 *
 *  1. LEXEMES, not substrings — a term matches a whole word. This is what stops `DAP` matching
 *     `HKDAP`, the false positive the ticket named.
 *  2. AND across terms — `websearch_to_tsquery` conjoins, so adding a word narrows. The old
 *     `ilike` path ORed them, which is how "AI regulation" matched 21,694 of 30,258 production rows.
 *
 * It does NOT reproduce Postgres's real English stemmer (only a plural fold), its stop-word list, or
 * `search_tsv`'s A/B/C weighting — none of which change whether a row matches, only its rank, and
 * this executor orders by date rather than rank. A test that depended on real stemming would be
 * lying about what this fake can prove; the production behaviour was measured directly against the
 * corpus and those figures are in the executor's comment.
 */
function lexemes(text: string): string[] {
  return (text.toLowerCase().match(/[a-z0-9]+/g) ?? []).map((w) =>
    w.replace(/ies$/, 'y').replace(/(?<=.{3})(es|s)$/, ''),
  )
}

function textSearchMatches(query: string, row: NewsRow): boolean {
  const searchable = [
    row.title,
    row.summary ?? '',
    (row as unknown as { category?: string }).category ?? '',
    ((row as unknown as { topic_tags?: string[] }).topic_tags ?? []).join(' '),
  ].join(' ')
  const have = new Set(lexemes(searchable))
  const want = lexemes(query)
  // An empty tsquery matches nothing in Postgres; the executor guards that case before calling.
  return want.length > 0 && want.every((term) => have.has(term))
}

/** Evaluate one `col.op.value` PostgREST condition against a row. */
function condMatches(cond: string, row: NewsRow): boolean {
  const first = cond.indexOf('.')
  const second = cond.indexOf('.', first + 1)
  const col = cond.slice(0, first)
  const op = cond.slice(first + 1, second)
  const val = cond.slice(second + 1)
  const cell = (row as unknown as Record<string, unknown>)[col]
  if (op === 'eq') return String(cell ?? '') === val
  // ENG-893 — the shared article-pool predicate: `is.null` and `neq` (NULL is never "not equal").
  if (op === 'is') return val === 'null' ? cell == null : String(cell) === val
  if (op === 'neq') return cell != null && String(cell) !== val
  if (op === 'ilike') return ilikeToRegex(val).test(String(cell ?? ''))
  throw new Error(`unhandled op ${op}`)
}

/**
 * Chainable client. `client_workspaces` returns agent_config for the tool-policy gate; `news` records
 * every `.or()` group + `.gte()` and, when awaited, applies them (groups AND-combine, conditions OR
 * within a group) to the fixture — so a leak from a flattened `.or()` would actually show up.
 */
function makeClient(fixture: NewsRow[]): SupabaseClient {
  return {
    from(table: string) {
      if (table === 'client_workspaces') {
        const b: Record<string, unknown> = {}
        const chain = () => b
        b.select = chain
        b.eq = chain
        b.single = () => Promise.resolve({ data: { agent_config: {} }, error: null })
        b.maybeSingle = b.single
        return b
      }
      // news
      const orGroups: string[][] = []
      let gteVal: string | null = null
      let ftsQuery: string | null = null
      let ftsColumn: string | null = null
      let ftsOptions: { type?: string; config?: string } | null = null
      const b: Record<string, unknown> = {}
      b.select = () => b
      b.or = (expr: string) => {
        orGroups.push(expr.split(','))
        return b
      }
      // ENG-336 — the keyword filter is now full-text and arrives on its OWN call, exactly like the
      // privacy `.or()`. Recorded separately so the AND-combination below is real: a textSearch
      // folded into the privacy disjunction would leak a foreign publisher's article, which is the
      // footgun this file exists to guard.
      b.textSearch = (col: string, query: string, opts?: { type?: string; config?: string }) => {
        ftsColumn = col
        ftsQuery = query
        ftsOptions = opts ?? null
        return b
      }
      b.gte = (_col: string, val: string) => {
        gteVal = val
        return b
      }
      b.order = () => b
      // capture for assertions
      ;(b as Record<string, unknown>).__state = {
        orGroups,
        get gteVal() { return gteVal },
        get ftsQuery() { return ftsQuery },
        get ftsColumn() { return ftsColumn },
        get ftsOptions() { return ftsOptions },
      }
      // ENG-298 R1/KTD1 — the executor pages with `.range()` now (it filters unsourced rows in app
      // code and keeps reading until it has ten sourced matches), so the mock answers ranges.
      b.range = (from: number, to: number) => {
        const rows = fixture.filter((row) => {
          if (gteVal && row.date < gteVal) return false
          // The keyword filter AND-combines with every `.or()` group — it never joins one.
          if (ftsQuery !== null && !textSearchMatches(ftsQuery, row)) return false
          return orGroups.every((group) => group.some((cond) => condMatches(cond, row)))
        })
        return Promise.resolve({ data: rows.slice(from, to + 1), error: null })
      }
      return b
    },
  } as unknown as SupabaseClient
}

beforeEach(() => vi.clearAllMocks())

const TODAY = new Date().toISOString()
const SOURCED = [{ url: 'https://reuters.com/a' }]

describe('search_articles — light robust search', () => {
  it('matches an article whose query words are split across title and summary (fails title-only)', async () => {
    const fixture: NewsRow[] = [
      {
        news_id: 'a1',
        title: 'Central bank holds rates',
        summary: 'Analysts weigh the inflation outlook',
        date: TODAY,
        source_type: 'editorial',
        publisher_id: null,
        sources: SOURCED,
      },
    ]
    const res = await executeAgentTool(
      'search_articles',
      { keywords: 'rates inflation' },
      WORKSPACE_ID,
      USER_ID,
      makeClient(fixture),
    )
    expect(res.success).toBe(true)
    // "rates" is only in the title, "inflation" only in the summary — the old title-only
    // `%rates inflation%` matched neither; tokenized OR across both fields finds it.
    expect((res.data as { articles: unknown[] }).articles).toHaveLength(1)
  })

  it('ENG-893 — an own-copy grounding row is never a library article, and a NULL source_type is still one', async () => {
    const fixture = [
      { news_id: 'own', title: 'Rates and inflation: our view', summary: 'rates inflation', date: TODAY, source_type: 'operator_copy', publisher_id: USER_ID, sources: SOURCED },
      { news_id: 'legacy', title: 'Rates inflation legacy', summary: 'rates inflation', date: TODAY, source_type: null, publisher_id: USER_ID, sources: SOURCED },
    ] as unknown as NewsRow[]
    const client = makeClient(fixture)
    const res = await executeAgentTool('search_articles', { keywords: 'rates inflation' }, WORKSPACE_ID, USER_ID, client)
    expect(res.success).toBe(true)
    expect((res.data as { articles: Array<{ id: string }> }).articles.map((article) => article.id)).toEqual(['legacy'])
  })

  it('preserves the privacy filter: a foreign publisher\'s matching non-editorial article never returns', async () => {
    const fixture: NewsRow[] = [
      // matches the query tokens, but belongs to ANOTHER publisher and is not editorial
      {
        news_id: 'foreign',
        title: 'Secret rates memo',
        summary: 'confidential inflation note',
        date: TODAY,
        source_type: 'user',
        publisher_id: 'someone-else',
        sources: SOURCED,
      },
    ]
    const res = await executeAgentTool(
      'search_articles',
      { keywords: 'rates inflation' },
      WORKSPACE_ID,
      USER_ID,
      makeClient(fixture),
    )
    expect(res.success).toBe(true)
    // If the search were merged into the privacy `.or()`, this foreign row would leak.
    expect((res.data as { articles: unknown[] }).articles).toHaveLength(0)
  })

  it('keeps my own non-editorial articles visible (publisher_id branch preserved)', async () => {
    const fixture: NewsRow[] = [
      {
        news_id: 'mine',
        title: 'My rates draft',
        summary: 'inflation notes',
        date: TODAY,
        source_type: 'user',
        publisher_id: USER_ID,
        sources: SOURCED,
      },
    ]
    const res = await executeAgentTool(
      'search_articles',
      { keywords: 'rates' },
      WORKSPACE_ID,
      USER_ID,
      makeClient(fixture),
    )
    expect((res.data as { articles: Array<{ id: string }> }).articles.map((a) => a.id)).toEqual(['mine'])
  })

  it('a metacharacter in the query narrows the search, and can never widen it', async () => {
    // ENG-336 — this used to assert that `%` and `_` were ESCAPED before reaching an `ilike`
    // pattern, where an unescaped `%` matched every row. There is no `ilike` any more, so the
    // mechanism is gone; the property it protected is not, and is worth keeping under the new one.
    // `websearch_to_tsquery` treats punctuation as a separator rather than an operator, so `50%`
    // searches for the lexeme `50` — it cannot become a wildcard, and it cannot inject a filter.
    const fixture: NewsRow[] = [
      // Must NOT come back for a `50%` query: nothing in it says 50.
      { news_id: 'wild', title: 'plain title', summary: 'plain summary', date: TODAY, source_type: 'editorial', publisher_id: null, sources: SOURCED },
      { news_id: 'lit', title: 'Up 50% today', summary: null, date: TODAY, source_type: 'editorial', publisher_id: null, sources: SOURCED },
    ]
    const res = await executeAgentTool(
      'search_articles',
      { keywords: '50%' },
      WORKSPACE_ID,
      USER_ID,
      makeClient(fixture),
    )
    const ids = (res.data as { articles: Array<{ id: string }> }).articles.map((a) => a.id)
    // Only the row that actually says 50. If `%` widened the match, `plain` would be here too.
    expect(ids).toEqual(['lit'])
  })

  it('adding a word NARROWS the result — the AND semantics the ilike path inverted', async () => {
    // The measured heart of ENG-336. Under `ilike` ANY-token, a second word could only ever ADD
    // rows: "AI regulation" matched 21,694 of 30,258 production rows, because every article
    // mentioning AI *or* regulation qualified. Under `websearch_to_tsquery` both terms are required.
    const fixture: NewsRow[] = [
      { news_id: 'both', title: 'AI regulation advances in Brussels', summary: null, date: TODAY, source_type: 'editorial', publisher_id: null, sources: SOURCED },
      { news_id: 'ai-only', title: 'AI adoption climbs among Gulf banks', summary: null, date: TODAY, source_type: 'editorial', publisher_id: null, sources: SOURCED },
      { news_id: 'reg-only', title: 'Banking regulation tightens', summary: null, date: TODAY, source_type: 'editorial', publisher_id: null, sources: SOURCED },
    ]

    const one = await executeAgentTool('search_articles', { keywords: 'regulation' }, WORKSPACE_ID, USER_ID, makeClient(fixture))
    const two = await executeAgentTool('search_articles', { keywords: 'AI regulation' }, WORKSPACE_ID, USER_ID, makeClient(fixture))

    const ids = (r: typeof one) => (r.data as { articles: Array<{ id: string }> }).articles.map((a) => a.id)
    expect(ids(one).sort()).toEqual(['both', 'reg-only'])
    expect(ids(two)).toEqual(['both'])
    expect(ids(two).length).toBeLessThan(ids(one).length)
  })

  it('matches whole words, so DAP does not find HKDAP', async () => {
    // The exact false positive ENG-336 named. Verified against production the same day: a `DAP`
    // search matched 570 editorial rows under `ilike` and 1 under full-text, and the row below is
    // the real headline that made the ticket's point.
    const fixture: NewsRow[] = [
      { news_id: 'hkdap', title: 'HashKey Exchange tests HKDAP stablecoin for insurance payments', summary: null, date: TODAY, source_type: 'editorial', publisher_id: null, sources: SOURCED },
      { news_id: 'dap', title: "Malaysia's DAP Votes to Remain in Unity Government", summary: null, date: TODAY, source_type: 'editorial', publisher_id: null, sources: SOURCED },
    ]

    const res = await executeAgentTool('search_articles', { keywords: 'DAP' }, WORKSPACE_ID, USER_ID, makeClient(fixture))

    const ids = (res.data as { articles: Array<{ id: string }> }).articles.map((a) => a.id)
    expect(ids).toEqual(['dap'])
  })
})
