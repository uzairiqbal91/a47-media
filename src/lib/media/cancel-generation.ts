import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { drainPendingJobs } from '@/lib/ai/drain-pending-jobs'
import { isSubmitIndeterminate, SUBMIT_INDETERMINATE_CANCEL_MESSAGE } from '@/lib/ai/submit-indeterminate'
import type { refundImageCredits } from '@/lib/credits/refund-image-credits'
import { refundVideoCredits } from '@/lib/credits/refund-video-credits'
import type { refundVoiceCredits } from '@/lib/credits/refund-voice-credits'
import { settleFailed } from '@/lib/media-job/settle-media-job'
import { defaultUpstreamPorts, videoUpstream, type UpstreamPorts } from '@/lib/media/cancel-upstream'
import { decideCancelRefund, type CancelPhase } from '@/lib/media/cancel-rule'
import { clipSecondsFromOptions, isGenerationStuck, type StuckKind } from '@/lib/media/generation-stuck'
import { reportRefundFailure } from '@/lib/ops/report-refund-failure'
import { ACCESS_CHECK_UNAVAILABLE_MESSAGE, checkGuestGeneration } from '@/lib/workspace/guest-own-account'

const TOO_LATE = 'This one already started. It is too late to cancel. It will finish on its own.'
const REFUNDED_WAITING = 'Cancelled. It had not started, so the usage was returned.'
const STOPPED = 'Cancelled. This was taking too long, so it was stopped. The usage was not returned.'
const REFUND_FAILED = 'Cancelled. The usage could not be returned just now. Staff have been told.'
const ALREADY_RETURNED = 'Cancelled. The usage was already returned.'
const NONE = 'Nothing is still running.'
const MISSING = 'That job was not found.'
const FINISHED = 'That one is already finished.'
const ALREADY_CANCELLED = 'That one is already cancelled.'
const CHECK_FAILED = `${ACCESS_CHECK_UNAVAILABLE_MESSAGE} Nothing was cancelled.`
const SAVING = 'That video is already being saved. It is too late to cancel.'

const VIDEO_OPEN = ['pending', 'processing', 'downloading'] as const
const ACTIVE = ['pending', 'processing'] as const
const SOUND_OPEN = ['queued', 'generating', 'indeterminate'] as const

const REFUND_FROM: Record<StuckKind, readonly string[]> = {
  video: ACTIVE,
  image: ACTIVE,
  voice: ['pending'],
  sound: ['queued'],
}
const STOP_FROM: Record<StuckKind, readonly string[]> = {
  video: VIDEO_OPEN,
  image: ACTIVE,
  voice: ACTIVE,
  sound: SOUND_OPEN,
}

type JobKind = StuckKind

export type CancelResult = {
  kind: 'refunded' | 'stopped' | 'too_late' | 'choose' | 'none' | 'missing' | 'finished' | 'saving' | 'unavailable'
  text: string
  refunded: boolean
}

export type CancelDeps = UpstreamPorts & {
  now: () => number
  refundVideo: typeof refundVideoCredits
  refundImage: typeof refundImageCredits
  refundVoice: typeof refundVoiceCredits
  refundSound: (client: SupabaseClient, id: string, publisherId: string) => Promise<boolean>
  reportHeldRefund: typeof reportRefundFailure
  drain: (client: SupabaseClient) => Promise<unknown>
}

const defaultDeps: CancelDeps = {
  ...defaultUpstreamPorts,
  now: () => Date.now(),
  refundVideo: refundVideoCredits,
  refundImage: settleFailed('image'),
  refundVoice: settleFailed('voice'),
  refundSound: async (client, id, publisherId) => {
    const { data, error } = await client.rpc('refund_audio_scene_credits', {
      p_generation_id: id,
      p_publisher_id: publisherId,
    })
    return !error && data === true
  },
  reportHeldRefund: reportRefundFailure,
  drain: drainPendingJobs,
}

type Row = Record<string, unknown> & { id: string; status: string }

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function label(kind: JobKind, title: string): string {
  const name = title.replace(/\s+/g, ' ').slice(0, 80)
  const word = kind === 'video' ? 'a video' : kind === 'image' ? 'a picture' : kind === 'voice' ? 'a reading' : 'a sound scene'
  return name ? `${word}, ${name}` : word
}

function outcome(kind: CancelResult['kind'], message: string, refunded = false): CancelResult {
  return { kind, text: message, refunded }
}

function neverStarted(kind: JobKind, row: Row): boolean {
  switch (kind) {
    case 'video':
      return row.status === 'pending'
        && !text(row.external_task_id)
        && !isSubmitIndeterminate(row.options)
        && row.provider !== 'google'
    case 'image':
      return false
    case 'voice':
      return row.status === 'pending'
    case 'sound':
      return row.status === 'queued'
    default: {
      const neverKind: never = kind
      return neverKind
    }
  }
}

