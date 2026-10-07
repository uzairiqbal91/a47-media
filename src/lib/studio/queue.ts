/**
 * The Studio queue (ENG-721): our own line in front of Higgsfield.
 *
 * Why a queue at all when the key allows 20 in flight: the limit is shared by everyone, and
 * Higgsfield answers "maximum concurrent requests reached" with a plain 400 and no Retry-After. So a
 * press of Generate only inserts a `waiting` row; {@link drainQueue} feeds Higgsfield, and {@link reconcileRendering} plus the
 * webhook bring results home. Both legs claim a row with a single-statement CAS, so a webhook and
 * a poll racing on the same job is harmless.
 *
 * Every transition writes `updated_at` by hand (no trigger), because the poll leg keys on it.
 */

import { randomUUID } from 'crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database, Json } from '@/types/database'
import { callbackUrl } from '@/lib/net/public-base-url'
import {
  HiggsfieldError,
  cancelGeneration,
  estimateGeneration,
  getGenerationStatus,
  isAmbiguousSubmitFailure,
  submitGeneration,
  uploadInputFile,
  type HiggsfieldStatusResult,
} from './higgsfield-client'
import { buildSubmission, findFeaturedModel, catalogueModel, outputMustBeSilent, type ResolvedInputs, type StudioModel, type StudioOptions } from './models'
import { readStoredBytes, saveJoinedExtension, saveRemoteOutput, type SavedFile } from './storage'
import { ExtendJoinSkipped, joinFailureNote } from './extend-join'
import { isSourceRole, parseInputRole, type StudioInput, type StudioKind, type StudioStatus } from './types'
import { keepAlive } from '@/lib/ai/usage-meter'
import { recordVendorCost } from '@/lib/costs/record-vendor-cost'

type Service = SupabaseClient<Database>
type GenerationRow = Database['public']['Tables']['studio_generations']['Row']

export interface StudioSettings {
  perPersonMaxActive: number
  maxConcurrent: number
  /** The Higgsfield console balance the admin last typed in; null until confirmed once (ENG-728). */
  higgsfieldBalanceUsd: number | null
  higgsfieldBalanceConfirmedAt: string | null
  /** After a submit Higgsfield did not answer, the line is held until then (ENG-835). */
  submitPausedUntil: string | null
  updatedAt: string
}

const DEFAULT_SETTINGS: StudioSettings = {
  perPersonMaxActive: 4,
  maxConcurrent: 20,
  higgsfieldBalanceUsd: null,
  higgsfieldBalanceConfirmedAt: null,
  submitPausedUntil: null,
  updatedAt: '',
}

/** When Higgsfield refuses for concurrency, assume one slot fewer for this long. */
const CONCURRENCY_BACKOFF_MS = 60 * 60 * 1000
let assumedSlotPenaltyUntil = 0

/** Rows still `rendering` after this long are asked about even if a webhook should have come. */
const POLL_IDLE_MS = 30_000
/** A job Higgsfield never answered about is given up after this long. */
const STRANDED_MS = 45 * 60 * 1000
/** A callback, or a poll of a known request id, can finish a job from either state. */
const ADOPTABLE: StudioStatus[] = ['rendering', 'unconfirmed']
/** A submitted job's price may still be written: never onto one a callback refused or cancelled at $0. */
const CHARGED_IN_FLIGHT: StudioStatus[] = ['rendering', 'saving', 'ready']
/** Higgsfield keeps outputs about 7 days; an unconfirmed job with a request id is asked about until then. */
const UNCONFIRMED_POLL_WINDOW_MS = 7 * 24 * 60 * 60 * 1000
/** An unconfirmed job is not in a hurry: ask about each one at most this often. */
const UNCONFIRMED_POLL_EVERY_MS = 10 * 60 * 1000
/** One drain at a time; the holder renews before every row, so only a dead drain lets it lapse. */
const DRAIN_LEASE_SECONDS = 120
/** Passes one lease may run when jobs keep arriving mid-pass (their own drains were skipped). */
const MAX_DRAIN_PASSES = 3
/** How long every drain holds the line after a paid submit Higgsfield did not answer. */
const SUBMIT_PAUSE_MS = 5 * 60 * 1000
/** A drain stops claiming new rows after this long, so a started row can finish inside its route. */
const DEFAULT_CLAIM_BUDGET_MS = 120_000
/** A row left in `saving` this long lost its copy mid-way (the function died); the poll retries it. */
const SAVING_STALE_MS = 15 * 60 * 1000
/** Waits before each attempt to record a request id Higgsfield returned. */
const REQUEST_ID_WRITE_DELAYS_MS = [0, 500, 2_000]

