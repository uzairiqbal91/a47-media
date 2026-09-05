/**
 * ENG-447 U8 (R17, KTD10) — the tile's numbers.
 *
 * The load-bearing assertions, each naming what it kills:
 *   - the rate is computed from `shippedFired`, NOT `fired`: a mutation swapping them makes a
 *     successful switch-on read as no change at all;
 *   - a shipped-config record is excluded: without the partition the seven-day window mixes
 *     pre-flip pieces nothing edited with post-flip pieces something did;
 *   - a query error renders `failed`, never zeros: zero tells and no data look identical in a
 *     headline figure;
 *   - "left in" is de-duplicated by pattern id, so a tell both stages recorded cannot make the
 *     unsafe-to-fix count exceed the tells actually in the text.
 */

import { describe, expect, it, vi } from 'vitest'

import { SLOP_FILTER_MARKER_KEY, SLOP_RECORD_KEY, emptyRecord, type SlopChangeRecord } from '@/lib/content/slop/record'
import { CONSTRAINT_ENFORCEMENT_KEY } from '@/lib/content/slop/enforce-constraints'
import type { SeamId } from '@/lib/content/slop/seam-ceilings'
import {
  SLOP_LIVE_FLIP_DATE,
  SLOP_TELLS_WINDOW_DAYS,
  aggregateSlopTells,
  leftInPatternIds,
  loadSlopTells,
  type SlopTellsRow,
} from './slop-tells'

const record = (over: Partial<SlopChangeRecord> = {}): SlopChangeRecord => ({
  ...emptyRecord({ filteredAt: '2026-08-29T00:00:00.000Z', configName: 'live', surface: 'written' }),
  ...over,
})

const runWith = (
  entries: Partial<Record<SeamId, SlopChangeRecord>>,
  loop?: Partial<Record<SeamId, unknown>>,
): SlopTellsRow => ({
  metadata: {
    // A real row carries the marker bag beside the record bag; the loader must read past it.
    [SLOP_FILTER_MARKER_KEY]: { 'pipeline-text': { filtered_at: 'x', version: 1 } },
    [SLOP_RECORD_KEY]: entries,
    ...(loop === undefined ? {} : { [CONSTRAINT_ENFORCEMENT_KEY]: loop }),
  },
})