function stuckOf(kind: JobKind, row: Row, now: number): boolean {
  return isGenerationStuck({
    kind,
    status: row.status,
    createdAt: text(row.created_at) || null,
    clipSeconds: kind === 'sound'
      ? (typeof row.requested_duration_sec === 'number' ? row.requested_duration_sec : 0)
      : clipSecondsFromOptions(row.options),
    charCount: typeof row.char_count === 'number' ? row.char_count : 0,
    now,
  })
}

async function listed(
  client: SupabaseClient,
  table: string,
  publisherId: string,
  statuses: readonly string[],
): Promise<Row[]> {
  const { data, error } = await client
    .from(table)
    .select('*')
    .eq('publisher_id', publisherId)
    .in('status', [...statuses])
    .order('created_at', { ascending: false })
    .limit(8)
  if (error || !data) return []
  return data as Row[]
}

async function one(
  client: SupabaseClient,
  table: string,
  publisherId: string,
  id: string,
): Promise<Row | null> {
  const { data, error } = await client
    .from(table)
    .select('*')
    .eq('id', id)
    .eq('publisher_id', publisherId)
    .maybeSingle()
  if (error || !data) return null
  return data as Row
}

async function claim(
  client: SupabaseClient,
  table: string,
  publisherId: string,
  id: string,
  statuses: readonly string[],
  options?: { storageEmpty?: boolean; taskId?: string | null },
): Promise<boolean> {
  let query = client
    .from(table)
    .update({ status: 'cancelled' })
    .eq('id', id)
    .eq('publisher_id', publisherId)
    .in('status', [...statuses])
  if (options?.storageEmpty) query = query.is('storage_path', null)
  if (options && 'taskId' in options) query = query.is('external_task_id', options.taskId)
  const { data, error } = await query.select('id').maybeSingle()
  return !error && Boolean(data)
}

function drainAfter(deps: CancelDeps, client: SupabaseClient) {
  deps.drain(client).catch((error) => {
    console.error('[cancel-generation] drain after cancel failed:', error instanceof Error ? error.message : error)
  })
}

async function usageStillHeld(
  client: SupabaseClient,
  table: string,
  id: string,
): Promise<{ held: boolean; amount: number }> {
  const { data } = await client
    .from(table)
    .select('credits_refunded, credit_cost, credits_charged')
    .eq('id', id)
    .maybeSingle()
  if (!data || data.credits_refunded === true) return { held: false, amount: 0 }
  const amount = Number(data.credit_cost ?? data.credits_charged ?? 0)
  return { held: amount > 0, amount }
}

async function settle(
  client: SupabaseClient,
  deps: CancelDeps,
  input: {
    kind: JobKind
    table: string
    publisherId: string
    row: Row
    ruling: 'refund' | 'stop'
    localNeverStarted: boolean
    refund: () => Promise<boolean>
  },
): Promise<CancelResult> {
  const won = await claim(client, input.table, input.publisherId, input.row.id, input.ruling === 'refund' ? REFUND_FROM[input.kind] : STOP_FROM[input.kind], {
    ...(input.kind === 'video' ? { storageEmpty: true } : {}),
    ...(input.kind === 'video' && input.ruling === 'refund' && input.localNeverStarted ? { taskId: null } : {}),
  })
  if (!won) return outcome('too_late', TOO_LATE)
  if (input.kind === 'video') drainAfter(deps, client)
  if (input.ruling === 'stop') return outcome('stopped', STOPPED)
  const applied = await input.refund()
  if (applied) return outcome('refunded', REFUNDED_WAITING, true)
  const held = await usageStillHeld(client, input.table, input.row.id)
  if (!held.held) return outcome('refunded', ALREADY_RETURNED)
  // The row is already cancelled, so the failure reaper will not retry it.
  await deps.reportHeldRefund(client, {
    dedupeKey: input.row.id,
    message: `Cancel refund of ${held.amount} cents did not land`,
    context: { table: input.table, publisherId: input.publisherId, amount: held.amount, reason: 'cancel' },
  })
  return outcome('refunded', REFUND_FAILED)
}

function refundFor(deps: CancelDeps, client: SupabaseClient, publisherId: string, kind: JobKind, row: Row): () => Promise<boolean> {
  switch (kind) {
    case 'video':
      return () => deps.refundVideo(client, row.id, publisherId, Number(row.credit_cost) || 0, 'cancelled before start')
    case 'image':
      return async () => false
    case 'voice':
      return () => deps.refundVoice(client, row.id, publisherId, Number(row.credits_charged) || 0, 'cancelled before start')
    case 'sound':
      return () => deps.refundSound(client, row.id, publisherId)
    default: {
      const neverKind: never = kind
      return neverKind
    }
  }
}

/** ENG-2365: a guest's own picture or video filed under a brand they only review is that brand's. Null to go on. */
async function refusedForGuest(client: SupabaseClient, publisherId: string, kind: JobKind, row: Row): Promise<CancelResult | null> {
  if (kind !== 'video' && kind !== 'image') return null
  const guest = await checkGuestGeneration(client, publisherId, kind === 'video' ? 'ai_video_generations' : 'ai_image_generations', row.id)
  if (guest === 'clear') return null
  return guest === 'unknown' ? outcome('unavailable', CHECK_FAILED) : outcome('missing', MISSING)
}

