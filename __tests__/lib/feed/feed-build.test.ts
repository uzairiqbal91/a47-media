/**
 * Tests for the U8 feed idea-card builder (src/lib/feed/build.ts) — issue #269.
 *
 * Until the builder existed nothing wrote `feed_idea_cards`, so the ideation feed
 * always returned `state:'empty'`. These pin the builder's contract end-to-end with
 * an injected mock client + a mocked ruleset (the pure rank/localize modules are
 * tested separately in rank.test.ts):
 *
 *   - clustered articles present → N idea cards upserted (the feed would render
 *     populated instead of `empty`);
 *   - ranking order: a higher-scored cluster sorts before a lower-scored one;
 *   - no-nexus story is DEMOTED (trending lane, no fabricated angle), not force-fit;
 *   - a candidate whose text hits a `fail`-severity prohibited phrase is EXCLUDED;
 *   - idempotency: a re-run for the same day writes no duplicate (upsert on the
 *     unique (workspace, cluster, for_date) key);
 *   - empty input: no clustered articles → no rows written.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

import type { ResolvedRuleset, ComplianceRule } from '@/lib/compliance/ruleset'

// The builder resolves the workspace ruleset via the store; mock it so the test
// controls the prohibited-phrase set without a DB.
const loadResolvedRuleset = vi.fn()
vi.mock('@/lib/compliance/ruleset-store', () => ({
  loadResolvedRuleset: (...args: unknown[]) => loadResolvedRuleset(...args),
}))

import { buildFeedCardsForWorkspace, type FeedArticleRow } from '@/lib/feed/build'

const WS = '11111111-1111-1111-1111-111111111111'
const JUR = 'UAE'
const DAY = '2026-06-24'

/** Build a resolved ruleset with the given prohibited phrases (default: one `fail`). */
function rulesetWith(
  phrases: Array<{ pattern: string; severity: 'warn' | 'fail' }> = [
    { pattern: 'guaranteed returns', severity: 'fail' },
  ],
): ResolvedRuleset {
  const rules: ComplianceRule[] = phrases.map((p, i) => ({
    id: `rule-${i}`,
    jurisdiction: JUR,
    format: null,
    category: null,
    ruleType: 'prohibited_phrase',
    pattern: p.pattern,
    disclaimerText: null,
    severity: p.severity,
    overridable: true,
    source: 'baseline',
  }))
  return { jurisdiction: JUR, rules, baselineRulesetId: 'base', overrideRulesetId: null }
}

type Row = Record<string, unknown>

/**
 * A chainable mock supabase client. The `feed_articles` select resolves to the
 * supplied articles; the `feed_idea_cards` upsert appends to a `store` keyed on
 * (workspace, cluster, for_date) so onConflict de-dup is faithfully modelled.
 */
function makeClient(articles: FeedArticleRow[]) {
  const store = new Map<string, Row>()
  const upsertCalls: Row[][] = []
  /**
   * Every filter the builder applies to `feed_articles`, RECORDED.
   *
   * These used to be bare passthroughs that threw their arguments away — which is
   * precisely why two bugs lived here undetected for two months (ENG-305): the
   * builder compared the workspace regulator code ('AE-CMA') against the article
   * jurisdiction tag ('UAE') and matched nothing, and it windowed on the NULLABLE
   * `published_at`, silently dropping every undated article. A mock that cannot
   * see a filter cannot fail on a wrong one, and the old suite passed green
   * against both. Assert on the QUERY, not only on the rows a stub hands back.
   */
  const filters: { eq: Array<[string, unknown]>; gte: Array<[string, unknown]>; order: Array<[string, unknown]> } = {
    eq: [],
    gte: [],
    order: [],
  }

  function builder(table: string) {
    const chain: Record<string, unknown> = {}
    const passthrough = () => chain
    for (const m of ['select', 'not', 'is', 'limit']) chain[m] = passthrough
    chain.eq = (col: string, val: unknown) => {
      if (table === 'feed_articles') filters.eq.push([col, val])
      return chain
    }
    chain.gte = (col: string, val: unknown) => {
      if (table === 'feed_articles') filters.gte.push([col, val])
      return chain
    }
    chain.order = (col: string, opts?: unknown) => {
      if (table === 'feed_articles') filters.order.push([col, opts])
      return chain
    }
    // feed_articles select is awaited directly (thenable).
    ;(chain as { then: unknown }).then = (res: (v: unknown) => unknown) => {
      if (table === 'feed_articles') return res({ data: articles, error: null })
      return res({ data: [], error: null })
    }
    chain.upsert = (rows: Row[]) => {
      if (table !== 'feed_idea_cards') return { error: null }
      upsertCalls.push(rows)
      for (const r of rows) {
        const key = `${r.client_workspace_id}|${r.cluster_id}|${r.for_date}`
        store.set(key, r) // onConflict (workspace, cluster, day) → overwrite in place
      }
      return { error: null }
    }
    return chain
  }

  return { client: { from: (t: string) => builder(t) }, store, upsertCalls, filters }
}

