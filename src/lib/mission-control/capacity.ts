import type { SupabaseClient } from '@supabase/supabase-js'

import { accountStopUntil } from '@/lib/ai/byteplus-accounts'
import { countActiveFalLanes, falAdmissionLane, getFalH3MaxConcurrent, getFalKlingMaxConcurrent } from '@/lib/ai/provider-concurrency'
import { readVideoConcurrency } from '@/lib/ops/vendor-wallets'

/**
 * ENG-1262 — live video capacity for Mission Control: jobs holding a vendor slot against that
 * vendor's limit, jobs waiting to be sent, and the busiest point per day.
 *
 * Live numbers reuse the queue's own counters (`readVideoConcurrency`, `countActiveFalLanes`), so
 * the panel and the drain can never disagree about what "full" means. History needs no table: it
 * is the peak overlap of `processing_started_at` → `completed_at` per lane per UTC day.
 */

export type CapacityLane =
  | 'byteplus-0'
  | 'byteplus-1'
  | 'byteplus'
  | 'fal-kling'
  | 'fal-h3'
  | 'higgsfield'
  | 'dashscope'

export interface CapacityRow {
  lane: CapacityLane
  label: string
  /** Jobs holding a slot. Null when the count could not be read. */
  active: number | null
  /** Null means the lane takes no new jobs (a stopped BytePlus account) or has no written limit. */
  cap: number | null
  /** Jobs queued for this vendor and not yet sent. Null when this lane has no queue of its own. */
  waiting: number | null
  /** Upcoming change to this lane's limit, in plain words. */
  note: string | null
}

export interface DailyPeak {
  day: string
  peak: number
}

export interface CapacitySnapshot {
  rows: CapacityRow[]
  history: Array<{ lane: CapacityLane; label: string; days: DailyPeak[] }>
  readAt: string
  historyError: boolean
}

export const HISTORY_DAYS = 14
const ACCOUNT_AFTER_STOP = 10
const PAGE = 1000

const LABELS: Record<CapacityLane, string> = {
  'byteplus-0': 'BytePlus Account 1',
  'byteplus-1': 'BytePlus Account 2',
  byteplus: 'BytePlus (all accounts)',
  'fal-kling': 'FAL Kling + Seedance',
  'fal-h3': 'FAL MiniMax H3',
  higgsfield: 'Higgsfield',
  dashscope: 'DashScope',
}

const HISTORY_LANES: CapacityLane[] = ['byteplus-0', 'byteplus-1', 'fal-kling', 'fal-h3', 'higgsfield', 'dashscope']

export function usageLevel(active: number | null, cap: number | null): 'ok' | 'warn' | 'full' | 'unknown' {
  if (active == null) return 'unknown'
  if (cap == null || cap === 0) return active > 0 ? 'full' : 'unknown'
  if (active >= cap) return 'full'
  if (active >= cap * 0.8) return 'warn'
  return 'ok'
}

