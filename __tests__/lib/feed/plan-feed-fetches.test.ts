/**
 * ENG-551 — the ingest run's source list is a UNION, deduplicated, and bounded.
 *
 * Three properties, each of which is a real outage if it breaks:
 *
 *   union    — a client feed that never joins the list is a client whose morning run has nothing to
 *              pick from, while `feed_articles` looks perfectly healthy.
 *   dedupe   — ten clients on Khaleej Times must cost ONE fetch and produce ONE slug. `feed_articles`
 *              is unique on `source_url`, so a second slug for the same feed inserts nothing and
 *              leaves that workspace reading an empty list forever.
 *   bound    — the cron has a 300 s ceiling and a 10 s per-fetch timeout. An unbounded list is cut
 *              off by the platform mid-run, which looks exactly like the tail of the list being dead.
 */
import { describe, it, expect } from 'vitest'

import {
  UAE_BASELINE_SOURCES,
  planFeedFetches,
  baselineSourceForFeedUrl,
  type FeedSource,
  type WorkspaceFeedSourceForIngest,
} from '@/lib/feed/sources'

const BASELINE: FeedSource[] = [
  { id: 'base-a', name: 'Base A', url: 'https://base-a.test/rss', jurisdiction: 'UAE', credibility: 0.75 },
  { id: 'base-b', name: 'Base B', url: 'https://base-b.test/rss', jurisdiction: 'UAE', credibility: 0.7 },
]

function row(
  over: Partial<WorkspaceFeedSourceForIngest> & Pick<WorkspaceFeedSourceForIngest, 'id' | 'feed_url'>,
): WorkspaceFeedSourceForIngest {
  return {
    source_slug: 'slug-for-' + over.id,
    jurisdiction: 'UAE',
    credibility: 0.8,
    last_fetched_at: null,
    ...over,
  }
}

describe('planFeedFetches — the union', () => {
  it('fetches the baseline AND every enabled client feed', () => {
    const plan = planFeedFetches(
      BASELINE,
      [row({ id: 'r1', feed_url: 'https://client-one.test/feed' })],
      20,
    )
    expect(plan.map((p) => p.source.url)).toEqual([
      'https://base-a.test/rss',
      'https://base-b.test/rss',
      'https://client-one.test/feed',
    ])
  })

  it('carries the ROW\'s slug, jurisdiction and credibility onto a client feed', () => {
    const plan = planFeedFetches(
      [],
      [
        row({
          id: 'r1',
          feed_url: 'https://client-one.test/feed',
          source_slug: 'client-one-test-feed',
          jurisdiction: 'SA',
          credibility: 0.55,
        }),
      ],
      20,
    )
    expect(plan[0].source).toMatchObject({
      id: 'client-one-test-feed',
      url: 'https://client-one.test/feed',
      jurisdiction: 'SA',
      credibility: 0.55,
    })
    expect(plan[0].fromBaseline).toBe(false)
    expect(plan[0].workspaceFeedIds).toEqual(['r1'])
  })

  it('falls back to UAE / 0.8 when a row carries nulls, rather than writing null onto an article', () => {
    const plan = planFeedFetches(
      [],
      [row({ id: 'r1', feed_url: 'https://c.test/f', jurisdiction: null, credibility: null })],
      20,
    )
    expect(plan[0].source.jurisdiction).toBe('UAE')
    expect(plan[0].source.credibility).toBe(0.8)
  })

  it('skips a row whose URL no longer parses instead of guessing at it', () => {
    const plan = planFeedFetches([], [row({ id: 'bad', feed_url: 'not a url' })], 20)
    expect(plan).toEqual([])
  })
})

