import type { SupabaseClient } from '@supabase/supabase-js'
import { fetchDatasetItems, runActorBounded, type BoundedRunResult } from '@/lib/ingest/apify'
import { reportOpsAlert } from '@/lib/ops/report-ops-alert'
import { readApifyWallet, type WalletRead } from '@/lib/ops/vendor-wallets'
import {
  AD_SOUND_CHECK_OPERATION,
  autoSpendThisMonth,
  overAutoCeiling,
  readAllRows,
} from '../../../scripts/ad-research/ad-library-ceiling.mjs'
import { tiktokMusicUrl } from './ad-sound'

/**
 * ENG-2480 part 4 — the weekly check of how many TikTok videos use each sound in the ad library.
 *
 * Runs from /api/cron/ad-sound-check once a day (and by hand: scripts/ad-research/sound-check.ts).
 * A sound is looked up again only when its last count is at least {@link RECHECK_DAYS} old, so each
 * sound is checked about weekly, and a sound the time ran out for is picked up the next day. Each
 * lookup is one Apify run of TikTok Sound Scraper over a batch of sounds, one result per sound
 * (`searchMusic.videos` is the count). Measured 30 Nov: about $0.005 a sound.
 *
 * Money rules:
 * - Andre's $50 a month ceiling on the library's automatic spend (`ad-library-ceiling.mjs`) is
 *   checked before every batch, against what this month has spent so far plus the batch's estimate.
 *   When the ledger can't be read, or a cost can't be written to it, nothing more is bought.
 * - The Apify account is shared with client features (it ran dry on 8 Oct). Below
 *   {@link APIFY_FLOOR_USD} left this month, or when that can't be read, nothing starts.
 * - A batch's sounds are claimed (a short lease in `skip_until`) before it is bought, so two runs at
 *   once never buy the same sound.
 * - Every started run gets a ledger row: Apify's cost when it can be read, else this module's
 *   estimate, which the Apify reconcile cron corrects from the run id.
 * - Whatever a paid run returned is kept, even when the run ended timed out or failed.
 * - A run whose outcome is unknown (`indeterminate`) is escalated to staff (an ops alert with the
 *   run id) and never retried blindly: its sounds wait {@link UNKNOWN_SKIP_DAYS} days.
 */

export const SOUND_ACTOR = 'clockworks/tiktok-sound-scraper'
export const RECHECK_DAYS = 6
export const UNKNOWN_SKIP_DAYS = 6
/** A sound a run failed on, or whose results couldn't be read, is tried again after this. */
export const FAILED_SKIP_DAYS = 2
export const SOUND_BATCH_SIZE = 25
/** Left on the shared Apify account this month, below which the check doesn't start. */
export const APIFY_FLOOR_USD = 20
/** Per sound, a little over the $0.005 measured, plus a start fee per run. */
const PER_SOUND_USD = 0.006
const PER_RUN_USD = 0.02
/** A batch is only started with this much of the time budget left. */
const MIN_BATCH_MS = 60_000
const MAX_BATCH_WAIT_MS = 150_000
/** How long a claimed batch is held for this run. Longer than one batch can take. */
const LEASE_MS = 15 * 60 * 1000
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

const SOUND_COLUMNS = 'music_id, video_count, checked_at, video_count_prev, checked_at_prev, skip_until, last_error'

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

export type SoundCheckPause = 'ceiling' | 'apify_low' | 'apify_unreadable' | 'ledger_unreadable' | 'ledger_unwritable'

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
  alert: (service: SupabaseClient, run: BoundedRunResult, sounds: number) => Promise<void>
}

const defaultDeps: SoundCheckDeps = {
  // The actor's own timeout sits past our wait, so a slow run is aborted by us and settled
  // (`runActorBounded`), not timed out by Apify mid-batch.
  runActor: (input, { waitMs, maxChargeUsd }) =>
    runActorBounded(SOUND_ACTOR, input, { timeoutSecs: Math.ceil(waitMs / 1000) + 60, waitMs, maxChargeUsd, memoryMbytes: 1024 }),
  readItems: fetchDatasetItems,
  readWallet: () => readApifyWallet(),
  alert: async (service, run, sounds) => {
    await reportOpsAlert(service, {
      kind: 'ad_sound_check_unknown',
      dedupeKey: run.runId,
      message: `A TikTok sound lookup (${sounds} sounds) ended with an unknown outcome. It may have billed. Its sounds wait ${UNKNOWN_SKIP_DAYS} days; open the Apify run to see what it returned.`,
      context: { runId: run.runId, status: run.status, costUsd: run.costUsd, sounds },
    })
  },
}

