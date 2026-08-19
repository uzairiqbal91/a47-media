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

/** Evaluate one `col.op.value` PostgREST condition against a row. */
function condMatches(cond: string, row: NewsRow): boolean {
  const first = cond.indexOf('.')
  const second = cond.indexOf('.', first + 1)
  const col = cond.slice(0, first)
  const op = cond.slice(first + 1, second)
  const val = cond.slice(second + 1)
  const cell = (row as unknown as Record<string, unknown>)[col]
  if (op === 'eq') return String(cell ?? '') === val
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
      const b: Record<string, unknown> = {}
      b.select = () => b
      b.or = (expr: string) => {
        orGroups.push(expr.split(','))
        return b
      }
      b.gte = (_col: string, val: string) => {
        gteVal = val
        return b
      }
      b.order = () => b
      // capture for assertions
      ;(b as Record<string, unknown>).__state = { orGroups, get gteVal() { return gteVal } }
      // ENG-298 R1/KTD1 — the executor pages with `.range()` now (it filters unsourced rows in app
      // code and keeps reading until it has ten sourced matches), so the mock answers ranges.
      b.range = (from: number, to: number) => {
        const rows = fixture.filter((row) => {
          if (gteVal && row.date < gteVal) return false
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

  it('escapes %/_ so they stay literal (no accidental wildcard / injection)', async () => {
    const fixture: NewsRow[] = [
      // Should NOT match "50%" — the % must be literal, not a wildcard that matches everything.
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
    expect(ids).toEqual(['lit']) // only the literal "50%" row; the escaped % did not match everything
  })
})
