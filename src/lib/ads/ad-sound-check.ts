import type { SupabaseClient } from '@supabase/supabase-js'
import { fetchDatasetItems, runActorBounded, type BoundedRunResult } from '@/lib/ingest/apify'
import { readApifyWallet, type WalletRead } from '@/lib/ops/vendor-wallets'
import {
  AD_SOUND_CHECK_OPERATION,
  autoSpendThisMonth,
  overAutoCeiling,
} from '../../../scripts/ad-research/ad-library-ceiling.mjs'
import { tiktokMusicUrl } from './ad-sound'

/**
 * ENG-2480 part 4 — the weekly check of how many TikTok videos use each sound in the ad library.
 *
 * Runs from /api/cron/ad-sound-check once a day. A sound is looked up again only when its last
 * count is at least {@link RECHECK_DAYS} old, so each sound is checked about weekly, and a sound the
 * time ran out for is picked up the next day. Each lookup is one Apify run of TikTok Sound Scraper
 * over a batch of sounds, one result per sound (`searchMusic.videos` is the count). Measured 30 Nov:
 * about $0.005 a sound.
 *
 * Money rules:
 * - Andre's $50 a month ceiling on the library's automatic spend (`ad-library-ceiling.mjs`) is
 *   checked before every batch, against what this month has spent so far plus the batch's estimate.
 * - The Apify account is shared with client features (it ran dry on 8 Oct). Below
 *   {@link APIFY_FLOOR_USD} left this month, nothing starts.
 * - Every started run gets a ledger row: Apify's cost when it can be read, else this module's
 *   estimate, which the Apify reconcile cron corrects from the run id.
 * - A run whose outcome is unknown (`indeterminate`) is never retried blindly (critical invariants):
 *   its sounds wait {@link UNKNOWN_SKIP_DAYS} days.
 */

export const SOUND_ACTOR = 'clockworks/tiktok-sound-scraper'
export const RECHECK_DAYS = 6
export const UNKNOWN_SKIP_DAYS = 6
export const SOUND_BATCH_SIZE = 25
/** Left on the shared Apify account this month, below which the check doesn't start. */
export const APIFY_FLOOR_USD = 20
/** Per sound, a little over the $0.005 measured, plus a start fee per run. */
const PER_SOUND_USD = 0.006
const PER_RUN_USD = 0.02
/** A batch is only started with this much of the time budget left. */
const MIN_BATCH_MS = 60_000
const MAX_BATCH_WAIT_MS = 150_000
const DAY_MS = 24 * 60 * 60 * 1000

export function batchEstimateUsd(count: number): number {
  return PER_RUN_USD + PER_SOUND_USD * count
}

/** True when this month's automatic spend leaves no room for one more batch: the page says it's paused. */
export function soundCheckPaused(spentThisMonthUsd: number | null): boolean {
  return spentThisMonthUsd != null && overAutoCeiling(spentThisMonthUsd, batchEstimateUsd(SOUND_BATCH_SIZE))
}

interface LibrarySound {
  musicId: string
  name: string | null
}

interface SoundRow {
  music_id: string
  video_count: number | null
  checked_at: string | null
  video_count_prev: number | null
  checked_at_prev: string | null
  skip_until: string | null
  last_error: string | null
}

/**
 * A whole row: the old values with `change` on top. An upsert of several rows sets every column any
 * of them names, so a row that leaves one out would have it wiped.
 */
export function soundRow(musicId: string, old: SoundRow | undefined, change: Partial<Omit<SoundRow, 'music_id'>>, at: string) {
  return {
    music_id: musicId,
    video_count: old?.video_count ?? null,
    checked_at: old?.checked_at ?? null,
    video_count_prev: old?.video_count_prev ?? null,
    checked_at_prev: old?.checked_at_prev ?? null,
    skip_until: old?.skip_until ?? null,
    last_error: old?.last_error ?? null,
    ...change,
    updated_at: at,
  }
}

export type SoundCheckPause = 'ceiling' | 'apify_low' | 'ledger_unreadable'

export interface SoundCheckSummary {
  sounds: number
  due: number
  checked: number
  noResult: number
  failed: number
  unknown: number
  deferred: number
  costUsd: number
  spentThisMonthUsd: number | null
  paused: SoundCheckPause | null
  skipped?: 'table_missing'
}