export async function loadSettings(client: Service): Promise<StudioSettings> {
  const { data } = await client.from('studio_settings').select('*').eq('id', 1).maybeSingle()
  if (!data) return DEFAULT_SETTINGS
  return {
    perPersonMaxActive: data.per_person_max_active,
    maxConcurrent: data.max_concurrent,
    higgsfieldBalanceUsd: data.higgsfield_balance_usd === null ? null : Number(data.higgsfield_balance_usd),
    higgsfieldBalanceConfirmedAt: data.higgsfield_balance_confirmed_at,
    submitPausedUntil: data.submit_paused_until ?? null,
    updatedAt: data.updated_at,
  }
}

/**
 * Sum of estimates for every job that was, or still may be, charged since `since`: counted from
 * when it was sent, or from when it was queued while it still waits (`studio_spent_since`, ENG-835).
 */
export async function spentSinceUsd(client: Service, since: Date): Promise<number> {
  const { data, error } = await client.rpc('studio_spent_since', { p_since: since.toISOString() })
  if (error) throw new Error(`Could not total Studio spend: ${error.message}`)
  return Number(data ?? 0)
}

export interface HiggsfieldBalance {
  confirmedUsd: number
  confirmedAt: string
  spentSinceUsd: number
  /** What Higgsfield should show now: the confirmed figure minus every charged estimate since. */
  estimatedUsd: number
}

/**
 * The running balance (ENG-728). Null until the admin has confirmed a figure once. A job that fails
 * or is refused drops out, because Higgsfield does not charge for it.
 */