/** The distinct TikTok sounds in the library, first name seen for each. */
async function librarySounds(service: SupabaseClient): Promise<LibrarySound[]> {
  const rows = await readAllRows<{ id: string; musicId: string | null; musicName: string | null }>(
    (from, to) =>
      service
        .from('ad_library_items')
        .select('id, musicId:raw->musicMeta->>musicId, musicName:raw->musicMeta->>musicName')
        .not('raw->musicMeta->>musicId', 'is', null)
        .order('id', { ascending: true })
        .range(from, to),
    'ad_library_items',
  )
  const byId = new Map<string, LibrarySound>()
  for (const r of rows) {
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

/**
 * Claims a batch for this run: only sounds no other run holds come back, each now leased until
 * `leaseUntil`. Two runs at once therefore never buy the same sound.
 */
async function claim(service: SupabaseClient, ids: string[], now: Date, leaseUntil: string): Promise<Set<string>> {
  // New sounds get a row first (an existing row is left as it is).
  const { error: insertError } = await service
    .from('ad_library_sounds')
    .upsert(ids.map((music_id) => ({ music_id })), { onConflict: 'music_id', ignoreDuplicates: true })
  if (insertError) throw new Error(`ad_library_sounds: ${insertError.message}`)
  const { data, error } = await service
    .from('ad_library_sounds')
    .update({ skip_until: leaseUntil, updated_at: now.toISOString() })
    .in('music_id', ids)
    .or(`skip_until.is.null,skip_until.lt.${now.toISOString()}`)
    .select('music_id')
  if (error) throw new Error(`ad_library_sounds: ${error.message}`)
  return new Set(((data ?? []) as Array<{ music_id: string }>).map((r) => r.music_id))
}

/** Records what a started run cost. false when it couldn't be written: the caller stops buying. */
async function ledgerRow(service: SupabaseClient, run: BoundedRunResult, estimateUsd: number, sounds: number): Promise<{ cost: number; written: boolean }> {
  const cost = run.costUsd ?? estimateUsd
  const { error } = await service.from('workspace_cost_ledger').insert({
    client_workspace_id: null,
    provider: 'apify',
    operation: AD_SOUND_CHECK_OPERATION,
    cost_usd: cost,
    external_id: run.runId,
    units: { sounds, status: run.status },
    // An estimate is corrected by the Apify reconcile cron from the run id.
    basis: run.costUsd == null ? 'rate_table' : 'reported',
  })
  if (error && error.code !== '23505') {
    console.error('[ad-sound-check] cost ledger write failed, stopping:', error.message)
    return { cost, written: false }
  }
  return { cost, written: true }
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

  let existing: SoundRow[]
  try {
    existing = await readAllRows<SoundRow>(
      (from, to) => service.from('ad_library_sounds').select(SOUND_COLUMNS).order('music_id', { ascending: true }).range(from, to),
      'ad_library_sounds',
    )
  } catch (error) {
    // The table arrives with its migration; code can reach production first.
    console.warn('[ad-sound-check] ad_library_sounds not readable:', (error as Error).message)
    return { ...summary, skipped: 'table_missing' }
  }
  const rows = new Map(existing.map((r) => [r.music_id, r]))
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
  if (!wallet?.ok) {
    console.warn('[ad-sound-check] Apify balance unreadable, not starting:', wallet && !wallet.ok ? wallet.detail : 'no answer')
    return { ...summary, deferred: due.length, paused: 'apify_unreadable' }
  }
  if (wallet.remaining < APIFY_FLOOR_USD) {
    console.warn(`[ad-sound-check] Apify has $${wallet.remaining.toFixed(2)} left this month, under $${APIFY_FLOOR_USD}; not starting`)
    return { ...summary, deferred: due.length, paused: 'apify_low' }
  }

  const deadline = started + options.budgetMs
  for (let i = 0; i < due.length; i += SOUND_BATCH_SIZE) {
    const left = deadline - Date.now()
    if (left < MIN_BATCH_MS) {
      summary.deferred += due.length - i
      break
    }
    const candidates = due.slice(i, i + SOUND_BATCH_SIZE)
    const estimateAll = batchEstimateUsd(candidates.length)
    if (overAutoCeiling(spent, estimateAll)) {
      summary.deferred += due.length - i
      summary.paused = 'ceiling'
      break
    }

    const claimed = await claim(service, candidates.map((s) => s.musicId), new Date(), new Date(Date.now() + LEASE_MS).toISOString())
    const batch = candidates.filter((s) => claimed.has(s.musicId))
    if (batch.length === 0) continue
    const estimate = batchEstimateUsd(batch.length)

    const run = await deps.runActor(
      { musics: batch.map((s) => tiktokMusicUrl(s)), resultsPerPage: 1, maxItems: batch.length },
      { waitMs: Math.min(left - MIN_BATCH_MS / 2, MAX_BATCH_WAIT_MS), maxChargeUsd: Math.round(estimate * 2 * 100) / 100 },
    )
    const ledger = await ledgerRow(service, run, estimate, batch.length)
    spent += ledger.cost
    summary.costUsd += ledger.cost
    const at = new Date().toISOString()
    const skip = (days: number) => new Date(now.getTime() + days * DAY_MS).toISOString()

    if (run.indeterminate) {
      // It may have run and billed. Escalate and wait; never buy the same sounds straight away.
      summary.unknown += batch.length
      await deps.alert(service, run, batch.length).catch(() => undefined)
      await upsertSounds(service, batch.map((s) => soundRow(s.musicId, rows.get(s.musicId), {
        skip_until: skip(UNKNOWN_SKIP_DAYS),
        last_error: `Lookup outcome unknown (Apify run ${run.runId}, ${run.status}). Staff were alerted.`,
      }, at)))
    } else {
      // A run that timed out or failed may still have returned some sounds, and they were paid for.
      let counts = new Map<string, number>()
      let readFailed = false
      if (run.datasetId) {
        try {
          counts = soundCountsOf(await deps.readItems(run.datasetId))
        } catch {
          try {
            counts = soundCountsOf(await deps.readItems(run.datasetId))
          } catch (error) {
            readFailed = true
            console.warn(`[ad-sound-check] results of run ${run.runId} unreadable:`, (error as Error).message)
          }
        }
      }
      const succeeded = run.status === 'SUCCEEDED' && !readFailed
      await upsertSounds(service, batch.map((s) => {
        const count = counts.get(s.musicId)
        const old = rows.get(s.musicId)
        if (count != null) {
          summary.checked += 1
          return soundRow(s.musicId, old, {
            video_count: count,
            checked_at: at,
            ...(old?.checked_at ? { video_count_prev: old.video_count, checked_at_prev: old.checked_at } : {}),
            skip_until: null,
            last_error: null,
          }, at)
        }
        if (succeeded) {
          summary.noResult += 1
          // TikTok gave nothing for it (removed, or region-locked). Don't pay for it again this week.
          return soundRow(s.musicId, old, { skip_until: skip(RECHECK_DAYS), last_error: 'TikTok returned no video for this sound.' }, at)
        }
        summary.failed += 1
        return soundRow(s.musicId, old, {
          skip_until: skip(FAILED_SKIP_DAYS),
          last_error: readFailed
            ? `The lookup ran but its results couldn't be read (Apify run ${run.runId}).`
            : `Lookup ${run.status} (Apify run ${run.runId}).`,
        }, at)
      }))
    }

    if (!ledger.written) {
      // A cost the ledger doesn't hold is invisible to the monthly ceiling: buy nothing more, and say so.
      summary.deferred += due.length - (i + candidates.length)
      summary.paused = 'ledger_unwritable'
      await reportOpsAlert(service, {
        kind: 'ad_sound_check_ledger',
        dedupeKey: run.runId,
        message: `The TikTok sound check couldn't record what Apify run ${run.runId} cost, so it stopped. Until costs can be written, the $50 monthly ceiling can't see this spend.`,
        context: { runId: run.runId, costUsd: ledger.cost },
      }).catch(() => undefined)
      break
    }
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
