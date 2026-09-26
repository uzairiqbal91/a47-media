/**
 * ENG-843 — the Apify cost reconciler: which ledger rows it reads, and when it corrects one.
 *
 * The in-request reading misses pay-per-event charges that land after it (73 of 153 production rows
 * low, 0 high). These pin the rule: only a FINISHED run's settled figure replaces the row, in either
 * direction; a run still going, unknown, or with no cost leaves the row exactly as it was.
 */
import { describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { FetchedRun } from '@/lib/ingest/apify'
import {
  decideReconcile,
  reconcileApifyCosts,
  RECONCILE_BATCH,
  RECONCILE_MAX_AGE_MS,
  RECONCILE_MIN_AGE_MS,
  RUN_SETTLED_AFTER_MS,
} from '@/lib/ingest/apify-cost-reconcile'

const NOW = Date.parse('2026-09-26T10:00:00.000Z')
const LONG_AGO = new Date(NOW - 10 * 60 * 1000).toISOString()

function run(over: Partial<FetchedRun> = {}): FetchedRun {
  return { status: 'SUCCEEDED', defaultDatasetId: 'ds', usageTotalUsd: 0.0184, finishedAt: LONG_AGO, ...over }
}

describe('decideReconcile', () => {
  it('raises a row the in-request reading left low (7 of 8 result events → all 8)', () => {
    expect(decideReconcile(0.0161, run(), NOW)).toEqual({ action: 'update', costUsd: 0.0184 })
  })

  it('lowers a row when the finished run was billed less — Apify\'s settled figure is the bill', () => {
    expect(decideReconcile(0.01, run({ usageTotalUsd: 0, status: 'ABORTED' }), NOW)).toEqual({ action: 'update', costUsd: 0 })
  })

  it.each(['SUCCEEDED', 'FAILED', 'ABORTED', 'TIMED-OUT'])('treats %s as finished', (status) => {
    expect(decideReconcile(0.001, run({ status, usageTotalUsd: 0.005 }), NOW).action).toBe('update')
  })

  it.each(['READY', 'RUNNING', 'TIMING-OUT', 'ABORTING'])('leaves a %s run alone — its charges are not final', (status) => {
    expect(decideReconcile(0.001, run({ status, usageTotalUsd: 0.005 }), NOW)).toEqual({ action: 'skip', reason: 'not_terminal' })
  })

  it('leaves a run that finished under a minute ago: pay-per-event charges are still landing', () => {
    const justNow = new Date(NOW - RUN_SETTLED_AFTER_MS + 5_000).toISOString()
    expect(decideReconcile(0.001, run({ finishedAt: justNow, usageTotalUsd: 0.005 }), NOW)).toEqual({ action: 'skip', reason: 'settling' })
  })

  it('never writes an unknown as a number: no run, or no cost on it, leaves the row', () => {
    expect(decideReconcile(0.001, null, NOW)).toEqual({ action: 'skip', reason: 'not_found' })
    expect(decideReconcile(0.001, run({ usageTotalUsd: null }), NOW)).toEqual({ action: 'skip', reason: 'no_cost' })
    expect(decideReconcile(0.001, run({ usageTotalUsd: Number.NaN }), NOW)).toEqual({ action: 'skip', reason: 'no_cost' })
  })

  it('ignores differences at or under a millionth of a dollar (the column\'s precision)', () => {
    expect(decideReconcile(0.005, run({ usageTotalUsd: 0.0050004 }), NOW)).toEqual({ action: 'skip', reason: 'matches' })
    expect(decideReconcile(0.005, run({ usageTotalUsd: 0.005 }), NOW)).toEqual({ action: 'skip', reason: 'matches' })
  })

  it('rounds the written figure to the column\'s six places', () => {
    expect(decideReconcile(0, run({ usageTotalUsd: 0.02400049 }), NOW)).toEqual({ action: 'update', costUsd: 0.024 })
  })
})

// ── The database half, against a chain-recording double ─────────────────────────────────────────

interface Row { id: string; external_id: string; cost_usd: number }

function fakeLedger(rows: Row[], opts: { raceIds?: string[] } = {}) {
  const selectFilters: Array<[string, ...unknown[]]> = []
  const updates: Array<{ id: string; expected: unknown; payload: Record<string, unknown> }> = []
  const client = {
    from(table: string) {
      expect(table).toBe('workspace_cost_ledger')
      return {
        select(cols: string) {
          selectFilters.push(['select', cols])
          const chain = {
            eq: (c: string, v: unknown) => { selectFilters.push(['eq', c, v]); return chain },
            not: (c: string, op: string, v: unknown) => { selectFilters.push(['not', c, op, v]); return chain },
            gte: (c: string, v: unknown) => { selectFilters.push(['gte', c, v]); return chain },
            lte: (c: string, v: unknown) => { selectFilters.push(['lte', c, v]); return chain },
            order: (c: string, o: unknown) => { selectFilters.push(['order', c, o]); return chain },
            limit: async (n: number) => { selectFilters.push(['limit', n]); return { data: rows, error: null } },
          }
          return chain
        },
        update(payload: Record<string, unknown>) {
          let id = ''
          let expected: unknown
          const chain = {
            eq: (c: string, v: unknown) => {
              if (c === 'id') id = v as string
              if (c === 'cost_usd') expected = v
              return chain
            },
            select: async () => {
              if (opts.raceIds?.includes(id)) return { data: [], error: null }
              updates.push({ id, expected, payload })
              const row = rows.find((r) => r.id === id)
              if (row) row.cost_usd = payload.cost_usd as number
              return { data: [{ id }], error: null }
            },
          }
          return chain
        },
      }
    },
  } as unknown as SupabaseClient
  return { client, selectFilters, updates }
}

describe('reconcileApifyCosts', () => {
  it('reads only Apify rows with a run id, 2 minutes to 48 hours old, newest first, bounded', async () => {
    const { client, selectFilters } = fakeLedger([])
    await reconcileApifyCosts(client, { now: NOW, fetchRunFn: vi.fn() })
    expect(selectFilters).toEqual([
      ['select', 'id, external_id, cost_usd'],
      ['eq', 'provider', 'apify'],
      ['not', 'external_id', 'is', null],
      ['gte', 'created_at', new Date(NOW - RECONCILE_MAX_AGE_MS).toISOString()],
      ['lte', 'created_at', new Date(NOW - RECONCILE_MIN_AGE_MS).toISOString()],
      ['order', 'created_at', { ascending: false }],
      ['limit', RECONCILE_BATCH],
    ])
  })

  it('makes ONE Apify GET per row and corrects only the rows that differ, compare-and-set on the old cost', async () => {
    const rows: Row[] = [
      { id: 'a', external_id: 'run-low', cost_usd: 0.0161 },
      { id: 'b', external_id: 'run-match', cost_usd: 0.005 },
      { id: 'c', external_id: 'run-going', cost_usd: 0.001 },
      { id: 'd', external_id: 'run-gone', cost_usd: 0.002 },
    ]
    const { client, updates } = fakeLedger(rows)
    const fetchRunFn = vi.fn(async (id: string) => ({
      'run-low': run({ usageTotalUsd: 0.0184 }),
      'run-match': run({ usageTotalUsd: 0.005 }),
      'run-going': run({ status: 'RUNNING', usageTotalUsd: 0.003, finishedAt: null }),
      'run-gone': null,
    } as Record<string, FetchedRun | null>)[id])

    const summary = await reconcileApifyCosts(client, { now: NOW, fetchRunFn })

    expect(fetchRunFn).toHaveBeenCalledTimes(4)
    expect(new Set(fetchRunFn.mock.calls.map((c) => c[0]))).toEqual(new Set(['run-low', 'run-match', 'run-going', 'run-gone']))
    expect(updates).toEqual([{ id: 'a', expected: 0.0161, payload: { cost_usd: 0.0184 } }])
    expect(summary).toMatchObject({ checked: 4, corrected: 1, raised: 1, lowered: 0, matched: 1, notTerminal: 1, notFound: 1, deltaUsd: 0.0023, errors: 0, deferred: 0 })
  })

  it('is idempotent: a second pass over the same rows writes nothing', async () => {
    const rows: Row[] = [{ id: 'a', external_id: 'run-low', cost_usd: 0.0161 }]
    const { client, updates } = fakeLedger(rows)
    const fetchRunFn = vi.fn(async () => run({ usageTotalUsd: 0.0184 }))
    await reconcileApifyCosts(client, { now: NOW, fetchRunFn })
    const second = await reconcileApifyCosts(client, { now: NOW, fetchRunFn })
    expect(updates).toHaveLength(1)
    expect(second).toMatchObject({ corrected: 0, matched: 1 })
  })

  it('counts a row another tick already changed as raced, not corrected', async () => {
    const { client } = fakeLedger([{ id: 'a', external_id: 'run-low', cost_usd: 0.0161 }], { raceIds: ['a'] })
    const summary = await reconcileApifyCosts(client, { now: NOW, fetchRunFn: async () => run() })
    expect(summary).toMatchObject({ corrected: 0, raced: 1 })
  })

  it('one failing Apify read does not stop the others, and leaves its row alone', async () => {
    const rows: Row[] = [
      { id: 'a', external_id: 'run-err', cost_usd: 0.001 },
      { id: 'b', external_id: 'run-low', cost_usd: 0.001 },
    ]
    const { client, updates } = fakeLedger(rows)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const summary = await reconcileApifyCosts(client, {
      now: NOW,
      fetchRunFn: async (id) => {
        if (id === 'run-err') throw new Error('socket hang up')
        return run({ usageTotalUsd: 0.005 })
      },
    })
    warn.mockRestore()
    expect(updates.map((u) => u.id)).toEqual(['b'])
    expect(summary).toMatchObject({ errors: 1, corrected: 1 })
  })

  it('an Apify 404 is "not found", never an error and never a write', async () => {
    const { client, updates } = fakeLedger([{ id: 'a', external_id: 'run-x', cost_usd: 0.001 }])
    const summary = await reconcileApifyCosts(client, {
      now: NOW,
      fetchRunFn: async () => { throw Object.assign(new Error('not found'), { statusCode: 404 }) },
    })
    expect(updates).toEqual([])
    expect(summary).toMatchObject({ notFound: 1, errors: 0 })
  })

  it('stops starting rows when the time budget is spent, and says how many were left', async () => {
    const rows: Row[] = Array.from({ length: 10 }, (_, i) => ({ id: `r${i}`, external_id: `run-${i}`, cost_usd: 0.001 }))
    const { client } = fakeLedger(rows)
    const fetchRunFn = vi.fn(async () => run({ usageTotalUsd: 0.001 }))
    const summary = await reconcileApifyCosts(client, { now: NOW, fetchRunFn, budgetMs: 0 })
    expect(fetchRunFn).not.toHaveBeenCalled()
    expect(summary.deferred).toBe(10)
  })

  it('throws when the ledger read itself fails, so the cron reports it', async () => {
    const client = {
      from: () => ({
        select: () => {
          const chain: Record<string, unknown> = {}
          for (const m of ['eq', 'not', 'gte', 'lte', 'order']) chain[m] = () => chain
          chain.limit = async () => ({ data: null, error: { message: 'boom' } })
          return chain
        },
      }),
    } as unknown as SupabaseClient
    await expect(reconcileApifyCosts(client, { now: NOW, fetchRunFn: vi.fn() })).rejects.toThrow(/boom/)
  })
})