export async function higgsfieldBalance(client: Service, settings: StudioSettings): Promise<HiggsfieldBalance | null> {
  if (settings.higgsfieldBalanceUsd === null || !settings.higgsfieldBalanceConfirmedAt) return null
  let spent: number
  try {
    spent = await spentSinceUsd(client, new Date(settings.higgsfieldBalanceConfirmedAt))
  } catch (err) {
    // A wrong figure is worse than none: hide the chip rather than show the confirmed amount.
    console.error('[studio] balance unavailable', err instanceof Error ? err.message : err)
    return null
  }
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

/** For display: a count that could not be read shows as nothing running. */
export async function slotSnapshot(client: Service): Promise<SlotSnapshot> {
  return (await readSlots(client)) ?? { busy: 0, waiting: 0, perPerson: new Map() }
}

/** The live counts, or null when they could not be read: the drain must not admit on a guess (ENG-836). */
async function readSlots(client: Service): Promise<SlotSnapshot | null> {
  const { data, error } = await client
    .from('studio_generations')
    .select('created_by, status')
    .in('status', ['waiting', 'rendering', 'saving'])
  if (error) {
    console.error('[studio] slot counts unreadable; holding the line', error.message)
    return null
  }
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
      const role = parseInputRole(o.role) ?? 'reference'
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
  /** Only onto a row that has no request id yet, so a stale read cannot overwrite a saved one. */
  opts: { withoutRequestId?: boolean } = {},
): Promise<boolean> {
  let query = client
    .from('studio_generations')
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq('id', id)
  query = Array.isArray(from) ? query.in('status', from) : query.eq('status', from)
  if (opts.withoutRequestId) query = query.is('higgsfield_request_id', null)
  const { data } = await query.select('id').maybeSingle()
  return !!data
}

const INPUT_UPLOAD_CONCURRENCY = 4

/** Hand every input to Higgsfield's storage and return the public URLs by role and, for references, kind. */
async function resolveInputUrls(client: Service, inputs: StudioInput[]): Promise<ResolvedInputs> {
  const out: ResolvedInputs = { startUrl: null, endUrl: null, referenceUrls: [], referenceVideoUrls: [], referenceAudioUrls: [], sourceUrl: null, sourceTask: null }
  if (inputs.length === 0) return out
  const ids = inputs.map((i) => i.assetId)
  const { data: assets } = await client.from('studio_assets').select('id, kind, storage_path, mime_type').in('id', ids)
  const byId = new Map((assets ?? []).map((a) => [a.id, a]))
  const rows = inputs.map((input) => {
    const asset = byId.get(input.assetId)
    if (!asset) throw new Error('One of the attached pictures or clips no longer exists.')
    return { input, asset }
  })
  // A few at a time: up to 15 files (clips among them) one after another could outlast the claim.
  const urls: string[] = []
  for (let i = 0; i < rows.length; i += INPUT_UPLOAD_CONCURRENCY) {
    const batch = rows.slice(i, i + INPUT_UPLOAD_CONCURRENCY)
    urls.push(...(await Promise.all(batch.map(async ({ asset }) => uploadInputFile(await readStoredBytes(client, asset.storage_path), asset.mime_type)))))
  }
  for (const [index, { input, asset }] of rows.entries()) {
    const url = urls[index]
    if (input.role === 'start') out.startUrl = url
    else if (input.role === 'end') out.endUrl = url
    else if (isSourceRole(input.role)) {
      out.sourceUrl = url
      out.sourceTask = input.role
    }
    else if (asset.kind === 'video') out.referenceVideoUrls.push(url)
    else if (asset.kind === 'audio') out.referenceAudioUrls.push(url)
    else out.referenceUrls.push(url)
  }
  return out
}

function plainFailure(err: unknown): string {
  if (err instanceof HiggsfieldError) {
    if (err.kind === 'auth') return 'Studio cannot reach Higgsfield: the API key was refused.'
    if (err.kind === 'credits') return 'Higgsfield is out of credit, so nothing was charged. Ask an admin to top up the Higgsfield account, then generate again.'
    if (err.kind === 'validation') return `Higgsfield refused the request: ${err.message}`
    if (err.kind === 'network') return 'Higgsfield did not answer. We will try again.'
    if (err.kind === 'unavailable') return 'Higgsfield says this model is switched off or not ready right now, so nothing was charged. Try again in a few minutes.'
    return `Higgsfield error: ${err.message}`
  }
  return err instanceof Error ? err.message : 'Something went wrong.'
}

export interface DrainResult {
  submitted: number
  failed: number
  heldForSlots: number
  /** Sent, but Higgsfield's answer never came: left rendering for the webhook, never re-sent. */
  unconfirmed: number
  /** Another drain held the lease, so this one did nothing. */
  skipped: boolean
}

/**
 * Submit waiting rows while slots allow. First come, first served, except nobody may hold more
 * than the per-person maximum. A concurrency refusal from Higgsfield stops the pass and lowers the
 * assumed limit by one for an hour.
 *
 * The cron, Generate, the webhook and cancel all drain, and each pass counts slots from its own
 * snapshot, so only one runs at a time. A drain that finds the lease taken does nothing, so the
 * holder runs another pass when jobs were queued during its own. The lease fails open: if the lease
 * call itself errors, the pass runs anyway, because an occasional extra admission beats a Studio
 * that never drains.
 */
export async function drainQueue(client: Service, opts: { claimBudgetMs?: number } = {}): Promise<DrainResult> {
  const claimDeadline = Date.now() + (opts.claimBudgetMs ?? DEFAULT_CLAIM_BUDGET_MS)
  const token = randomUUID()
  const lease = await client.rpc('studio_try_drain_lease', { p_token: token, p_seconds: DRAIN_LEASE_SECONDS })
  if (lease.error) console.error('[studio] drain lease unavailable; draining without it', lease.error.message)
  else if (!lease.data) return { submitted: 0, failed: 0, heldForSlots: 0, unconfirmed: 0, skipped: true }

  /** False once another drain has taken a lapsed lease, or the claim budget is spent. */
  const renew = async (): Promise<boolean> => {
    if (Date.now() > claimDeadline) return false
    if (lease.error) return true
    const { data, error } = await client.rpc('studio_try_drain_lease', { p_token: token, p_seconds: DRAIN_LEASE_SECONDS })
    return !!error || !!data
  }

  const total: DrainResult = { submitted: 0, failed: 0, heldForSlots: 0, unconfirmed: 0, skipped: false }
  try {
    for (let pass = 0; pass < MAX_DRAIN_PASSES; pass += 1) {
      const startedAt = new Date().toISOString()
      const { result, halted } = await drainPass(client, renew)
      total.submitted += result.submitted
      total.failed += result.failed
      total.heldForSlots = result.heldForSlots
      total.unconfirmed += result.unconfirmed
      if (halted) break
      const { data: arrived } = await client.from('studio_generations').select('id').eq('status', 'waiting').gte('created_at', startedAt).limit(1)
      if (!arrived?.length) break
    }
    return total
  } finally {
    if (!lease.error) {
      const { error } = await client.rpc('studio_release_drain_lease', { p_token: token })
      if (error) console.error('[studio] drain lease release failed; it expires on its own', error.message)
    }
  }
}

/** One pass over the line. `halted` means another pass now would only repeat the same refusal. */
async function drainPass(client: Service, renew: () => Promise<boolean>): Promise<{ result: DrainResult; halted: boolean }> {
  const result: DrainResult = { submitted: 0, failed: 0, heldForSlots: 0, unconfirmed: 0, skipped: false }
  let halted = false
  const settings = await loadSettings(client)
  const snapshot = await readSlots(client)
  if (!snapshot || snapshot.waiting === 0) return { result, halted: true }
  if (settings.submitPausedUntil && Date.parse(settings.submitPausedUntil) > Date.now()) {
    result.heldForSlots = snapshot.waiting
    return { result, halted: true }
  }

  const penalty = Date.now() < assumedSlotPenaltyUntil ? 1 : 0
  let free = Math.max(0, settings.maxConcurrent - penalty - snapshot.busy)
  if (free === 0) {
    result.heldForSlots = snapshot.waiting
    return { result, halted: true }
  }

  const { data: waitingRows } = await client
    .from('studio_generations')
    .select('*')
    .eq('status', 'waiting')
    .order('created_at', { ascending: true })
    .limit(50)

  let counts = snapshot
  for (const row of waitingRows ?? []) {
    if (free <= 0 || (counts.perPerson.get(row.created_by) ?? 0) >= settings.perPersonMaxActive) {
      result.heldForSlots += 1
      continue
    }
    if (!(await renew())) {
      halted = true
      break
    }
    // Counted again after every renewal (ENG-836): a lease that lapsed during the last row may have
    // been taken, used and released by another drain, and this pass's own tally misses its admissions.
    const fresh = await readSlots(client)
    if (!fresh) {
      result.heldForSlots += 1
      halted = true
      break
    }
    counts = fresh
    free = Math.max(0, settings.maxConcurrent - penalty - counts.busy)
    const mine = counts.perPerson.get(row.created_by) ?? 0
    if (free <= 0 || mine >= settings.perPersonMaxActive) {
      result.heldForSlots += 1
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
      // Higgsfield's estimate cannot price Motion Control (HTTP 500 for every body, 2026-09-26): the
      // row's working figure stands, and no round trip is spent before the paid submit (ENG-834).
      if (!model.supports.motionControl) {
        try {
          const priced = await estimateGeneration(built.submission.endpoint, built.submission.body)
          if (priced.usd !== null) estimate = priced.usd
        } catch (err) {
          if (err instanceof HiggsfieldError && err.kind === 'validation') throw err
        }
      }

      const webhook = callbackUrl(`/api/webhook/higgsfield?job=${row.id}&token=${row.webhook_secret}`)
      let submitted: Awaited<ReturnType<typeof submitGeneration>>
      try {
        submitted = await submitGeneration(built.submission.endpoint, built.submission.body, webhook)
      } catch (err) {
        if (!isAmbiguousSubmitFailure(err)) throw err
        // Higgsfield may have queued and be charging this. It stays `rendering` with no request id:
        // the webhook adopts it, and reconcileRendering escalates it if no answer ever comes. The
        // pass stops: a Higgsfield that is not answering would turn the whole line into these.
        // Not onto a row a fast callback already refused at $0 (ENG-836); a finished one keeps the real price.
        await client
          .from('studio_generations')
          .update({ endpoint: built.submission.endpoint, cost_estimate_usd: estimate, updated_at: new Date().toISOString() })
          .eq('id', row.id)
          .in('status', CHARGED_IN_FLIGHT)
        console.error('[studio] submit outcome unknown; not re-sending', { id: row.id, error: err instanceof Error ? err.message : err })
        await client
          .from('studio_settings')
          .update({ submit_paused_until: new Date(Date.now() + SUBMIT_PAUSE_MS).toISOString() })
          .eq('id', 1)
        result.unconfirmed += 1
        halted = true
        break
      }

      const accepted = {
        endpoint: built.submission.endpoint,
        higgsfield_request_id: submitted.requestId,
        status_url: submitted.statusUrl,
        cancel_url: submitted.cancelUrl,
        cost_estimate_usd: estimate,
      }
      let saved: { error: { message: string } | null } = { error: null }
      for (const delay of REQUEST_ID_WRITE_DELAYS_MS) {
        if (delay) await new Promise((resolve) => setTimeout(resolve, delay))
        // Not onto a row a fast callback already refused or cancelled: that would restore its price (ENG-836).
        saved = await client
          .from('studio_generations')
          .update({ ...accepted, updated_at: new Date().toISOString() })
          .eq('id', row.id)
          .in('status', CHARGED_IN_FLIGHT)
        if (!saved.error) break
      }
      if (saved.error) {
        // The job is running at Higgsfield. Without its id the poll cannot find it; the webhook can.
        console.error('[studio] request id not saved; the webhook will adopt it', { id: row.id, requestId: submitted.requestId, error: saved.error.message })
      }
      free -= 1
      counts.perPerson.set(row.created_by, mine + 1)
      result.submitted += 1
    } catch (err) {
      if (err instanceof HiggsfieldError && err.kind === 'concurrency') {
        assumedSlotPenaltyUntil = Date.now() + CONCURRENCY_BACKOFF_MS
        await transition(client, row.id, 'rendering', { status: 'waiting', submitted_at: null })
        result.heldForSlots += 1
        halted = true
        break
      }
      if (err instanceof HiggsfieldError && (err.kind === 'network' || err.kind === 'unreachable')) {
        // Only reached before the paid submit (uploads, pricing), so sending again is safe.
        await transition(client, row.id, 'rendering', { status: 'waiting', submitted_at: null })
        result.heldForSlots += 1
        halted = true
        break
      }
      if (err instanceof HiggsfieldError && err.kind === 'credits') {
        await transition(client, row.id, 'rendering', {
          status: 'failed',
          error_message: plainFailure(err),
          cost_estimate_usd: 0,
          completed_at: new Date().toISOString(),
          completed_via: 'submit',
        })
        result.failed += 1
        console.error('[studio] Higgsfield is out of credit', { id: row.id })
        halted = true
        break
      }
      // Refused before or by the paid submit: nothing was charged, so the price is cleared. A job that
      // may have been charged is never `failed` here: it stays in flight or becomes `unconfirmed`.
      await transition(client, row.id, 'rendering', {
        status: 'failed',
        error_message: plainFailure(err),
        cost_estimate_usd: 0,
        completed_at: new Date().toISOString(),
        completed_via: 'submit',
      })
      result.failed += 1
      console.error('[studio] submit failed', { id: row.id, error: err instanceof Error ? err.message : err })
    }
  }
  return { result, halted }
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
  // Only Higgsfield's own terminal words end a job. Any status we do not know is still in flight:
  // calling it failed would drop a paid render and its charge.
  const refused = status.status === 'failed' || status.status === 'nsfw' || status.status === 'canceled'
  if (status.status !== 'completed' && !refused) return 'pending'

  if (refused) {
    const claimed = await transition(client, row.id, ADOPTABLE, {
      status: status.status === 'canceled' ? 'canceled' : 'failed',
      error_message: failureMessage(status),
      cost_estimate_usd: 0,
      completed_at: new Date().toISOString(),
      completed_via: via,
    })
    return claimed ? 'failed' : 'skipped'
  }

  // A success without its files is not final (ENG-836), as the webhook already reads it: failing it
  // would end a paid render for good. The poll keeps asking, and a job that never gets its files is
  // escalated after 45 minutes like any other that will not finish.
  if (status.outputUrls.length === 0) return 'pending'

  const claimed = await transition(client, row.id, ADOPTABLE, { status: 'saving' })
  if (!claimed) return 'skipped'

  try {
    const job = row.kind === 'video' ? await readJobSettings(client, row.id) : null
    // Kling's video reference keeps the clip's own sound; with Sound off it is saved silent (ENG-838).
    const silent = !!job && (await savesSilent(client, job))
    // A Seedance extension comes back as its new seconds only; the original is joined on (ENG-844).
    const extension = job ? await extensionSource(client, job) : null
    // A retry after a partial copy starts clean: the files are overwritten, the rows re-inserted.
    const cleared = await client.from('studio_assets').delete().eq('generation_id', row.id)
    if (cleared.error) throw new Error(`Could not clear earlier copies: ${cleared.error.message}`)
    const outputs: { saved: SavedFile; url: string | null }[] = []
    for (const [index, url] of status.outputUrls.entries()) {
      const saved = await saveRemoteOutput(client, {
        url,
        jobId: row.id,
        userId: row.created_by,
        kind: row.kind as StudioKind,
        index,
        silent,
      })
      outputs.push({ saved, url })
    }

    // The join is our own work on a render already paid for and saved: whatever goes wrong, the new
    // part stays the result and the job says why, never a retry that could leave it unsaved.
    let joinNote: string | null = null
    if (extension && outputs.length === 1) {
      try {
        if (!extension.storagePath) throw new ExtendJoinSkipped('the original video is no longer in Studio')
        const joined = await saveJoinedExtension(client, {
          jobId: row.id,
          userId: row.created_by,
          sourceStoragePath: extension.storagePath,
          partStoragePath: outputs[0].saved.storagePath,
          requestedSeconds: extension.requestedSeconds,
        })
        outputs.unshift({ saved: joined, url: null })
      } catch (err) {
        joinNote = joinFailureNote(err)
        console.error('[studio] extension join failed; keeping the new part', { id: row.id, error: err instanceof Error ? err.message : err })
      }
    }

    // The joined video first: the gallery shows a job's first output as its result.
    for (const { saved, url } of outputs) {
      const recorded = await client.from('studio_assets').insert({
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
      if (recorded.error) throw new Error(`Could not record ${saved.storagePath}: ${recorded.error.message}`)
    }
    const ready = await transition(client, row.id, 'saving', {
      status: 'ready',
      // A note on a ready job is only ever the join's; an earlier escalation message is cleared.
      error_message: joinNote,
      completed_at: new Date().toISOString(),
      completed_via: via,
    })
    if (ready) recordStudioCost(client, row.id, row.created_by)
    return 'saved'
  } catch (err) {
    // The file exists on Higgsfield for days; let the poll leg retry the copy rather than fail.
    console.error('[studio] save failed', { id: row.id, error: err instanceof Error ? err.message : err })
    await transition(client, row.id, 'saving', { status: 'rendering' })
    return 'skipped'
  }
}

/**
 * ENG-1141 — a finished job costs what Higgsfield quoted for it: its estimate is Higgsfield's own
 * price for that request (`estimateGeneration`), so it becomes the job's `cost_actual_usd` and one
 * ledger row keyed on the Higgsfield request id. In the background; a failure is only logged.
 */
function recordStudioCost(client: Service, id: string, createdBy: string): void {
  const write = async () => {
    const { data, error } = await client
      .from('studio_generations')
      .select('model_id, cost_estimate_usd, higgsfield_request_id')
      .eq('id', id)
      .maybeSingle()
    if (error || !data) throw new Error(error?.message ?? 'job not found')
    const quote = Number(data.cost_estimate_usd)
    if (!Number.isFinite(quote) || quote <= 0) return
    await client.from('studio_generations').update({ cost_actual_usd: quote }).eq('id', id)
    recordVendorCost({
      provider: 'higgsfield',
      operation: 'studio_generation',
      costUsd: quote,
      basis: 'rate_table',
      externalId: data.higgsfield_request_id ?? id,
      units: { model: data.model_id },
      attribution: { publisherId: createdBy },
    })
  }
  keepAlive(write().catch((err: unknown) => {
    console.warn('[studio] cost record failed', { id, error: err instanceof Error ? err.message : err })
  }))
}

type JobSettings = Pick<GenerationRow, 'model_id' | 'options' | 'inputs'>

/** A finished video job's settings, read once for everything its save decides. */
async function readJobSettings(client: Service, id: string): Promise<JobSettings | null> {
  const { data: job, error } = await client.from('studio_generations').select('model_id, options, inputs').eq('id', id).maybeSingle()
  if (error) throw new Error(`Could not read the job's settings: ${error.message}`)
  return job ?? null
}

/**
 * The original video a Seedance extension continues, and the seconds it asked for (ENG-844); null
 * for any other job. A source whose file row is gone has a null path: the new part is kept alone.
 */
async function extensionSource(client: Service, job: JobSettings): Promise<{ storagePath: string | null; requestedSeconds: number | null } | null> {
  const source = parseInputs(job.inputs).find((i) => i.role === 'extend')
  if (!source) return null
  const { data: asset, error } = await client.from('studio_assets').select('storage_path, kind').eq('id', source.assetId).maybeSingle()
  if (error) throw new Error(`Could not read the video being extended: ${error.message}`)
  const requested = Number(parseOptions(job.options).duration)
  return {
    storagePath: asset && asset.kind === 'video' ? asset.storage_path : null,
    requestedSeconds: Number.isFinite(requested) && requested > 0 ? requested : null,
  }
}

/** Whether a finished video job must be saved without sound: Kling with a clip and Sound off (ENG-838). */
async function savesSilent(client: Service, job: JobSettings): Promise<boolean> {
  const model = findFeaturedModel(job.model_id)
  const options = parseOptions(job.options)
  if (!model?.supports.videoReferenceRules || options.sound !== 'off') return false
  const references = parseInputs(job.inputs).filter((i) => i.role === 'reference')
  if (references.length === 0) return false
  const { data: assets, error: assetError } = await client.from('studio_assets').select('id, kind').in('id', references.map((i) => i.assetId))
  if (assetError) throw new Error(`Could not read the job's clips: ${assetError.message}`)
  const kindOf = new Map((assets ?? []).map((a) => [a.id, a.kind === 'video' || a.kind === 'audio' ? a.kind : 'image'] as const))
  return outputMustBeSilent(model, options, references.map((i) => ({ role: i.role, kind: kindOf.get(i.assetId) })))
}

export interface ReconcileResult {
  polled: number
  saved: number
  failed: number
  stranded: number
  /** Escalated to `unconfirmed`: Higgsfield may have run them, and nobody can tell yet. */
  unconfirmed: number
}

const UNCONFIRMED_SUBMIT_MESSAGE =
  'Higgsfield never confirmed it received this job, so Studio did not send it again (that could pay twice). If Higgsfield did run it, the result will still appear here and it may be charged.'
const NO_FILE_MESSAGE =
  'Higgsfield says this job finished, so it was probably charged, but it has not sent the file after 45 minutes. Studio keeps checking; if the file arrives, it will appear here.'
const UNCANCELLABLE_MESSAGE =
  'Higgsfield was still working on this after 45 minutes and would not cancel it. Studio stopped waiting; if it finishes, the result will still appear here and it may be charged.'

/**
 * A callback for a job Studio could not confirm: the paid submit timed out or 5xx'd, the request
 * id was never saved, or the job was escalated to `unconfirmed`. Higgsfield names our job in the
 * webhook URL, so the callback is the proof it ran. Returns false when the row is not adoptable.
 */
export async function adoptCallback(
  client: Service,
  row: Pick<GenerationRow, 'id' | 'status' | 'higgsfield_request_id'>,
  requestId: string | null,
): Promise<boolean> {
  if (row.status !== 'rendering' && row.status !== 'unconfirmed') return false
  if (row.higgsfield_request_id && requestId && requestId !== row.higgsfield_request_id) return false
  if (row.status === 'rendering' && row.higgsfield_request_id) return true
  const learns = !row.higgsfield_request_id && !!requestId
  const patch: Partial<Database['public']['Tables']['studio_generations']['Update']> = {
    status: 'rendering',
    error_message: null,
    completed_at: null,
    completed_via: null,
    ...(learns ? { higgsfield_request_id: requestId } : {}),
    // Restarts the 45-minute clock, or the next reconcile pass would strand it again at once.
    // submitted_at stays: it is when the job was charged, which the running balance counts from.
    adopted_at: new Date().toISOString(),
  }
  // Both states: reconcile may escalate the row between the webhook's read and this write. A learnt
  // id goes only onto a row still without one: the drain may have saved its own since the read.
  return transition(client, row.id, ADOPTABLE, patch, { withoutRequestId: learns })
}

/**
 * ENG-836 — a Kling Motion Control job-set callback (`{ id, type, created_at, jobs }`) names its request
 * by the body's own `id` (seen 2026-09-26: job 0b236d36's callback `id` was its request id). For a row
 * whose submit answer was lost, that id is saved only once Higgsfield's status endpoint has answered
 * for it, so an id Higgsfield does not know is never polled. Saving it on an unfinished answer is
 * safe because the poll treats "completed without files" as still in flight.
 */
export async function adoptLearntRequestId(client: Service, jobId: string, requestId: string): Promise<boolean> {
  return transition(client, jobId, 'rendering', { higgsfield_request_id: requestId }, { withoutRequestId: true })
}

/** Ask Higgsfield about rows the webhook has not closed. Runs every minute; near-free when idle. */
export async function reconcileRendering(client: Service): Promise<ReconcileResult> {
  const result: ReconcileResult = { polled: 0, saved: 0, failed: 0, stranded: 0, unconfirmed: 0 }
  const cutoff = new Date(Date.now() - POLL_IDLE_MS).toISOString()

  // A copy whose function died mid-way leaves the row in `saving`; hand it back to the poll.
  await client
    .from('studio_generations')
    .update({ status: 'rendering', updated_at: new Date().toISOString() })
    .eq('status', 'saving')
    .lt('updated_at', new Date(Date.now() - SAVING_STALE_MS).toISOString())

  const { data: rows } = await client
    .from('studio_generations')
    .select('id, created_by, kind, status, higgsfield_request_id, submitted_at, adopted_at, updated_at')
    .eq('status', 'rendering')
    .not('higgsfield_request_id', 'is', null)
    .lt('updated_at', cutoff)
    .order('updated_at', { ascending: true })
    .limit(25)

  // Sent without an answer (see drainQueue). Nothing to poll without a request id, so wait for the
  // webhook, then escalate. The estimate stays on the row: the running balance keeps counting it.
  const strandedBefore = new Date(Date.now() - STRANDED_MS).toISOString()
  const { data: unansweredRows } = await client
    .from('studio_generations')
    .select('id, adopted_at')
    .eq('status', 'rendering')
    .is('higgsfield_request_id', null)
    .lt('submitted_at', strandedBefore)
    .limit(25)
  const unanswered = (unansweredRows ?? []).filter((row) => !row.adopted_at || row.adopted_at < strandedBefore)
  for (const row of unanswered) {
    const escalated = await transition(client, row.id, 'rendering', {
      status: 'unconfirmed',
      error_message: UNCONFIRMED_SUBMIT_MESSAGE,
      completed_at: new Date().toISOString(),
      completed_via: 'poll',
    })
    if (escalated) {
      result.unconfirmed += 1
      console.error('[studio] submit never confirmed; escalated', { id: row.id })
    }
  }

  for (const row of rows ?? []) {
    result.polled += 1
    try {
      const status = await getGenerationStatus(row.higgsfield_request_id as string)
      const outcome = await finishJob(client, row, status, 'poll')
      if (outcome === 'saved') result.saved += 1
      else if (outcome === 'failed') result.failed += 1
      else if (outcome === 'pending') {
        const since = Math.max(Date.parse(row.submitted_at ?? row.updated_at), row.adopted_at ? Date.parse(row.adopted_at) : 0)
        const age = Date.now() - since
        if (age > STRANDED_MS && status.status === 'completed') {
          // Finished (so charged) but its files never came: nothing to cancel. Kept on the balance and
          // asked about slowly, so a file that arrives late is still saved (ENG-836).
          await transition(client, row.id, 'rendering', {
            status: 'unconfirmed',
            error_message: NO_FILE_MESSAGE,
            completed_at: new Date().toISOString(),
            completed_via: 'poll',
          })
          result.stranded += 1
        } else if (age > STRANDED_MS) {
          // Only a request Higgsfield agreed to cancel was still queued, and so is not charged.
          const cancelled = await cancelGeneration(row.higgsfield_request_id as string).catch(() => false)
          await transition(
            client,
            row.id,
            'rendering',
            cancelled
              ? {
                  status: 'failed',
                  error_message: 'Higgsfield took too long and the job was canceled before it ran. Nothing was charged.',
                  cost_estimate_usd: 0,
                  completed_at: new Date().toISOString(),
                  completed_via: 'poll',
                }
              : { status: 'unconfirmed', error_message: UNCANCELLABLE_MESSAGE, completed_at: new Date().toISOString(), completed_via: 'poll' },
          )
          result.stranded += 1
        } else {
          await client.from('studio_generations').update({ updated_at: new Date().toISOString() }).eq('id', row.id)
        }
      }
    } catch (err) {
      console.error('[studio] poll failed', { id: row.id, error: err instanceof Error ? err.message : err })
    }
  }

  // Given up on (Higgsfield would not cancel it) but with a known request id: keep asking, slowly,
  // while Higgsfield still holds the output, so a lost final callback does not lose a paid render.
  const { data: lingering } = await client
    .from('studio_generations')
    .select('id, created_by, kind, status, higgsfield_request_id')
    .eq('status', 'unconfirmed')
    .not('higgsfield_request_id', 'is', null)
    .lt('updated_at', new Date(Date.now() - UNCONFIRMED_POLL_EVERY_MS).toISOString())
    .gt('completed_at', new Date(Date.now() - UNCONFIRMED_POLL_WINDOW_MS).toISOString())
    .order('updated_at', { ascending: true })
    .limit(5)
  for (const row of lingering ?? []) {
    result.polled += 1
    try {
      const outcome = await finishJob(client, row, await getGenerationStatus(row.higgsfield_request_id as string), 'poll')
      if (outcome === 'saved') result.saved += 1
      else if (outcome === 'failed') result.failed += 1
      else if (outcome === 'pending') await client.from('studio_generations').update({ updated_at: new Date().toISOString() }).eq('id', row.id)
    } catch (err) {
      // Bumped anyway, so rows that keep failing cannot crowd the others out of the batch.
      await client.from('studio_generations').update({ updated_at: new Date().toISOString() }).eq('id', row.id)
      console.error('[studio] poll of unconfirmed job failed', { id: row.id, error: err instanceof Error ? err.message : err })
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
  if ((data?.length ?? 0) > 0) return true
  // An unconfirmed job with a request id is still asked about (reconcileRendering), slowly.
  const { data: lingering } = await client
    .from('studio_generations')
    .select('id')
    .eq('status', 'unconfirmed')
    .not('higgsfield_request_id', 'is', null)
    .gt('completed_at', new Date(Date.now() - UNCONFIRMED_POLL_WINDOW_MS).toISOString())
    .limit(1)
  return (lingering?.length ?? 0) > 0
}