function article(over: Partial<FeedArticleRow>): FeedArticleRow {
  return {
    id: over.id ?? 'a',
    title: over.title ?? 'Title',
    summary: over.summary ?? 'Summary',
    cluster_id: over.cluster_id ?? 'cluster-a',
    credibility: over.credibility ?? 0.8,
    velocity: over.velocity ?? 0.2,
    published_at: over.published_at ?? '2026-06-24T00:00:00.000Z',
  }
}

describe('buildFeedCardsForWorkspace', () => {
  beforeEach(() => {
    loadResolvedRuleset.mockReset()
    loadResolvedRuleset.mockResolvedValue(rulesetWith())
  })

  it('writes N idea cards when clustered articles are present (feed would render populated)', async () => {
    const { client, store } = makeClient([
      article({ id: 'a1', cluster_id: 'c1', title: 'UAE bank earnings' }),
      article({ id: 'a2', cluster_id: 'c2', title: 'Dubai property index' }),
    ])

    const result = await buildFeedCardsForWorkspace(client as never, {
      workspaceId: WS,
      jurisdiction: JUR,
      forDate: DAY,
    })

    expect(result.candidates).toBe(2)
    expect(result.written).toBe(2)
    expect(result.filtered).toBe(0)
    expect(store.size).toBe(2)
    // Every persisted row is scoped to the workspace + day the feed route reads by.
    for (const row of store.values()) {
      expect(row.client_workspace_id).toBe(WS)
      expect(row.for_date).toBe(DAY)
    }
  })

  it('ranks the higher-scored cluster first', async () => {
    const { client, upsertCalls } = makeClient([
      // Low: thin credibility + velocity.
      article({ id: 'lo', cluster_id: 'c-low', credibility: 0.2, velocity: 0.1, title: 'Minor note' }),
      // High: strong credibility + velocity.
      article({ id: 'hi', cluster_id: 'c-high', credibility: 0.95, velocity: 0.9, title: 'Major story' }),
    ])

    await buildFeedCardsForWorkspace(client as never, { workspaceId: WS, jurisdiction: JUR, forDate: DAY })

    const rows = upsertCalls[0]
    expect(rows[0].cluster_id).toBe('c-high')
    expect(rows[1].cluster_id).toBe('c-low')
    expect(rows[0].score as number).toBeGreaterThan(rows[1].score as number)
  })

  it('demotes a high-velocity story with no local nexus (no fabricated angle)', async () => {
    const { client, store } = makeClient([
      // High velocity but text names no UAE nexus → demote, not force-fit (R13).
      article({
        id: 'g',
        cluster_id: 'c-global',
        title: 'US Fed cuts rates',
        summary: 'A purely domestic American policy move with no Gulf exposure.',
        velocity: 0.95,
        credibility: 0.9,
      }),
    ])

    await buildFeedCardsForWorkspace(client as never, { workspaceId: WS, jurisdiction: JUR, forDate: DAY })

    const row = Array.from(store.values())[0]
    expect(row.lane).toBe('trending') // demoted out of local_angle
    expect(row.localized_angle).toBeNull() // NO fabricated hook
  })

  it('keeps a high-velocity story WITH a local nexus in the local_angle lane', async () => {
    const { client, store } = makeClient([
      article({
        id: 'l',
        cluster_id: 'c-local',
        title: 'UAE central bank mirrors rate move',
        summary: 'Dubai and Abu Dhabi banks respond to the global shift.',
        velocity: 0.9,
        credibility: 0.9,
      }),
    ])

    await buildFeedCardsForWorkspace(client as never, { workspaceId: WS, jurisdiction: JUR, forDate: DAY })

    const row = Array.from(store.values())[0]
    expect(row.lane).toBe('local_angle')
    expect(row.localized_angle).toContain('the UAE')
  })

  it('EXCLUDES a candidate that hits a fail-severity prohibited phrase', async () => {
    const { client, store } = makeClient([
      article({ id: 'clean', cluster_id: 'c-ok', title: 'Sober market summary', summary: 'Numbers only.' }),
      article({
        id: 'bad',
        cluster_id: 'c-bad',
        title: 'Earn guaranteed returns now',
        summary: 'A guaranteed return scheme.',
      }),
    ])

    const result = await buildFeedCardsForWorkspace(client as never, {
      workspaceId: WS,
      jurisdiction: JUR,
      forDate: DAY,
    })

    expect(result.candidates).toBe(2)
    expect(result.written).toBe(1)
    expect(result.filtered).toBe(1)
    // The clean one is written; the prohibited one never lands in the table.
    expect(store.size).toBe(1)
    expect(Array.from(store.values())[0].cluster_id).toBe('c-ok')
  })

  it('flags a warn-severity phrase as amber (surfaced, not excluded)', async () => {
    loadResolvedRuleset.mockResolvedValue(rulesetWith([{ pattern: 'high yield', severity: 'warn' }]))
    const { client, store } = makeClient([
      article({ id: 'w', cluster_id: 'c-warn', title: 'High yield bond demand', summary: 'High yield names rally.' }),
    ])

    const result = await buildFeedCardsForWorkspace(client as never, {
      workspaceId: WS,
      jurisdiction: JUR,
      forDate: DAY,
    })

    expect(result.written).toBe(1)
    expect(result.filtered).toBe(0)
    expect(Array.from(store.values())[0].compliance_flag).toBe('amber')
  })

  it('is idempotent — a re-run for the same day writes no duplicate', async () => {
    const articles = [
      article({ id: 'a1', cluster_id: 'c1', title: 'UAE bank earnings' }),
      article({ id: 'a2', cluster_id: 'c2', title: 'Dubai property index' }),
    ]

    // First run.
    const c1 = makeClient(articles)
    await buildFeedCardsForWorkspace(c1.client as never, { workspaceId: WS, jurisdiction: JUR, forDate: DAY })
    expect(c1.store.size).toBe(2)

    // Re-run against the SAME store (same keys → upsert overwrites, no growth).
    const store = c1.store
    const upsertCalls: Row[][] = []
    const reClient = {
      from: (table: string) => {
        const chain: Record<string, unknown> = {}
        const pt = () => chain
        for (const m of ['select', 'eq', 'not', 'is', 'gte', 'order', 'limit']) chain[m] = pt
        ;(chain as { then: unknown }).then = (res: (v: unknown) => unknown) =>
          res({ data: table === 'feed_articles' ? articles : [], error: null })
        chain.upsert = (rows: Row[]) => {
          if (table === 'feed_idea_cards') {
            upsertCalls.push(rows)
            for (const r of rows) store.set(`${r.client_workspace_id}|${r.cluster_id}|${r.for_date}`, r)
          }
          return { error: null }
        }
        return chain
      },
    }

    await buildFeedCardsForWorkspace(reClient as never, { workspaceId: WS, jurisdiction: JUR, forDate: DAY })
    // Two clusters, still two rows — the unique key de-duped the re-run.
    expect(store.size).toBe(2)
    expect(upsertCalls[0]).toHaveLength(2)
  })

  it('empty input → no rows written (feed still returns empty cleanly)', async () => {
    const { client, store, upsertCalls } = makeClient([])

    const result = await buildFeedCardsForWorkspace(client as never, {
      workspaceId: WS,
      jurisdiction: JUR,
      forDate: DAY,
    })

    expect(result.candidates).toBe(0)
    expect(result.written).toBe(0)
    expect(store.size).toBe(0)
    expect(upsertCalls).toHaveLength(0)
    // The ruleset is never even resolved when there are no candidates.
    expect(loadResolvedRuleset).not.toHaveBeenCalled()
  })

  // ── ENG-305: the two bugs that would have kept the table empty even after ────
  // ── ingest was fixed. Both are properties of the QUERY, so they are asserted ─
  // ── on the recorded filters — the old passthrough mock could not see either. ─

  describe('ENG-305 — the query the builder actually issues', () => {
    it('matches articles on the feed jurisdiction TAG, not the workspace regulator code', async () => {
      // Production's only regulated workspace is 'AE-CMA'; every ingested article is
      // tagged 'UAE'. The builder compared them directly, so it matched zero rows and
      // minted zero cards no matter how healthy ingest was.
      const { client, filters } = makeClient([
        article({ id: 'a1', cluster_id: 'c1', title: 'UAE bank earnings' }),
      ])

      await buildFeedCardsForWorkspace(client as never, {
        workspaceId: WS,
        jurisdiction: 'AE-CMA',
        forDate: DAY,
      })

      const jurisdictionFilter = filters.eq.find(([col]) => col === 'jurisdiction')
      expect(jurisdictionFilter).toBeDefined()
      expect(jurisdictionFilter?.[1]).toBe('UAE')
      // The regulator code must NEVER reach the article query — no row carries it.
      expect(jurisdictionFilter?.[1]).not.toBe('AE-CMA')
    })

    it('still mints cards for an AE-CMA workspace (the end-to-end shape that was dead)', async () => {
      const { client, store } = makeClient([
        article({ id: 'a1', cluster_id: 'c1', title: 'UAE central bank sets rate' }),
        article({ id: 'a2', cluster_id: 'c2', title: 'Dubai property index climbs' }),
      ])

      const result = await buildFeedCardsForWorkspace(client as never, {
        workspaceId: WS,
        jurisdiction: 'AE-CMA',
        forDate: DAY,
      })

      expect(result.written).toBe(2)
      expect(store.size).toBe(2)
    })

    it('passes the ORIGINAL regulator code to the ruleset resolver, not the feed tag', async () => {
      // Only the article query is translated. The compliance ruleset is per-regulator,
      // so resolving it against 'UAE' would screen against the wrong rulebook.
      const { client } = makeClient([article({ id: 'a1', cluster_id: 'c1' })])

      await buildFeedCardsForWorkspace(client as never, {
        workspaceId: WS,
        jurisdiction: 'AE-CMA',
        forDate: DAY,
      })

      expect(loadResolvedRuleset).toHaveBeenCalledWith(expect.anything(), WS, 'AE-CMA')
    })

    it('windows on created_at, NEVER on the nullable published_at', async () => {
      // `.gte()` on a nullable column silently drops every NULL row. MEED — one of the
      // four live sources — publishes no <pubDate> at all, so windowing on published_at
      // discards that entire source without a trace.
      const { client, filters } = makeClient([article({ id: 'a1', cluster_id: 'c1' })])

      await buildFeedCardsForWorkspace(client as never, {
        workspaceId: WS,
        jurisdiction: 'AE-CMA',
        forDate: DAY,
      })

      const gteColumns = filters.gte.map(([col]) => col)
      expect(gteColumns).toContain('created_at')
      expect(gteColumns).not.toContain('published_at')
    })

    it('orders by created_at so the row cap does not cut the UNDATED rows first', async () => {
      // The cap and the ordering are one mechanism, not two. `published_at DESC NULLS LAST` put
      // every undated row at the very back of the result — harmless only while the whole window
      // fitted inside MAX_BUILD_ARTICLES. ENG-551 removed that slack (ingest every 30 minutes plus
      // each client's own feeds), and once the LIMIT bites, "sorts last" IS "excluded". MEED
      // publishes no <pubDate>, so the old ordering turned "this source has no dates" into "this
      // source is never built from" — exactly what the created_at WINDOW was written to prevent.
      const { client, filters } = makeClient([article({ id: 'a1', cluster_id: 'c1' })])

      await buildFeedCardsForWorkspace(client as never, {
        workspaceId: WS,
        jurisdiction: 'AE-CMA',
        forDate: DAY,
      })

      const orderColumns = filters.order.map(([col]) => col)
      // created_at is NOT NULL, so it ranks dated and undated rows on one scale.
      expect(orderColumns).toContain('created_at')
      const createdOrder = filters.order.find(([col]) => col === 'created_at')
      expect(createdOrder?.[1]).toMatchObject({ ascending: false })
      // published_at must not be the sort key: it is the nullable column, and sorting on it is what
      // sent an entire source to the tail.
      expect(orderColumns).not.toContain('published_at')
    })

    it('keeps building undated rows even when the result fills the cap', async () => {
      // The end-to-end statement of the same property: a run whose read comes back full still
      // mints a card for a dateless article, rather than that article being the one the cap ate.
      const rows = [
        article({ id: 'meed-1', cluster_id: 'c-meed', title: 'EGA restoration reaches 25%', published_at: null }),
        ...Array.from({ length: 5 }, (_, i) =>
          article({ id: `dated-${i}`, cluster_id: `c-${i}`, title: `Dated story ${i}` }),
        ),
      ]
      const { client, store } = makeClient(rows)

      const result = await buildFeedCardsForWorkspace(client as never, {
        workspaceId: WS,
        jurisdiction: 'AE-CMA',
        forDate: DAY,
      })

      expect(result.written).toBe(6)
      expect(Array.from(store.values()).map((r) => r.cluster_id)).toContain('c-meed')
    })

    it('mints a card for an article with NO published_at (the MEED case)', async () => {
      const { client, store } = makeClient([
        article({ id: 'meed-1', cluster_id: 'c-meed', title: 'EGA restoration reaches 25%', published_at: null }),
      ])

      const result = await buildFeedCardsForWorkspace(client as never, {
        workspaceId: WS,
        jurisdiction: 'AE-CMA',
        forDate: DAY,
      })

      expect(result.written).toBe(1)
      expect(Array.from(store.values())[0].cluster_id).toBe('c-meed')
    })
  })
})
