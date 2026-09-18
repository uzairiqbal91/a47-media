/**
 * The Studio queue (ENG-721): our own line in front of Higgsfield.
 *
 * Why a queue at all when the key allows 20 in flight: the limit is shared by everyone, Higgsfield
 * answers "maximum concurrent requests reached" with a plain 400 and no Retry-After, and the daily
 * budget has to be checked somewhere that sees every job. So a press of Generate only inserts a
 * `waiting` row; {@link drainQueue} feeds Higgsfield, and {@link reconcileRendering} plus the
 * webhook bring results home. Both legs claim a row with a single-statement CAS, so a webhook and
 * a poll racing on the same job is harmless.
 *
 * Every transition writes `updated_at` by hand (no trigger), because the poll leg keys on it.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database, Json } from '@/types/database'
import { callbackUrl } from '@/lib/net/public-base-url'
import {
  HiggsfieldError,
  cancelGeneration,
  estimateGeneration,
  getGenerationStatus,
  submitGeneration,
  uploadInputFile,
  type HiggsfieldStatusResult,
} from './higgsfield-client'
import { buildSubmission, findFeaturedModel, catalogueModel, type StudioModel, type StudioOptions } from './models'
import { readStoredBytes, saveRemoteOutput } from './storage'
import type { StudioInput, StudioKind, StudioStatus } from './types'

type Service = SupabaseClient<Database>
type GenerationRow = Database['public']['Tables']['studio_generations']['Row']

export interface StudioSettings {
  dailyCapUsd: number
  perPersonMaxActive: number
  maxConcurrent: number
  /** The Higgsfield console balance the admin last typed in; null until confirmed once (ENG-728). */
  higgsfieldBalanceUsd: number | null
  higgsfieldBalanceConfirmedAt: string | null
  updatedAt: string
}

const DEFAULT_SETTINGS: StudioSettings = {
  dailyCapUsd: 50,
  perPersonMaxActive: 4,
  maxConcurrent: 20,
  higgsfieldBalanceUsd: null,
  higgsfieldBalanceConfirmedAt: null,
  updatedAt: '',
}

/** When Higgsfield refuses for concurrency, assume one slot fewer for this long. */
const CONCURRENCY_BACKOFF_MS = 60 * 60 * 1000
let assumedSlotPenaltyUntil = 0

/** Rows still `rendering` after this long are asked about even if a webhook should have come. */
const POLL_IDLE_MS = 30_000
/** A job Higgsfield never answered about is given up after this long. */
const STRANDED_MS = 45 * 60 * 1000

export async function loadSettings(client: Service): Promise<StudioSettings> {
  const { data } = await client.from('studio_settings').select('*').eq('id', 1).maybeSingle()
  if (!data) return DEFAULT_SETTINGS
  return {
    dailyCapUsd: Number(data.daily_cap_usd),
    perPersonMaxActive: data.per_person_max_active,
    maxConcurrent: data.max_concurrent,
    higgsfieldBalanceUsd: data.higgsfield_balance_usd === null ? null : Number(data.higgsfield_balance_usd),
    higgsfieldBalanceConfirmedAt: data.higgsfield_balance_confirmed_at,
    updatedAt: data.updated_at,
  }
}

export function utcDayStart(now = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()))
}

export function nextUtcDayStart(now = new Date()): Date {
  const start = utcDayStart(now)
  return new Date(start.getTime() + 24 * 60 * 60 * 1000)
}

/** Sum of estimates since `since` for every job that was, or still may be, charged. */
export async function spentSinceUsd(client: Service, since: Date): Promise<number> {
  const { data } = await client
    .from('studio_generations')
    .select('cost_estimate_usd')
    .gte('created_at', since.toISOString())
    .in('status', ['waiting', 'rendering', 'saving', 'ready'])
  return (data ?? []).reduce((sum, row) => sum + Number(row.cost_estimate_usd ?? 0), 0)
}

/** The Daily team cap's spend: since midnight UTC. */
export function spentTodayUsd(client: Service, now = new Date()): Promise<number> {
  return spentSinceUsd(client, utcDayStart(now))
}

export interface HiggsfieldBalance {
  confirmedUsd: number
  confirmedAt: string
  spentSinceUsd: number
  /** What Higgsfield should show now: the confirmed figure minus every charged estimate since. */
  estimatedUsd: number
}

/**
 * The running balance (ENG-728). Null until the admin has confirmed a figure once. Estimates are
 * the same numbers the Daily team cap counts, so a job that fails or is refused drops out of both.
 */