function formatStopDate(isoDay: string): string {
  return new Date(`${isoDay}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })
}

function accountNote(index: number, cap: number | null, now: Date): string | null {
  const until = accountStopUntil(index)
  if (!until || now.toISOString().slice(0, 10) >= until) return null
  // The limit drops at Malaysia midnight, eight hours before this UTC day.
  // Once that has happened the cap is already the later number, so the note is over.
  if (cap != null && cap <= ACCOUNT_AFTER_STOP) return null
  return `${cap ?? '?'} → ${ACCOUNT_AFTER_STOP} on ${formatStopDate(until)}`
}

interface WindowRow {
  provider: string | null
  model: string | null
  account_index: number | null
  processing_started_at: string | null
  completed_at: string | null
  updated_at: string | null
  status: string | null
}

export function laneForRow(row: Pick<WindowRow, 'provider' | 'model' | 'account_index'>): CapacityLane | null {
  switch (row.provider) {
    case 'byteplus':
      if (row.account_index === 0) return 'byteplus-0'
      if (row.account_index === 1) return 'byteplus-1'
      return null
    case 'fal': return falAdmissionLane(row.model)
    case 'higgsfield': return 'higgsfield'
    case 'dashscope': return 'dashscope'
    default: return null
  }
}

/**
 * Busiest point per lane per UTC day: a sweep over start (+1) and end (−1) events.
 * A job still running ends at `now`. A finished row without `completed_at` (failures) ends at
 * `updated_at`, the last time anything touched it.
 */
export function dailyPeaks(rows: WindowRow[], now: Date, days = HISTORY_DAYS): Map<CapacityLane, DailyPeak[]> {
  const dayKeys: string[] = []
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
  for (let i = days - 1; i >= 0; i -= 1) {
    dayKeys.push(new Date(today - i * 86_400_000).toISOString().slice(0, 10))
  }
  const windowStart = today - (days - 1) * 86_400_000

  const events = new Map<CapacityLane, Array<[number, number]>>()
  for (const row of rows) {
    const lane = laneForRow(row)
    if (!lane || !row.processing_started_at) continue
    const start = new Date(row.processing_started_at).getTime()
    const running = row.status === 'processing' || row.status === 'downloading'
    const endRaw = running ? null : (row.completed_at ?? row.updated_at)
    const end = endRaw ? new Date(endRaw).getTime() : now.getTime()
    if (Number.isNaN(start) || Number.isNaN(end) || end < start || end < windowStart) continue
    const list = events.get(lane) ?? []
    list.push([start, 1], [end, -1])
    events.set(lane, list)
  }

  const result = new Map<CapacityLane, DailyPeak[]>()
  for (const lane of HISTORY_LANES) {
    const peaks = new Map(dayKeys.map((day) => [day, 0]))
    // Ends sort before starts at the same instant, so a back-to-back handoff is not double-counted.
    const list = (events.get(lane) ?? []).sort((a, b) => a[0] - b[0] || a[1] - b[1])
    let running = 0
    let cursorDay = new Date(windowStart).toISOString().slice(0, 10)
    for (const [at, delta] of list) {
      const day = new Date(Math.max(at, windowStart)).toISOString().slice(0, 10)
      // Jobs carried over midnight count toward every day they span.
      if (day !== cursorDay) {
        for (const key of dayKeys) {
          if (key > cursorDay && key <= day && peaks.has(key)) peaks.set(key, Math.max(peaks.get(key) ?? 0, running))
        }
        cursorDay = day
      }
      running += delta
      if (peaks.has(day)) peaks.set(day, Math.max(peaks.get(day) ?? 0, running))
    }
    for (const key of dayKeys) {
      if (key > cursorDay) peaks.set(key, Math.max(peaks.get(key) ?? 0, running))
    }
    result.set(lane, dayKeys.map((day) => ({ day, peak: peaks.get(day) ?? 0 })))
  }
  return result
}

async function readWindowRows(client: SupabaseClient, since: Date): Promise<WindowRow[] | null> {
  const columns = 'provider, model, account_index, processing_started_at, completed_at, updated_at, status'
  const rows: WindowRow[] = []
  // Rows started in the window, plus anything started earlier that was still running into it.
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await client
      .from('ai_video_generations')
      .select(columns)
      .not('processing_started_at', 'is', null)
      .or(`processing_started_at.gte.${since.toISOString()},updated_at.gte.${since.toISOString()}`)
      .order('processing_started_at', { ascending: true })
      .range(from, from + PAGE - 1)
    if (error || !data) return null
    rows.push(...(data as WindowRow[]))
    if (data.length < PAGE) return rows
  }
}

async function readWaiting(client: SupabaseClient): Promise<Map<string, number> | null> {
  const { data, error } = await client
    .from('ai_video_generations')
    .select('provider, model')
    .eq('status', 'pending')
    .is('external_task_id', null)
  if (error || !data) return null
  const counts = new Map<string, number>()
  for (const row of data as Array<{ provider: string | null; model: string | null }>) {
    const key = row.provider === 'fal' ? falAdmissionLane(row.model) : row.provider
    if (key) counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  return counts
}

export async function loadCapacity(client: SupabaseClient, now = new Date()): Promise<CapacitySnapshot> {
  const since = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) - (HISTORY_DAYS - 1) * 86_400_000)
  const [snapshot, falLanes, waiting, windowRows] = await Promise.all([
    readVideoConcurrency(client),
    countActiveFalLanes(client).catch(() => null),
    readWaiting(client).catch(() => null),
    readWindowRows(client, since).catch(() => null),
  ])

  const waitingFor = (key: string): number | null => (waiting ? (waiting.get(key) ?? 0) : null)
  const provider = (name: string) => snapshot.providers.find((slot) => slot.provider === name)

  const rows: CapacityRow[] = []
  for (const account of snapshot.byteplusAccounts) {
    const lane = `byteplus-${account.index}` as CapacityLane
    rows.push({
      lane,
      label: LABELS[lane] ?? `BytePlus Account ${account.index + 1}`,
      active: account.active,
      cap: account.cap,
      waiting: null,
      note: accountNote(account.index, account.cap, now),
    })
  }
  const byteplus = provider('byteplus')
  rows.push({ lane: 'byteplus', label: LABELS.byteplus, active: byteplus?.active ?? null, cap: byteplus?.cap ?? null, waiting: waitingFor('byteplus'), note: null })
  rows.push({ lane: 'fal-kling', label: LABELS['fal-kling'], active: falLanes?.kling ?? null, cap: getFalKlingMaxConcurrent(), waiting: waitingFor('fal-kling'), note: null })
  rows.push({ lane: 'fal-h3', label: LABELS['fal-h3'], active: falLanes?.h3 ?? null, cap: getFalH3MaxConcurrent(), waiting: waitingFor('fal-h3'), note: null })
  const higgsfield = provider('higgsfield')
  rows.push({ lane: 'higgsfield', label: LABELS.higgsfield, active: higgsfield?.active ?? null, cap: higgsfield?.cap ?? null, waiting: waitingFor('higgsfield'), note: null })
  const dashscope = provider('dashscope')
  rows.push({ lane: 'dashscope', label: LABELS.dashscope, active: dashscope?.active ?? null, cap: dashscope?.cap ?? null, waiting: waitingFor('dashscope'), note: null })

  const peaks = windowRows ? dailyPeaks(windowRows, now) : new Map<CapacityLane, DailyPeak[]>()
  const history = HISTORY_LANES
    .filter((lane) => lane !== 'byteplus-1' || snapshot.byteplusAccounts.length > 1)
    .map((lane) => ({ lane, label: LABELS[lane], days: peaks.get(lane) ?? [] }))

  return { rows, history, readAt: now.toISOString(), historyError: windowRows == null }
}