describe('aggregateSlopTells', () => {
  it('computes the rate from shippedFired, never from fired', () => {
    // THE mutation this file exists to kill. `fired` counts the writer's DRAFT, which a
    // post-generation filter never lowers — so a tile built on it prints a flat line through a
    // completely successful switch-on. Three em dashes found, none shipped: the rate is zero.
    const rows = [
      runWith({
        'pipeline-text': record({
          words: 1000,
          fired: [{ patternId: 'em-dash', instances: 3 }],
          shippedFired: [],
        }),
      }),
    ]
    const totals = aggregateSlopTells(rows)
    expect(totals.tells).toBe(0)
    expect(totals.per1000).toBe(0)
    expect(totals.words).toBe(1000)
  })

  it('does NOT count the four lens measuring rules — they are house style, not AI tells', () => {
    // R2 draws this line and `catalogue.ts` states it: "The four lens constraints are not tells: a
    // 27-word sentence is a house-style violation, not evidence a machine wrote the piece." The
    // filter's `shippedFired` is a scan with the WHOLE resolved rule set, so it necessarily carries
    // them; the tile has to drop them, or a tile labelled "AI tells" reports a number a third of
    // which is not AI tells.
    //
    // Measured on 12 real live-client articles while building this: 50 of 137 residual flags were
    // `lens-sentence-too-long` / `lens-paragraph-too-long` — a 36% inflation of the headline.
    const rows = [
      runWith({
        'pipeline-text': record({
          words: 1000,
          shippedFired: [
            { patternId: 'lens-sentence-too-long', instances: 49 },
            { patternId: 'lens-paragraph-too-long', instances: 1 },
            { patternId: 'rule-of-three', instances: 3 },
          ],
          unfiltered: [
            { patternId: 'lens-sentence-too-long', start: 0, end: 1, match: 'x', reason: 'detect-only' },
          ],
        }),
      }),
    ]
    const totals = aggregateSlopTells(rows)
    expect(totals.tells).toBe(3)
    // …and they cannot sneak in through the "left in" column either.
    expect(totals.leftIn).toBe(0)
  })

  it('pools the rate over all words rather than averaging the per-seam rates', () => {
    // A 2,000-word article and a 30-word caption are not two equal observations of the same thing.
    const rows = [
      runWith({ 'pipeline-text': record({ words: 2000, shippedFired: [{ patternId: 'em-dash', instances: 2 }] }) }),
      runWith({ carousel: record({ words: 30, shippedFired: [{ patternId: 'rule-of-three', instances: 1 }] }) }),
    ]
    const totals = aggregateSlopTells(rows)
    expect(totals.words).toBe(2030)
    expect(totals.tells).toBe(3)
    expect(totals.per1000).toBeCloseTo((3 / 2030) * 1000, 6)
    // The naive average of 1.0 and 33.3 would be 17.2 — an order of magnitude out.
    expect(totals.per1000).toBeLessThan(2)
  })

  it('splits by output type, busiest first', () => {
    const rows = [
      runWith({ 'pipeline-text': record({ words: 800, shippedFired: [{ patternId: 'em-dash', instances: 1 }] }) }),
      runWith({ 'pipeline-text': record({ words: 900, shippedFired: [] }) }),
      runWith({ carousel: record({ words: 100, shippedFired: [{ patternId: 'rule-of-three', instances: 2 }] }) }),
    ]
    const totals = aggregateSlopTells(rows)
    expect(totals.bySeam.map((s) => s.seam)).toEqual(['pipeline-text', 'carousel'])
    expect(totals.bySeam[0]!.pieces).toBe(2)
    expect(totals.bySeam[0]!.words).toBe(1700)
    expect(totals.bySeam[1]!.tells).toBe(2)
  })

  it('excludes a shipped-config record — the partition IS the post-flip window', () => {
    // Without this the trailing seven days mixes pre-flip pieces nothing edited with post-flip
    // pieces something did, and the headline drifts for a week after every flip while the window
    // slides across the boundary.
    const rows = [
      runWith({ 'pipeline-text': record({ words: 1000, shippedFired: [{ patternId: 'em-dash', instances: 5 }] }) }),
      runWith({
        'pipeline-text': record({
          configName: 'shipped',
          words: 1000,
          shippedFired: [{ patternId: 'em-dash', instances: 50 }],
        }),
      }),
    ]
    const totals = aggregateSlopTells(rows)
    expect(totals.pieces).toBe(1)
    expect(totals.tells).toBe(5)
    expect(totals.words).toBe(1000)
  })

  it('counts a pattern as LEFT IN only when it was recorded unrepairable AND is still in the text', () => {
    const rows = [
      runWith({
        'pipeline-text': record({
          words: 1000,
          shippedFired: [
            { patternId: 'em-dash', instances: 2 },
            { patternId: 'rule-of-three', instances: 1 },
          ],
          // The dash was left in for a stated reason; the rule-of-three simply shipped.
          unfiltered: [
            { patternId: 'em-dash', start: 0, end: 1, match: '—', reason: 'rewrite-cap' },
          ],
        }),
      }),
    ]
    const totals = aggregateSlopTells(rows)
    expect(totals.tells).toBe(3)
    expect(totals.leftIn).toBe(2)
  })

  it('left-in counts INSTANCES of the surviving pattern, not how many patterns were recorded', () => {
    // Mutation this kills: `leftIn += recorded.size` instead of the surviving pattern's instance
    // count. It survives every other case in this file by coincidence — one recorded pattern with
    // one instance gives the same answer either way. Here two patterns were recorded unrepairable,
    // only one survived the final re-scan, and it survived three times: the honest answer is 3, and
    // the mutant says 2.
    const rows = [
      runWith({
        'pipeline-text': record({
          words: 1000,
          shippedFired: [{ patternId: 'em-dash', instances: 3 }],
          unfiltered: [
            { patternId: 'em-dash', start: 0, end: 1, match: '—', reason: 'ambiguous' },
            // Recorded, then repaired by the loop — so it is NOT in the shipped text.
            { patternId: 'rule-of-three', start: 5, end: 9, match: 'a, b, c', reason: 'structural' },
          ],
        }),
      }),
    ]
    const totals = aggregateSlopTells(rows)
    expect(totals.tells).toBe(3)
    expect(totals.leftIn).toBe(3)
  })

  it('a pattern the LOOP repaired is not counted as left in, however loudly it recorded finding it', () => {
    // `shippedFired` is the re-scan of the final text, so it is the arbiter. The loop's own record
    // says what it FOUND; only what survives counts.
    const rows = [
      runWith(
        { 'pipeline-text': record({ words: 500, shippedFired: [] }) },
        {
          'pipeline-text': {
            firedBefore: [{ patternId: 'rule-of-three', instances: 4 }],
            violationsShipped: 2,
          },
        },
      ),
    ]
    const totals = aggregateSlopTells(rows)
    expect(totals.tells).toBe(0)
    expect(totals.leftIn).toBe(0)
  })

  it('a tell BOTH stages recorded is counted once, so left-in can never exceed the tells', () => {
    const rows = [
      runWith(
        {
          'pipeline-text': record({
            words: 500,
            shippedFired: [{ patternId: 'em-dash', instances: 1 }],
            unfiltered: [{ patternId: 'em-dash', start: 0, end: 1, match: '—', reason: 'ambiguous' }],
            refusals: [{ patternId: 'em-dash', guard: 'piece-floor', detail: 'x' }],
          }),
        },
        { 'pipeline-text': { firedBefore: [{ patternId: 'em-dash', instances: 1 }], violationsShipped: 1 } },
      ),
    ]
    const totals = aggregateSlopTells(rows)
    expect(totals.tells).toBe(1)
    expect(totals.leftIn).toBe(1)
    expect(totals.leftIn).toBeLessThanOrEqual(totals.tells)
  })

  it('ignores a metadata key that is not a seam, and a run with no record at all', () => {
    const rows: SlopTellsRow[] = [
      { metadata: null },
      { metadata: { [SLOP_RECORD_KEY]: { 'not-a-seam': record({ words: 999 }) } } },
      // A legacy FLAT record (pre per-seam scoping) is not a seam bag either.
      { metadata: { [SLOP_RECORD_KEY]: record({ words: 999 }) } },
    ]
    expect(aggregateSlopTells(rows).words).toBe(0)
  })

  it('zero rows is a rate of zero, not NaN', () => {
    const totals = aggregateSlopTells([])
    expect(totals.per1000).toBe(0)
    expect(totals.pieces).toBe(0)
    expect(totals.bySeam).toEqual([])
  })

  it('a live record with no words contributes no rate rather than dividing by zero', () => {
    const totals = aggregateSlopTells([
      runWith({ 'pipeline-text': record({ words: 0, shippedFired: [{ patternId: 'em-dash', instances: 1 }] }) }),
    ])
    expect(Number.isFinite(totals.per1000)).toBe(true)
    expect(totals.per1000).toBe(0)
  })
})