export async function higgsfieldBalance(client: Service, settings: StudioSettings): Promise<HiggsfieldBalance | null> {
  if (settings.higgsfieldBalanceUsd === null || !settings.higgsfieldBalanceConfirmedAt) return null
  const spent = await spentSinceUsd(client, new Date(settings.higgsfieldBalanceConfirmedAt))
  return {
    confirmedUsd: settings.higgsfieldBalanceUsd,
    confirmedAt: settings.higgsfieldBalanceConfirmedAt,
    spentSinceUsd: Math.round(spent * 100) / 100,
    estimatedUsd: Math.round((settings.higgsfieldBalanceUsd - spent) * 100) / 100,
  }
}

export interface SlotSnapshot {
  busy: number
  waiting: number
  perPerson: Map<string, number>
}

export async function slotSnapshot(client: Service): Promise<SlotSnapshot> {
  const { data } = await client
    .from('studio_generations')
    .select('created_by, status')
    .in('status', ['waiting', 'rendering', 'saving'])
  const perPerson = new Map<string, number>()
  let busy = 0
  let waiting = 0
  for (const row of data ?? []) {
    if (row.status === 'waiting') waiting += 1
    else {
      busy += 1
      perPerson.set(row.created_by, (perPerson.get(row.created_by) ?? 0) + 1)
    }
  }
  return { busy, waiting, perPerson }
}

export function resolveModel(modelId: string, endpoint: string, kind: StudioKind): StudioModel {
  return findFeaturedModel(modelId) ?? catalogueModel(endpoint, endpoint.split('/').slice(-2).join(' '), kind, [])
}

function parseInputs(raw: Json): StudioInput[] {
  if (!Array.isArray(raw)) return []
  return raw
    .map((item) => {
      if (!item || typeof item !== 'object') return null
      const o = item as { assetId?: unknown; role?: unknown }
      if (typeof o.assetId !== 'string') return null
      const role = o.role === 'start' || o.role === 'end' || o.role === 'reference' ? o.role : 'reference'
      return { assetId: o.assetId, role }
    })
    .filter((x): x is StudioInput => x !== null)
}

function parseOptions(raw: Json): StudioOptions {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const out: StudioOptions = {}
  for (const [k, v] of Object.entries(raw)) {
    if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') out[k] = v
  }
  return out
}

async function transition(
  client: Service,
  id: string,
  from: StudioStatus | StudioStatus[],
  patch: Partial<Database['public']['Tables']['studio_generations']['Update']>,
): Promise<boolean> {
  let query = client
    .from('studio_generations')
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq('id', id)
  query = Array.isArray(from) ? query.in('status', from) : query.eq('status', from)
  const { data } = await query.select('id').maybeSingle()
  return !!data
}

/** Hand every input picture to Higgsfield's storage and return the public URLs by role. */
async function resolveInputUrls(client: Service, inputs: StudioInput[]) {
  const out = { startUrl: null as string | null, endUrl: null as string | null, referenceUrls: [] as string[] }
  if (inputs.length === 0) return out
  const ids = inputs.map((i) => i.assetId)
  const { data: assets } = await client.from('studio_assets').select('id, storage_path, mime_type').in('id', ids)
  const byId = new Map((assets ?? []).map((a) => [a.id, a]))
  for (const input of inputs) {
    const asset = byId.get(input.assetId)
    if (!asset) throw new Error('One of the attached pictures no longer exists.')
    const bytes = await readStoredBytes(client, asset.storage_path)
    const url = await uploadInputFile(bytes, asset.mime_type)
    if (input.role === 'start') out.startUrl = url
    else if (input.role === 'end') out.endUrl = url
    else out.referenceUrls.push(url)
  }
  return out
}

function plainFailure(err: unknown): string {
  if (err instanceof HiggsfieldError) {
    if (err.kind === 'auth') return 'Studio cannot reach Higgsfield: the API key was refused.'
    if (err.kind === 'validation') return `Higgsfield refused the request: ${err.message}`
    if (err.kind === 'network') return 'Higgsfield did not answer. We will try again.'
    return `Higgsfield error: ${err.message}`
  }
  return err instanceof Error ? err.message : 'Something went wrong.'
}

export interface DrainResult {
  submitted: number
  failed: number
  heldForBudget: number
  heldForSlots: number
}

/**
 * Submit waiting rows while slots and budget allow. First come, first served, except nobody may
 * hold more than the per-person maximum. A concurrency refusal from Higgsfield stops the pass and
 * lowers the assumed limit by one for an hour.
 */