async function cancelJob(client: SupabaseClient, deps: CancelDeps, publisherId: string, kind: JobKind, row: Row, table: string): Promise<CancelResult> {
  const refused = await refusedForGuest(client, publisherId, kind, row)
  if (refused) return refused
  if (row.status === 'cancelled') return outcome('finished', ALREADY_CANCELLED)
  if (row.status === 'completed' || row.status === 'failed' || row.status === 'ready') return outcome('finished', FINISHED)
  if (kind === 'video' && row.status === 'downloading' && text(row.storage_path)) return outcome('saving', SAVING)
  const stuck = stuckOf(kind, row, deps.now())
  if (kind === 'video' && isSubmitIndeterminate(row.options) && !stuck) {
    return outcome('too_late', SUBMIT_INDETERMINATE_CANCEL_MESSAGE)
  }
  const local = neverStarted(kind, row)
  let phase: CancelPhase = local ? 'not_started' : 'unknown'
  const taskId = text(row.external_task_id)
  const videoRow = {
    provider: row.provider,
    external_task_id: row.external_task_id,
    options: row.options,
    account_index: row.account_index,
  }
  const upstream = kind === 'video' ? videoUpstream(deps) : null
  if (upstream && taskId) phase = await upstream.stopIfQueued(videoRow)
  const ruling = decideCancelRefund({ neverStarted: local, stuck, phase })
  if (ruling === 'finished') return outcome('finished', FINISHED)
  if (ruling === 'leave') return outcome('too_late', TOO_LATE)
  if (ruling === 'stop' && upstream && taskId) await upstream.stopBestEffort(videoRow)
  return settle(client, deps, {
    kind,
    table,
    publisherId,
    row,
    ruling,
    localNeverStarted: local,
    refund: refundFor(deps, client, publisherId, kind, row),
  })
}

type OpenJob = { kind: JobKind; row: Row; title: string; at: string; table: string }

function asJob(kind: JobKind, row: Row, title: string, table: string): OpenJob {
  return { kind, row, title, at: text(row.created_at), table }
}

async function openJobs(client: SupabaseClient, publisherId: string): Promise<OpenJob[]> {
  const [videos, images, voices, sounds] = await Promise.all([
    listed(client, 'ai_video_generations', publisherId, VIDEO_OPEN),
    listed(client, 'ai_image_generations', publisherId, ACTIVE),
    listed(client, 'ai_voice_generations', publisherId, ACTIVE),
    listed(client, 'audio_scene_generations', publisherId, SOUND_OPEN),
  ])
  const jobs = [
    ...videos.filter((row) => !(row.status === 'downloading' && text(row.storage_path))).map((row) => asJob('video', row, text(row.prompt), 'ai_video_generations')),
    ...images.map((row) => asJob('image', row, text(row.prompt), 'ai_image_generations')),
    ...voices.map((row) => asJob('voice', row, text(row.input_text), 'ai_voice_generations')),
    ...sounds.map((row) => asJob('sound', row, text(row.prompt), 'audio_scene_generations')),
  ]
  jobs.sort((a, b) => b.at.localeCompare(a.at))
  return jobs
}

async function jobById(client: SupabaseClient, publisherId: string, id: string): Promise<OpenJob | null> {
  const video = await one(client, 'ai_video_generations', publisherId, id)
  if (video) return asJob('video', video, text(video.prompt), 'ai_video_generations')
  const image = await one(client, 'ai_image_generations', publisherId, id)
  if (image) return asJob('image', image, text(image.prompt), 'ai_image_generations')
  const voice = await one(client, 'ai_voice_generations', publisherId, id)
  if (voice) return asJob('voice', voice, text(voice.input_text), 'ai_voice_generations')
  const sound = await one(client, 'audio_scene_generations', publisherId, id)
  if (sound) return asJob('sound', sound, text(sound.prompt), 'audio_scene_generations')
  return null
}

export async function cancelOwnedGeneration(
  client: SupabaseClient,
  publisherId: string,
  input: { id?: string | null },
  overrides?: Partial<CancelDeps>,
): Promise<CancelResult> {
  const deps = { ...defaultDeps, ...overrides }
  const id = text(input.id)
  if (id) {
    const job = await jobById(client, publisherId, id)
    if (!job) return outcome('missing', MISSING)
    return cancelJob(client, deps, publisherId, job.kind, job.row, job.table)
  }
  const jobs = await openJobs(client, publisherId)
  if (jobs.length === 0) return outcome('none', NONE)
  if (jobs.length > 1) {
    const lines = jobs.slice(0, 6).map((job) => label(job.kind, job.title))
    return outcome('choose', `More than one thing is still running, so nothing was cancelled. Say which one: ${lines.join('; ')}.`)
  }
  return cancelJob(client, deps, publisherId, jobs[0].kind, jobs[0].row, jobs[0].table)
}