describe('planFeedFetches — the dedupe', () => {
  it('collapses ten workspaces on one feed into ONE fetch that stamps all ten rows', () => {
    const rows = Array.from({ length: 10 }, (_, i) =>
      row({ id: `r${i}`, feed_url: 'https://khaleejtimes.test/uae.rss', source_slug: 'kt' }),
    )
    const plan = planFeedFetches([], rows, 20)

    expect(plan).toHaveLength(1)
    expect(plan[0].workspaceFeedIds).toHaveLength(10)
    expect(new Set(plan[0].workspaceFeedIds).size).toBe(10)
  })

  it('treats the same feed typed four different ways as one feed', () => {
    const plan = planFeedFetches(
      [],
      [
        row({ id: 'a', feed_url: 'https://www.paper.test/feed' }),
        row({ id: 'b', feed_url: 'https://paper.test/feed/' }),
        row({ id: 'c', feed_url: 'https://PAPER.test/feed#top' }),
        row({ id: 'd', feed_url: 'https://paper.test/feed?utm_source=x' }),
      ],
      20,
    )
    expect(plan).toHaveLength(1)
    expect(plan[0].workspaceFeedIds.sort()).toEqual(['a', 'b', 'c', 'd'])
  })

  it('lets the BASELINE own the identity when a client adds a URL we already ingest', () => {
    // The articles for that URL are already stored under the baseline id. If the client's row won,
    // the workspace would filter on a slug no feed_articles row carries.
    const plan = planFeedFetches(
      BASELINE,
      [row({ id: 'r1', feed_url: 'https://www.base-a.test/rss/', source_slug: 'base-a-test-rss' })],
      20,
    )
    expect(plan).toHaveLength(2)
    const collided = plan.find((p) => p.source.url === 'https://base-a.test/rss')!
    expect(collided.source.id).toBe('base-a')
    expect(collided.fromBaseline).toBe(true)
    // …and the client's row is STILL stamped, so its status line stays honest.
    expect(collided.workspaceFeedIds).toEqual(['r1'])
  })

  it('baselineSourceForFeedUrl is the lookup addWorkspaceFeed uses to agree with that decision', () => {
    const real = UAE_BASELINE_SOURCES[0]
    expect(baselineSourceForFeedUrl(real.url)?.id).toBe(real.id)
    // Typed differently, still the same baseline feed.
    expect(baselineSourceForFeedUrl(real.url.replace('https://www.', 'https://'))?.id).toBe(real.id)
    expect(baselineSourceForFeedUrl('https://nothing.test/feed')).toBeNull()
    expect(baselineSourceForFeedUrl('not a url')).toBeNull()
  })
})

describe('planFeedFetches — the per-tick bound', () => {
  it('never returns more than the cap', () => {
    const rows = Array.from({ length: 50 }, (_, i) =>
      row({ id: `r${i}`, feed_url: `https://feed-${i}.test/rss` }),
    )
    expect(planFeedFetches(BASELINE, rows, 20)).toHaveLength(20)
    expect(planFeedFetches(BASELINE, rows, 3)).toHaveLength(3)
    expect(planFeedFetches(BASELINE, rows, 0)).toHaveLength(0)
  })

  it('takes the OLDEST last_fetched_at first, with a never-fetched feed ahead of all of them', () => {
    const rows = [
      row({ id: 'recent', feed_url: 'https://recent.test/f', last_fetched_at: '2026-09-05T10:00:00Z' }),
      row({ id: 'oldest', feed_url: 'https://oldest.test/f', last_fetched_at: '2026-09-01T10:00:00Z' }),
      row({ id: 'never', feed_url: 'https://never.test/f', last_fetched_at: null }),
      row({ id: 'middle', feed_url: 'https://middle.test/f', last_fetched_at: '2026-09-03T10:00:00Z' }),
    ]
    const plan = planFeedFetches([], rows, 4)
    expect(plan.map((p) => p.workspaceFeedIds[0])).toEqual(['never', 'oldest', 'middle', 'recent'])
  })

  it('drops the most-recently-fetched feeds when the cap bites, so a skipped feed sorts earlier next tick', () => {
    const rows = [
      row({ id: 'a', feed_url: 'https://a.test/f', last_fetched_at: '2026-09-05T10:00:00Z' }),
      row({ id: 'b', feed_url: 'https://b.test/f', last_fetched_at: '2026-09-01T10:00:00Z' }),
      row({ id: 'c', feed_url: 'https://c.test/f', last_fetched_at: null }),
    ]
    const plan = planFeedFetches([], rows, 2)
    expect(plan.map((p) => p.workspaceFeedIds[0])).toEqual(['c', 'b'])
  })

  it('keeps the baseline inside the cap — it sorts with the never-fetched group', () => {
    // Baseline sources are static and have no row to stamp, so they can never age out of the front
    // of the queue. With four of them against a cap of twenty that is the intent, not an accident.
    const rows = Array.from({ length: 100 }, (_, i) =>
      row({ id: `r${i}`, feed_url: `https://feed-${i}.test/rss`, last_fetched_at: null }),
    )
    const plan = planFeedFetches(BASELINE, rows, 5)
    expect(plan.filter((p) => p.fromBaseline).map((p) => p.source.id)).toEqual(['base-a', 'base-b'])
    expect(plan).toHaveLength(5)
  })

  it('orders deterministically when two rows tie on last_fetched_at', () => {
    const at = '2026-09-04T00:00:00.000Z'
    const rows = [
      row({ id: 'zzz', feed_url: 'https://z.test/f', last_fetched_at: at }),
      row({ id: 'aaa', feed_url: 'https://a.test/f', last_fetched_at: at }),
    ]
    expect(planFeedFetches([], rows, 5).map((p) => p.workspaceFeedIds[0])).toEqual(['aaa', 'zzz'])
    // The reversed input must not reverse the plan.
    expect(planFeedFetches([], [...rows].reverse(), 5).map((p) => p.workspaceFeedIds[0])).toEqual([
      'aaa',
      'zzz',
    ])
  })
})