export async function drainQueue(client: Service): Promise<DrainResult> {
  const result: DrainResult = { submitted: 0, failed: 0, heldForBudget: 0, heldForSlots: 0 }
  const settings = await loadSettings(client)
  const snapshot = await slotSnapshot(client)
  if (snapshot.waiting === 0) return result

  const penalty = Date.now() < assumedSlotPenaltyUntil ? 1 : 0
  let free = Math.max(0, settings.maxConcurrent - penalty - snapshot.busy)
  if (free === 0) {
    result.heldForSlots = snapshot.waiting
    return result
  }

  const { data: waitingRows } = await client
    .from('studio_generations')
    .select('*')
    .eq('status', 'waiting')
    .order('created_at', { ascending: true })
    .limit(50)

  let spent = await spentTodayUsd(client)

  for (const row of waitingRows ?? []) {
    if (free <= 0) {
      result.heldForSlots += 1
      continue
    }
    const mine = snapshot.perPerson.get(row.created_by) ?? 0
    if (mine >= settings.perPersonMaxActive) {
      result.heldForSlots += 1
      continue
    }
    if (spent + Number(row.cost_estimate_usd) > settings.dailyCapUsd) {
      result.heldForBudget += 1
      continue
    }

    const claimed = await transition(client, row.id, 'waiting', { status: 'rendering', submitted_at: new Date().toISOString() })
    if (!claimed) continue

    try {
      const model = resolveModel(row.model_id, row.endpoint, row.kind as StudioKind)
      const inputs = await resolveInputUrls(client, parseInputs(row.inputs))
      const built = buildSubmission(model, row.prompt, parseOptions(row.options), inputs)
      if (!built.submission) throw new Error(built.error)

      let estimate = Number(row.cost_estimate_usd)
      try {
        const priced = await estimateGeneration(built.submission.endpoint, built.submission.body)
        if (priced.usd !== null) estimate = priced.usd
      } catch (err) {
        if (err instanceof HiggsfieldError && err.kind === 'validation') throw err
      }
      if (spent + estimate > settings.dailyCapUsd) {
        await transition(client, row.id, 'rendering', { status: 'waiting', submitted_at: null, cost_estimate_usd: estimate })
        result.heldForBudget += 1
        continue
      }

      const webhook = callbackUrl(`/api/webhook/higgsfield?job=${row.id}&token=${row.webhook_secret}`)
      const submitted = await submitGeneration(built.submission.endpoint, built.submission.body, webhook)
      await client
        .from('studio_generations')
        .update({
          endpoint: built.submission.endpoint,
          higgsfield_request_id: submitted.requestId,
          status_url: submitted.statusUrl,
          cancel_url: submitted.cancelUrl,
          cost_estimate_usd: estimate,
          updated_at: new Date().toISOString(),
        })
        .eq('id', row.id)
      spent += estimate
      free -= 1
      snapshot.perPerson.set(row.created_by, mine + 1)
      result.submitted += 1
    } catch (err) {
      if (err instanceof HiggsfieldError && err.kind === 'concurrency') {
        assumedSlotPenaltyUntil = Date.now() + CONCURRENCY_BACKOFF_MS
        await transition(client, row.id, 'rendering', { status: 'waiting', submitted_at: null })
        result.heldForSlots += 1
        break
      }
      if (err instanceof HiggsfieldError && err.kind === 'network') {
        await transition(client, row.id, 'rendering', { status: 'waiting', submitted_at: null })
        result.heldForSlots += 1
        break
      }
      await transition(client, row.id, 'rendering', {
        status: 'failed',
        error_message: plainFailure(err),
        completed_at: new Date().toISOString(),
        completed_via: 'submit',
      })
      result.failed += 1
      console.error('[studio] submit failed', { id: row.id, error: err instanceof Error ? err.message : err })
    }
  }
  return result
}

function failureMessage(status: HiggsfieldStatusResult): string {
  if (status.status === 'nsfw') return 'Higgsfield refused this prompt (safety filter). Nothing was charged.'
  if (status.status === 'canceled') return 'Canceled.'
  const detail = status.error?.trim()
  return detail && detail !== 'Generation failed'
    ? `Higgsfield could not finish this one: ${detail}. Nothing was charged.`
    : 'Higgsfield could not finish this one. Nothing was charged.'
}

/**
 * Bring a finished Higgsfield request home. Safe to call from the webhook and the poll: the CAS
 * from `rendering` decides which leg does the work.
 */
