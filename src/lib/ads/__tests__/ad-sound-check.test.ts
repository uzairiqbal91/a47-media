/**
 * ENG-2480 part 4 — the weekly sound check end to end against a fake database: what it looks up,
 * what it writes, the ledger row for every started run, the monthly ceiling, the Apify floor, and an
 * unknown run never retried.
 */
import { describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

vi.mock('@/lib/ingest/apify', () => ({ fetchDatasetItems: vi.fn(), runActorBounded: vi.fn() }))
vi.mock('@/lib/ops/vendor-wallets', () => ({ readApifyWallet: vi.fn() }))

import { runAdSoundCheck, type SoundCheckDeps } from '../ad-sound-check'

type Row = Record<string, unknown>

function fakeDb(tables: { items: Row[]; sounds: Row[] | 'missing'; ledger: Row[] }) {
  const writes = { sounds: [] as Row[], ledger: [] as Row[] }
  const from = (table: string) => {
    const q = {
      select: () => q,
      not: () => q,
      is: () => q,
      in: () => q,
      gte: () => q,
      limit: async () => {
        if (table === 'ad_library_sounds') {
          return tables.sounds === 'missing' ? { data: null, error: { message: 'relation does not exist' } } : { data: tables.sounds, error: null }
        }
        if (table === 'ad_library_items') return { data: tables.items, error: null }
        if (table === 'workspace_cost_ledger') return { data: tables.ledger, error: null }
        return { data: [], error: null }
      },
      insert: async (row: Row) => {
        writes.ledger.push(row)
        return { error: null }
      },
      upsert: async (rows: Row[]) => {
        writes.sounds.push(...rows)
        return { error: null }
      },
    }
    return q
  }
  return { service: { from } as unknown as SupabaseClient, writes }
}

const NOW = new Date('2026-12-08T03:15:00Z')
const items = [
  { musicId: '111111', musicName: 'Restless' },
  { musicId: '111111', musicName: 'Restless' },
  { musicId: '222222', musicName: 'original sound' },
]
const wallet = { ok: true as const, provider: 'apify' as const, remaining: 120, dailyBurn: 3, lastTopup: 150, source: 'test' }

function deps(over: Partial<SoundCheckDeps> = {}): SoundCheckDeps {
  return {
    runActor: vi.fn(async () => ({ status: 'SUCCEEDED', datasetId: 'ds1', costUsd: 0.031, runId: 'run1' })),
    readItems: vi.fn(async () => [
      { musicMeta: { musicId: '111111' }, searchMusic: { videos: 19700 } },
    ]),
    readWallet: vi.fn(async () => wallet),
    ...over,
  }
}

describe('runAdSoundCheck', () => {
  it('looks up each sound once, saves the count, and records what the run cost', async () => {
    const { service, writes } = fakeDb({
      items,
      sounds: [{ music_id: '111111', video_count: 15000, checked_at: '2026-12-01T03:15:00Z', video_count_prev: null, checked_at_prev: null, skip_until: null, last_error: null }],
      ledger: [{ cost_usd: 3 }],
    })
    const d = deps()
    const summary = await runAdSoundCheck(service, { budgetMs: 250_000, now: NOW, deps: d })

    expect(d.runActor).toHaveBeenCalledTimes(1)
    const [input] = (d.runActor as ReturnType<typeof vi.fn>).mock.calls[0]
    expect(input.musics).toEqual(['https://www.tiktok.com/music/Restless-111111', 'https://www.tiktok.com/music/original-sound-222222'])
    expect(input.resultsPerPage).toBe(1)

    expect(writes.ledger).toEqual([
      expect.objectContaining({ client_workspace_id: null, provider: 'apify', operation: 'ad_library_sound_check', cost_usd: 0.031, external_id: 'run1', basis: 'reported' }),
    ])
    const restless = writes.sounds.find((r) => r.music_id === '111111')!
    expect(restless).toMatchObject({ video_count: 19700, video_count_prev: 15000, checked_at_prev: '2026-12-01T03:15:00Z', last_error: null })
    const other = writes.sounds.find((r) => r.music_id === '222222')!
    expect(other).toMatchObject({ video_count: null, last_error: 'TikTok returned no video for this sound.' })
    expect(other.skip_until).toBeTruthy()
    expect(summary).toMatchObject({ sounds: 2, due: 2, checked: 1, noResult: 1, costUsd: 0.031, paused: null })
  })

  it('writes an estimate when Apify cannot say what a run cost, for the reconcile cron to correct', async () => {
    const { service, writes } = fakeDb({ items, sounds: [], ledger: [] })
    await runAdSoundCheck(service, { budgetMs: 250_000, now: NOW, deps: deps({ runActor: vi.fn(async () => ({ status: 'SUCCEEDED', datasetId: 'ds1', costUsd: null, runId: 'run2' })) }) })
    expect(writes.ledger[0]).toMatchObject({ external_id: 'run2', basis: 'rate_table', cost_usd: expect.any(Number) })
    expect(writes.ledger[0].cost_usd).toBeGreaterThan(0)
  })

  it('never retries a run whose outcome is unknown: its sounds wait six days', async () => {
    const { service, writes } = fakeDb({ items, sounds: [], ledger: [] })
    const summary = await runAdSoundCheck(service, {
      budgetMs: 250_000,
      now: NOW,
      deps: deps({ runActor: vi.fn(async () => ({ status: 'TIMED-OUT', datasetId: null, costUsd: 0.02, runId: 'run3', indeterminate: true })) }),
    })
    expect(summary.unknown).toBe(2)
    expect(writes.ledger).toHaveLength(1)
    for (const r of writes.sounds) {
      expect(Date.parse(r.skip_until as string)).toBeGreaterThan(NOW.getTime() + 5 * 86400000)
      expect(r.video_count).toBeNull()
    }
  })

  it('starts nothing when this month is at the $50 ceiling', async () => {
    const { service, writes } = fakeDb({ items, sounds: [], ledger: [{ cost_usd: 49.99 }] })
    const d = deps()
    const summary = await runAdSoundCheck(service, { budgetMs: 250_000, now: NOW, deps: d })
    expect(summary).toMatchObject({ paused: 'ceiling', deferred: 2 })
    expect(d.runActor).not.toHaveBeenCalled()
    expect(writes.ledger).toHaveLength(0)
  })

  it('starts nothing when the shared Apify account is low', async () => {
    const { service } = fakeDb({ items, sounds: [], ledger: [] })
    const d = deps({ readWallet: vi.fn(async () => ({ ...wallet, remaining: 5 })) })
    expect(await runAdSoundCheck(service, { budgetMs: 250_000, now: NOW, deps: d })).toMatchObject({ paused: 'apify_low' })
    expect(d.runActor).not.toHaveBeenCalled()
  })

  it('does nothing until its table exists', async () => {
    const { service } = fakeDb({ items, sounds: 'missing', ledger: [] })
    const d = deps()
    expect(await runAdSoundCheck(service, { budgetMs: 250_000, now: NOW, deps: d })).toMatchObject({ skipped: 'table_missing' })
    expect(d.runActor).not.toHaveBeenCalled()
  })

  it('leaves sounds for tomorrow when the time runs out', async () => {
    const { service } = fakeDb({ items, sounds: [], ledger: [] })
    const d = deps()
    expect(await runAdSoundCheck(service, { budgetMs: 10_000, now: NOW, deps: d })).toMatchObject({ deferred: 2 })
    expect(d.runActor).not.toHaveBeenCalled()
  })
})