export interface SoundCheckDeps {
  runActor: (input: Record<string, unknown>, options: { waitMs: number; maxChargeUsd: number }) => Promise<BoundedRunResult>
  readItems: (datasetId: string) => Promise<unknown[]>
  readWallet: () => Promise<WalletRead>
}

const defaultDeps: SoundCheckDeps = {
  runActor: (input, { waitMs, maxChargeUsd }) =>
    runActorBounded(SOUND_ACTOR, input, { timeoutSecs: Math.ceil(waitMs / 1000), waitMs, maxChargeUsd, memoryMbytes: 1024 }),
  readItems: fetchDatasetItems,
  readWallet: () => readApifyWallet(),
}

/** The distinct TikTok sounds in the library, first name seen for each. */
async function librarySounds(service: SupabaseClient): Promise<LibrarySound[]> {
  const { data, error } = await service
    .from('ad_library_items')
    .select('musicId:raw->musicMeta->>musicId, musicName:raw->musicMeta->>musicName')
    .not('raw->musicMeta->>musicId', 'is', null)
    .limit(5000)
  if (error) throw new Error(`ad_library_items: ${error.message}`)
  const byId = new Map<string, LibrarySound>()
  for (const r of (data ?? []) as Array<{ musicId: string | null; musicName: string | null }>) {
    const id = r.musicId?.trim()
    if (id && /^\d{5,}$/.test(id) && !byId.has(id)) byId.set(id, { musicId: id, name: r.musicName })
  }
  return [...byId.values()]
}

/** Which sounds need a lookup now: never checked, or checked {@link RECHECK_DAYS}+ days ago, and not waiting. */
export function dueSounds(sounds: LibrarySound[], rows: Map<string, SoundRow>, now: Date): LibrarySound[] {
  return sounds.filter((s) => {
    const row = rows.get(s.musicId)
    if (!row) return true
    if (row.skip_until && Date.parse(row.skip_until) > now.getTime()) return false
    return !row.checked_at || now.getTime() - Date.parse(row.checked_at) >= RECHECK_DAYS * DAY_MS
  })
}

/** The videos-using-this-sound count per sound id, from the actor's rows. */
export function soundCountsOf(items: unknown[]): Map<string, number> {
  const out = new Map<string, number>()
  for (const item of items) {
    if (!item || typeof item !== 'object') continue
    const it = item as { musicMeta?: { musicId?: unknown }; searchMusic?: { videos?: unknown; musicTag?: unknown } }
    const videos = Number(it.searchMusic?.videos)
    if (!Number.isFinite(videos) || videos < 0) continue
    const fromTag = typeof it.searchMusic?.musicTag === 'string' ? it.searchMusic.musicTag.match(/(\d{5,})$/)?.[1] : undefined
    const id = fromTag ?? (typeof it.musicMeta?.musicId === 'string' ? it.musicMeta.musicId : undefined)
    if (id && !out.has(id)) out.set(id, Math.round(videos))
  }
  return out
}

async function ledgerRow(service: SupabaseClient, run: BoundedRunResult, estimateUsd: number): Promise<number> {
  const cost = run.costUsd ?? estimateUsd
  const { error } = await service.from('workspace_cost_ledger').insert({
    client_workspace_id: null,
    provider: 'apify',
    operation: AD_SOUND_CHECK_OPERATION,
    cost_usd: cost,
    external_id: run.runId,
    units: { sounds: Math.round((estimateUsd - PER_RUN_USD) / PER_SOUND_USD), status: run.status },
    // An estimate is corrected by the Apify reconcile cron from the run id.
    basis: run.costUsd == null ? 'rate_table' : 'reported',
  })
  if (error && error.code !== '23505') console.warn('[ad-sound-check] cost ledger write failed:', error.message)
  return cost
}

