/**
 * ENG-2480 part 4 — the weekly sound check end to end against a fake database: what it looks up,
 * what it writes, the ledger row for every started run, the monthly ceiling, the Apify floor, claims,
 * partial results, and an unknown run escalated and never retried.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

const alerts = vi.hoisted(() => ({ report: vi.fn(async () => ({ outcome: 'inserted' })) }))
vi.mock('@/lib/ingest/apify', () => ({ fetchDatasetItems: vi.fn(), runActorBounded: vi.fn() }))
vi.mock('@/lib/ops/vendor-wallets', () => ({ readApifyWallet: vi.fn() }))
vi.mock('@/lib/ops/report-ops-alert', () => ({ reportOpsAlert: alerts.report }))

import { runAdSoundCheck, type SoundCheckDeps } from '../ad-sound-check'

type Row = Record<string, unknown>

function fakeDb(tables: { items: Row[]; sounds: Row[] | 'missing'; ledger: Row[]; ledgerInsertError?: boolean; heldByOther?: string[] }) {
  const writes = { sounds: [] as Row[], ledger: [] as Row[], claims: [] as string[][] }
  const from = (table: string) => {
    let op: 'select' | 'update' | 'upsert' = 'select'
    let ids: string[] = []
    const q: Record<string, unknown> = {}
    const read = () => {
      if (table === 'ad_library_sounds') {
        if (op === 'update') {
          writes.claims.push(ids)
          return { data: ids.filter((id) => !tables.heldByOther?.includes(id)).map((music_id) => ({ music_id })), error: null }
        }
        return tables.sounds === 'missing' ? { data: null, error: { message: 'relation does not exist' } } : { data: tables.sounds, error: null }
      }
      if (table === 'ad_library_items') return { data: tables.items, error: null }
      if (table === 'workspace_cost_ledger') return { data: tables.ledger, error: null }
      return { data: [], error: null }
    }
    for (const m of ['select', 'not', 'is', 'gte', 'order', 'or', 'range']) q[m] = () => q
    q.in = (_c: string, values: string[]) => {
      ids = values
      return q
    }
    q.update = () => {
      op = 'update'
      return q
    }
    q.then = (resolve: (v: unknown) => unknown) => resolve(read())
    q.insert = async (row: Row) => {
      if (tables.ledgerInsertError) return { error: { code: '42501', message: 'permission denied' } }
      writes.ledger.push(row)
      return { error: null }
    }
    q.upsert = async (rows: Row[], options?: { ignoreDuplicates?: boolean }) => {
      if (!options?.ignoreDuplicates) writes.sounds.push(...rows)
      return { error: null }
    }
    return q
  }
  return { service: { from } as unknown as SupabaseClient, writes }
}

const NOW = new Date('2026-12-08T03:15:00Z')
const items = [
  { id: 'a', musicId: '111111', musicName: 'Restless' },
  { id: 'b', musicId: '111111', musicName: 'Restless' },
  { id: 'c', musicId: '222222', musicName: 'original sound' },
]
const wallet = { ok: true as const, provider: 'apify' as const, remaining: 120, dailyBurn: 3, lastTopup: 150, source: 'test' }

function deps(over: Partial<SoundCheckDeps> = {}): SoundCheckDeps {
  return {
    runActor: vi.fn(async () => ({ status: 'SUCCEEDED', datasetId: 'ds1', costUsd: 0.031, runId: 'run1' })),
    readItems: vi.fn(async () => [{ musicMeta: { musicId: '111111' }, searchMusic: { videos: 19700 } }]),
    readWallet: vi.fn(async () => wallet),
    alert: vi.fn(async () => {}),
    ...over,
  }
}

beforeEach(() => alerts.report.mockClear())

describe('runAdSoundCheck', () => {
  it('claims each sound, looks it up once, saves the count, and records what the run cost', async () => {
    const { service, writes } = fakeDb({
      items,
      sounds: [{ music_id: '111111', video_count: 15000, checked_at: '2026-12-01T03:15:00Z', video_count_prev: null, checked_at_prev: null, skip_until: null, last_error: null }],
      ledger: [{ cost_usd: 3 }],
    })
    const d = deps()
    const summary = await runAdSoundCheck(service, { budgetMs: 250_000, now: NOW, deps: d })

    expect(writes.claims).toEqual([['111111', '222222']])
    expect(d.runActor).toHaveBeenCalledTimes(1)
    const [input] = (d.runActor as ReturnType<typeof vi.fn>).mock.calls[0]
    expect(input.musics).toEqual(['https://www.tiktok.com/music/Restless-111111', 'https://www.tiktok.com/music/original-sound-222222'])
    expect(input.resultsPerPage).toBe(1)

    expect(writes.ledger).toEqual([
      expect.objectContaining({ client_workspace_id: null, provider: 'apify', operation: 'ad_library_sound_check', cost_usd: 0.031, external_id: 'run1', basis: 'reported' }),
    ])
    const restless = writes.sounds.find((r) => r.music_id === '111111')!
    expect(restless).toMatchObject({ video_count: 19700, video_count_prev: 15000, checked_at_prev: '2026-12-01T03:15:00Z', last_error: null, skip_until: null })
    const other = writes.sounds.find((r) => r.music_id === '222222')!
    expect(other).toMatchObject({ video_count: null, last_error: 'TikTok returned no video for this sound.' })
    expect(other.skip_until).toBeTruthy()
    expect(summary).toMatchObject({ sounds: 2, due: 2, checked: 1, noResult: 1, costUsd: 0.031, paused: null })
  })

  it('buys only the sounds it claimed: a sound another run holds is left to it', async () => {
    const { service } = fakeDb({ items, sounds: [], ledger: [], heldByOther: ['222222'] })
    const d = deps()
    await runAdSoundCheck(service, { budgetMs: 250_000, now: NOW, deps: d })
    const [input] = (d.runActor as ReturnType<typeof vi.fn>).mock.calls[0]
    expect(input.musics).toEqual(['https://www.tiktok.com/music/Restless-111111'])
  })

  it('writes an estimate when Apify cannot say what a run cost, for the reconcile cron to correct', async () => {
    const { service, writes } = fakeDb({ items, sounds: [], ledger: [] })
    await runAdSoundCheck(service, { budgetMs: 250_000, now: NOW, deps: deps({ runActor: vi.fn(async () => ({ status: 'SUCCEEDED', datasetId: 'ds1', costUsd: null, runId: 'run2' })) }) })
    expect(writes.ledger[0]).toMatchObject({ external_id: 'run2', basis: 'rate_table' })
    expect(writes.ledger[0].cost_usd).toBeGreaterThan(0)
  })

  it('keeps what a paid run returned even when it timed out, and gives the rest a short wait', async () => {
    const { service, writes } = fakeDb({ items, sounds: [], ledger: [] })
    const summary = await runAdSoundCheck(service, {
      budgetMs: 250_000,
      now: NOW,
      deps: deps({ runActor: vi.fn(async () => ({ status: 'TIMED-OUT', datasetId: 'ds1', costUsd: 0.05, runId: 'run4' })) }),
    })
    expect(summary).toMatchObject({ checked: 1, failed: 1, noResult: 0 })
    expect(writes.sounds.find((r) => r.music_id === '111111')).toMatchObject({ video_count: 19700 })
    const other = writes.sounds.find((r) => r.music_id === '222222')!
    expect(other.last_error).toBe('Lookup TIMED-OUT (Apify run run4).')
    expect(Date.parse(other.skip_until as string)).toBe(NOW.getTime() + 2 * 86400000)
  })

  it('does not call sounds missing when their results could not be read', async () => {
    const { service, writes } = fakeDb({ items, sounds: [], ledger: [] })
    const readItems = vi.fn(async () => {
      throw new Error('502')
    })
    const summary = await runAdSoundCheck(service, { budgetMs: 250_000, now: NOW, deps: deps({ readItems }) })
    expect(readItems).toHaveBeenCalledTimes(2)
    expect(summary).toMatchObject({ checked: 0, noResult: 0, failed: 2 })
    expect(writes.sounds[0].last_error).toContain("results couldn't be read")
  })

  it('escalates a run whose outcome is unknown and never retries it: its sounds wait six days', async () => {
    const { service, writes } = fakeDb({ items, sounds: [], ledger: [] })
    const d = deps({ runActor: vi.fn(async () => ({ status: 'RUNNING', datasetId: null, costUsd: 0.02, runId: 'run3', indeterminate: true })) })
    const summary = await runAdSoundCheck(service, { budgetMs: 250_000, now: NOW, deps: d })
    expect(summary.unknown).toBe(2)
    expect(d.alert).toHaveBeenCalledTimes(1)
    expect(writes.ledger).toHaveLength(1)
    for (const r of writes.sounds) {
      expect(Date.parse(r.skip_until as string)).toBe(NOW.getTime() + 6 * 86400000)
      expect(r.video_count).toBeNull()
    }
  })

  it('stops and alerts when a cost cannot be written: the ceiling would not see it', async () => {
    const many = Array.from({ length: 40 }, (_, i) => ({ id: `i${i}`, musicId: String(100000 + i), musicName: 's' }))
    const { service } = fakeDb({ items: many, sounds: [], ledger: [], ledgerInsertError: true })
    const d = deps()
    const summary = await runAdSoundCheck(service, { budgetMs: 600_000, now: NOW, deps: d })
    expect(d.runActor).toHaveBeenCalledTimes(1)
    expect(summary).toMatchObject({ paused: 'ledger_unwritable', deferred: 15 })
    expect(alerts.report).toHaveBeenCalledWith(service, expect.objectContaining({ kind: 'ad_sound_check_ledger' }))
  })

  it('starts nothing when this month is at the $50 ceiling', async () => {
    const { service, writes } = fakeDb({ items, sounds: [], ledger: [{ cost_usd: 49.99 }] })
    const d = deps()
    expect(await runAdSoundCheck(service, { budgetMs: 250_000, now: NOW, deps: d })).toMatchObject({ paused: 'ceiling', deferred: 2 })
    expect(d.runActor).not.toHaveBeenCalled()
    expect(writes.ledger).toHaveLength(0)
  })

  it('starts nothing when the shared Apify account is low, or its balance cannot be read', async () => {
    const { service } = fakeDb({ items, sounds: [], ledger: [] })
    const low = deps({ readWallet: vi.fn(async () => ({ ...wallet, remaining: 5 })) })
    expect(await runAdSoundCheck(service, { budgetMs: 250_000, now: NOW, deps: low })).toMatchObject({ paused: 'apify_low' })
    const unreadable = deps({ readWallet: vi.fn(async () => ({ ok: false as const, provider: 'apify' as const, reason: 'http' as const, detail: 'Apify limits HTTP 500' })) })
    expect(await runAdSoundCheck(service, { budgetMs: 250_000, now: NOW, deps: unreadable })).toMatchObject({ paused: 'apify_unreadable' })
    expect(low.runActor).not.toHaveBeenCalled()
    expect(unreadable.runActor).not.toHaveBeenCalled()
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