describe('leftInPatternIds', () => {
  it('takes the loop’s findings only when the loop actually shipped violations', () => {
    const clean = record({ words: 100 })
    expect([...leftInPatternIds(clean, ['rule-of-three'], 0)]).toEqual([])
    expect([...leftInPatternIds(clean, ['rule-of-three'], 3)]).toEqual(['rule-of-three'])
  })

  it('ignores a refusal with no pattern id — a seam-level failure is not a tell', () => {
    // `declaration-load-failed` and `filter-failed` carry no `patternId`. Counting them would put a
    // number in the "unsafe to fix" column that corresponds to no text anywhere.
    const failed = record({ refusals: [{ guard: 'declaration-load-failed', detail: 'boom' }] })
    expect([...leftInPatternIds(failed, [], 0)]).toEqual([])
  })
})

describe('loadSlopTells', () => {
  const chainable = (result: { data?: unknown; error?: unknown }) => {
    const chain: Record<string, unknown> = {}
    for (const method of ['select', 'in']) {
      chain[method] = vi.fn(() => chain)
    }
    chain.gte = vi.fn(async () => result)
    return { from: vi.fn(() => chain), chain }
  }

  it('returns failed on a query error, never a zeroed total', () => {
    // Zero tells and no data look identical in a headline figure, and this tile's whole job is to
    // be believed when it says zero.
    const client = chainable({ error: { message: 'boom' } })
    return loadSlopTells(client as never, ['ws-1']).then((model) => {
      expect(model.failed).toBe(true)
      expect(model.totals).toBeNull()
    })
  })

  it('does not query at all when there are no live clients', async () => {
    const client = chainable({ data: [] })
    const model = await loadSlopTells(client as never, [])
    expect(client.from).not.toHaveBeenCalled()
    expect(model.failed).toBe(false)
    expect(model.totals?.pieces).toBe(0)
  })

  it('asks for the trailing window from the supplied clock', async () => {
    const client = chainable({ data: [] })
    const at = new Date('2026-09-05T12:00:00.000Z')
    await loadSlopTells(client as never, ['ws-1'], () => at)
    const gte = client.chain.gte as ReturnType<typeof vi.fn>
    const [column, value] = gte.mock.calls[0] as [string, string]
    expect(column).toBe('created_at')
    const expected = new Date(at.getTime() - SLOP_TELLS_WINDOW_DAYS * 86_400_000).toISOString()
    expect(value).toBe(expected)
  })

  it('scopes to the live workspaces it was given, never to every run', async () => {
    const client = chainable({ data: [] })
    await loadSlopTells(client as never, ['ws-1', 'ws-2'])
    expect(client.chain.in).toHaveBeenCalledWith('client_workspace_id', ['ws-1', 'ws-2'])
  })
})

describe('SLOP_LIVE_FLIP_DATE', () => {
  it('is a fixed constant, not derived from the data in view', () => {
    // Andre's decision, and the reason is a failure mode rather than a preference. Derived from the
    // earliest live-config record in the window, the label JUMPS FORWARD every time a workspace is
    // switched off after a complaint and back on later — quietly claiming the feature had been
    // running for two days when it had been running for three weeks, with nothing on the tile to
    // let the operator notice.
    expect(SLOP_LIVE_FLIP_DATE === null || !Number.isNaN(Date.parse(SLOP_LIVE_FLIP_DATE))).toBe(true)
  })

  it('the loader passes it through untouched, whatever the rows say', async () => {
    const chain: Record<string, unknown> = {}
    for (const m of ['select', 'in']) chain[m] = vi.fn(() => chain)
    chain.gte = vi.fn(async () => ({
      data: [runWith({ 'pipeline-text': record({ words: 500, shippedFired: [] }) })],
      error: null,
    }))
    const model = await loadSlopTells({ from: vi.fn(() => chain) } as never, ['ws-1'])
    expect(model.since).toBe(SLOP_LIVE_FLIP_DATE)
  })
})