export async function runAdSoundCheck(
  service: SupabaseClient,
  options: { budgetMs: number; now?: Date; deps?: Partial<SoundCheckDeps> },
): Promise<SoundCheckSummary> {
  const started = Date.now()
  const now = options.now ?? new Date()
  const deps = { ...defaultDeps, ...options.deps }
  const summary: SoundCheckSummary = {
    sounds: 0, due: 0, checked: 0, noResult: 0, failed: 0, unknown: 0, deferred: 0, costUsd: 0, spentThisMonthUsd: null, paused: null,
  }

  const existing = await service.from('ad_library_sounds').select('music_id, video_count, checked_at, video_count_prev, checked_at_prev, skip_until, last_error').limit(5000)
  if (existing.error) {
    // The table arrives with its migration; code can reach production first.
    console.warn('[ad-sound-check] ad_library_sounds not readable:', existing.error.message)
    return { ...summary, skipped: 'table_missing' }
  }
  const rows = new Map((existing.data as SoundRow[]).map((r) => [r.music_id, r]))
  const sounds = await librarySounds(service)
  const due = dueSounds(sounds, rows, now)
  summary.sounds = sounds.length
  summary.due = due.length
  if (due.length === 0) return summary

  let spent: number
  try {
    spent = await autoSpendThisMonth(service, now)
  } catch (error) {
    console.error('[ad-sound-check] spend unreadable, not starting:', (error as Error).message)
    return { ...summary, deferred: due.length, paused: 'ledger_unreadable' }
  }
  summary.spentThisMonthUsd = spent

  const wallet = await deps.readWallet().catch(() => null)
  if (wallet?.ok && wallet.remaining < APIFY_FLOOR_USD) {
    console.warn(`[ad-sound-check] Apify has $${wallet.remaining.toFixed(2)} left this month, under $${APIFY_FLOOR_USD}; not starting`)
    return { ...summary, deferred: due.length, paused: 'apify_low' }
  }

  const deadline = started + options.budgetMs
  for (let i = 0; i < due.length; i += SOUND_BATCH_SIZE) {
    const batch = due.slice(i, i + SOUND_BATCH_SIZE)
    const left = deadline - Date.now()
    if (left < MIN_BATCH_MS) {
      summary.deferred += due.length - i
      break
    }
    const estimate = batchEstimateUsd(batch.length)
    if (overAutoCeiling(spent, estimate)) {
      summary.deferred += due.length - i
      summary.paused = 'ceiling'
      break
    }

    const run = await deps.runActor(
      { musics: batch.map((s) => tiktokMusicUrl(s)), resultsPerPage: 1, maxItems: batch.length },
      { waitMs: Math.min(left - MIN_BATCH_MS / 2, MAX_BATCH_WAIT_MS), maxChargeUsd: Math.round(estimate * 2 * 100) / 100 },
    )
    const cost = await ledgerRow(service, run, estimate)
    spent += cost
    summary.costUsd += cost
    const at = new Date().toISOString()

    if (run.indeterminate) {
      // It may have run and billed. Wait rather than pay again; the next look is after the skip.
      summary.unknown += batch.length
      await upsertSounds(service, batch.map((s) => soundRow(s.musicId, rows.get(s.musicId), {
        skip_until: new Date(now.getTime() + UNKNOWN_SKIP_DAYS * DAY_MS).toISOString(),
        last_error: `Lookup outcome unknown (Apify run ${run.runId}, ${run.status}).`,
      }, at)))
      continue
    }
    if (run.status !== 'SUCCEEDED' || !run.datasetId) {
      summary.failed += batch.length
      await upsertSounds(service, batch.map((s) => soundRow(s.musicId, rows.get(s.musicId), { last_error: `Lookup ${run.status} (Apify run ${run.runId}).` }, at)))
      continue
    }

    const counts = soundCountsOf(await deps.readItems(run.datasetId).catch(() => []))
    await upsertSounds(service, batch.map((s) => {
      const count = counts.get(s.musicId)
      const old = rows.get(s.musicId)
      if (count == null) {
        summary.noResult += 1
        // TikTok gave nothing for it (removed, or region-locked). Don't pay for it again this week.
        return soundRow(s.musicId, old, {
          skip_until: new Date(now.getTime() + RECHECK_DAYS * DAY_MS).toISOString(),
          last_error: 'TikTok returned no video for this sound.',
        }, at)
      }
      summary.checked += 1
      return soundRow(s.musicId, old, {
        video_count: count,
        checked_at: at,
        ...(old?.checked_at ? { video_count_prev: old.video_count, checked_at_prev: old.checked_at } : {}),
        skip_until: null,
        last_error: null,
      }, at)
    }))
  }
  summary.costUsd = Math.round(summary.costUsd * 10000) / 10000
  summary.spentThisMonthUsd = Math.round(spent * 10000) / 10000
  return summary
}

async function upsertSounds(service: SupabaseClient, rows: Array<ReturnType<typeof soundRow>>): Promise<void> {
  if (rows.length === 0) return
  const { error } = await service.from('ad_library_sounds').upsert(rows, { onConflict: 'music_id' })
  if (error) console.error('[ad-sound-check] saving sounds failed:', error.message)
}