export async function finishJob(
  client: Service,
  row: Pick<GenerationRow, 'id' | 'created_by' | 'kind' | 'status'>,
  status: HiggsfieldStatusResult,
  via: 'webhook' | 'poll',
): Promise<'saved' | 'failed' | 'skipped' | 'pending'> {
  if (status.status === 'queued' || status.status === 'in_progress') return 'pending'

  if (status.status !== 'completed') {
    const claimed = await transition(client, row.id, 'rendering', {
      status: status.status === 'canceled' ? 'canceled' : 'failed',
      error_message: failureMessage(status),
      cost_estimate_usd: 0,
      completed_at: new Date().toISOString(),
      completed_via: via,
    })
    return claimed ? 'failed' : 'skipped'
  }

  if (status.outputUrls.length === 0) {
    const claimed = await transition(client, row.id, 'rendering', {
      status: 'failed',
      error_message: 'Higgsfield reported success but sent no file.',
      completed_at: new Date().toISOString(),
      completed_via: via,
    })
    return claimed ? 'failed' : 'skipped'
  }

  const claimed = await transition(client, row.id, 'rendering', { status: 'saving' })
  if (!claimed) return 'skipped'

  try {
    for (const [index, url] of status.outputUrls.entries()) {
      const saved = await saveRemoteOutput(client, {
        url,
        jobId: row.id,
        userId: row.created_by,
        kind: row.kind as StudioKind,
        index,
      })
      await client.from('studio_assets').insert({
        generation_id: row.id,
        created_by: row.created_by,
        kind: row.kind,
        source: 'generated',
        storage_path: saved.storagePath,
        thumbnail_path: saved.thumbnailPath,
        mime_type: saved.mimeType,
        width: saved.width,
        height: saved.height,
        duration_seconds: saved.durationSeconds,
        bytes: saved.bytes,
        provider_url: url,
      })
    }
    await transition(client, row.id, 'saving', {
      status: 'ready',
      completed_at: new Date().toISOString(),
      completed_via: via,
    })
    return 'saved'
  } catch (err) {
    // The file exists on Higgsfield for days; let the poll leg retry the copy rather than fail.
    console.error('[studio] save failed', { id: row.id, error: err instanceof Error ? err.message : err })
    await transition(client, row.id, 'saving', { status: 'rendering' })
    return 'skipped'
  }
}

export interface ReconcileResult {
  polled: number
  saved: number
  failed: number
  stranded: number
}

/** Ask Higgsfield about rows the webhook has not closed. Runs every minute; near-free when idle. */
export async function reconcileRendering(client: Service): Promise<ReconcileResult> {
  const result: ReconcileResult = { polled: 0, saved: 0, failed: 0, stranded: 0 }
  const cutoff = new Date(Date.now() - POLL_IDLE_MS).toISOString()
  const { data: rows } = await client
    .from('studio_generations')
    .select('id, created_by, kind, status, higgsfield_request_id, submitted_at, updated_at')
    .eq('status', 'rendering')
    .not('higgsfield_request_id', 'is', null)
    .lt('updated_at', cutoff)
    .order('updated_at', { ascending: true })
    .limit(25)

  for (const row of rows ?? []) {
    result.polled += 1
    try {
      const status = await getGenerationStatus(row.higgsfield_request_id as string)
      const outcome = await finishJob(client, row, status, 'poll')
      if (outcome === 'saved') result.saved += 1
      else if (outcome === 'failed') result.failed += 1
      else if (outcome === 'pending') {
        const age = Date.now() - new Date(row.submitted_at ?? row.updated_at).getTime()
        if (age > STRANDED_MS) {
          await cancelGeneration(row.higgsfield_request_id as string).catch(() => false)
          await transition(client, row.id, 'rendering', {
            status: 'failed',
            error_message: 'Higgsfield took too long and the job was given up. Nothing was charged.',
            cost_estimate_usd: 0,
            completed_at: new Date().toISOString(),
            completed_via: 'poll',
          })
          result.stranded += 1
        } else {
          await client.from('studio_generations').update({ updated_at: new Date().toISOString() }).eq('id', row.id)
        }
      }
    } catch (err) {
      console.error('[studio] poll failed', { id: row.id, error: err instanceof Error ? err.message : err })
    }
  }
  return result
}

/** A waiting row leaves the line at once; a rendering row is cancelled at Higgsfield when still queued. */
export async function cancelJob(client: Service, row: Pick<GenerationRow, 'id' | 'status' | 'higgsfield_request_id'>): Promise<boolean> {
  if (row.status === 'waiting') {
    return transition(client, row.id, 'waiting', {
      status: 'canceled',
      cost_estimate_usd: 0,
      completed_at: new Date().toISOString(),
      completed_via: 'user',
    })
  }
  if (row.status === 'rendering' && row.higgsfield_request_id) {
    const cancelled = await cancelGeneration(row.higgsfield_request_id)
    if (!cancelled) return false
    return transition(client, row.id, 'rendering', {
      status: 'canceled',
      cost_estimate_usd: 0,
      completed_at: new Date().toISOString(),
      completed_via: 'user',
    })
  }
  return false
}

export async function hasActiveWork(client: Service): Promise<boolean> {
  const { data } = await client
    .from('studio_generations')
    .select('id')
    .in('status', ['waiting', 'rendering', 'saving'])
    .limit(1)
  return (data?.length ?? 0) > 0
}
