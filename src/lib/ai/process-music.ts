import 'server-only'
import { reportOpsAlert } from '@/lib/ops/report-ops-alert'
import { createServiceClient } from '@/lib/supabase/service'
import { createLyriaMusic, LyriaError } from './lyria-provider'
import { inspectMusicMp3 } from './music-media'
import type { MusicGenerationRecord } from './music-model'
import { recordVendorCost } from '@/lib/costs/record-vendor-cost'
import { MUSIC_RATES, withTax } from '@/lib/costs/vendor-rates'

type Client = Awaited<ReturnType<typeof createServiceClient>>
type Input = { generationId: string; workflowRunId: string }
type ProviderDiagnostic = { code: string; reason: string | null; httpStatus: number | null;
  responseBytes: number | null }
type Generation = Pick<MusicGenerationRecord, 'id' | 'status' | 'track_type' | 'length' | 'brief' |
  'lyric_mode' | 'provided_lyrics' | 'model' | 'credits_refunded'> & {
    publisher_id: string
    workflow_run_id: string | null
    interaction_id: string | null
  }
export type ProcessMusicResult =
  | { status: 'completed'; generationId: string }
  | { status: 'failed'; generationId: string; refunded: boolean }
  | { status: 'indeterminate'; generationId: string }
  | { status: 'duplicate'; generationId: string }

const BUCKET = 'audio-scenes'
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

async function readGeneration(client: Client, id: string): Promise<Generation> {
  if (!UUID.test(id)) throw new Error('Invalid Music generation')
  const { data, error } = await client.from('music_generations').select(
    'id,publisher_id,status,workflow_run_id,track_type,length,brief,lyric_mode,provided_lyrics,model,credits_refunded,interaction_id',
  ).eq('id', id).maybeSingle()
  if (error || !data || data.id !== id || !UUID.test(data.publisher_id)) {
    throw new Error('Music generation is unavailable')
  }
  return data as Generation
}

type OwnerCheck = 'allowed' | 'blocked' | 'unknown'

async function checkOwner(client: Client, owner: string): Promise<OwnerCheck> {
  const { data, error } = await client.auth.admin.getUserById(owner)
  if (error) {
    const status = typeof error === 'object' && error !== null && 'status' in error ? Number(error.status) : NaN
    return status === 404 ? 'blocked' : 'unknown'
  }
  const user = data?.user as (typeof data.user & { banned_until?: string }) | null
  if (!user || user.id !== owner) return 'blocked'
  if (user.banned_until && Date.parse(user.banned_until) > Date.now()) return 'blocked'
  return 'allowed'
}

async function transition(client: Client, name: string, input: Input, extra = {}): Promise<boolean> {
  const { data, error } = await client.rpc(name, {
    p_generation_id: input.generationId,
    p_workflow_run_id: input.workflowRunId,
    ...extra,
  })
  if (error) throw new Error('Music state could not be saved')
  return data === true || (Array.isArray(data) && data[0] === true)
}

export async function settleFailedMusicGeneration(generationId: string): Promise<ProcessMusicResult> {
  const client = await createServiceClient()
  const row = await readGeneration(client, generationId)
  if (row.status !== 'failed') return { status: 'duplicate', generationId }
  if (row.credits_refunded) return { status: 'failed', generationId, refunded: true }
  const { data, error } = await client.rpc('refund_music_credits', {
    p_generation_id: generationId, p_publisher_id: row.publisher_id,
  })
  if (error) throw new Error('Music refund settlement requires retry')
  if (data === true) return { status: 'failed', generationId, refunded: true }
  const current = await readGeneration(client, generationId)
  if (current.status === 'failed' && current.credits_refunded) {
    return { status: 'failed', generationId, refunded: true }
  }
  throw new Error('Music refund settlement requires retry')
}

export async function markMusicIndeterminate(input: Input, interactionId: string | null = null,
  diagnostic?: ProviderDiagnostic): Promise<ProcessMusicResult> {
  const client = await createServiceClient()
  try {
    if (await transition(client, 'mark_music_indeterminate', input, { p_interaction_id: interactionId })) {
      await reportOpsAlert(client, { kind: 'music_indeterminate', dedupeKey: input.generationId,
        message: 'Music generation needs provider outcome review',
        context: { generationId: input.generationId, interactionId, ...(diagnostic && { diagnostic }) } })
      return { status: 'indeterminate', generationId: input.generationId }
    }
  } catch { /* A lost response may mean completed, failed, or indeterminate. Re-read. */ }
  const current = await readGeneration(client, input.generationId)
  if (current.status === 'completed') return { status: 'completed', generationId: input.generationId }
  if (current.status === 'failed') return settleFailedMusicGeneration(input.generationId)
  if (current.status === 'indeterminate') return { status: 'indeterminate', generationId: input.generationId }
  throw new Error('Music outcome requires reconciliation')
}

async function failAndRefund(client: Client, input: Input, code: string): Promise<ProcessMusicResult> {
  try {
    if (!await transition(client, 'fail_music_generation', input, { p_error_code: code })) {
      return markMusicIndeterminate(input)
    }
  } catch {
    return markMusicIndeterminate(input)
  }
  return settleFailedMusicGeneration(input.generationId)
}

export async function processMusicGeneration(input: Input): Promise<ProcessMusicResult> {
  const client = await createServiceClient()
  const row = await readGeneration(client, input.generationId)
  if (row.status === 'failed') return settleFailedMusicGeneration(input.generationId)
  if (!await transition(client, 'claim_music_generation', input)) {
    return { status: 'duplicate', generationId: input.generationId }
  }

  if (await checkOwner(client, row.publisher_id) !== 'allowed') {
    return failAndRefund(client, input, 'invalid_request')
  }

  let result: Awaited<ReturnType<typeof createLyriaMusic>>
  const providerStartedAt = Date.now()
  try {
    result = await createLyriaMusic({ model: row.model, trackType: row.track_type,
      brief: row.brief, lyricMode: row.lyric_mode, providedLyrics: row.provided_lyrics })
  } catch (error) {
    const diagnostic: ProviderDiagnostic = {
      code: error instanceof LyriaError ? error.code : 'unexpected_error',
      reason: error instanceof LyriaError ? error.reason ?? null : null,
      httpStatus: error instanceof LyriaError ? error.httpStatus ?? null : null,
      responseBytes: error instanceof LyriaError ? error.responseBytes ?? null : null,
    }
    console.error('[music] provider result', {
      generationId: input.generationId,
      ...diagnostic,
      outcome: error instanceof LyriaError ? error.outcome : 'indeterminate',
      interactionId: error instanceof LyriaError ? error.interactionId ?? null : null,
      elapsedMs: Date.now() - providerStartedAt,
    })
    if (error instanceof LyriaError && error.outcome === 'definite') {
      return failAndRefund(client, input, error.code)
    }
    return markMusicIndeterminate(input, error instanceof LyriaError ? error.interactionId ?? null : null,
      diagnostic)
  }

  // ENG-1141 — Google bills the piece once Lyria returns it; keyed on the generation.
  recordVendorCost({
    provider: 'google',
    operation: 'music',
    costUsd: withTax('google', MUSIC_RATES[row.model]),
    basis: 'rate_table',
    externalId: `music:${row.id}`,
    units: { model: row.model, pieces: 1 },
    attribution: { publisherId: row.publisher_id },
  })

  if (result.interactionId) {
    try {
      if (!await transition(client, 'record_music_interaction', input, { p_interaction_id: result.interactionId })) {
        return markMusicIndeterminate(input, result.interactionId)
      }
    } catch {
      return markMusicIndeterminate(input, result.interactionId)
    }
  }

  let duration: number
  try {
    duration = await inspectMusicMp3(result.audio)
  } catch {
    return failAndRefund(client, input, 'generation_failed')
  }
  // Reauthorize before storing the output. A removed or banned owner is a definite
  // non-delivery. An auth outage is not: the MP3 is already in hand, so store it.
  const ownerAfterAudio = await checkOwner(client, row.publisher_id)
  if (ownerAfterAudio === 'blocked') {
    return failAndRefund(client, input, 'invalid_request')
  }
  const path = `${row.publisher_id}/music/${row.id}/output.mp3`
  try {
    const { error } = await client.storage.from(BUCKET).upload(path, result.audio,
      { contentType: 'audio/mpeg', upsert: false })
    if (error) {
      // An explicit client rejection is a definite non-delivery. Server and transport
      // failures may have stored the object and must be observed before refunding.
      const status = Number('statusCode' in error ? error.statusCode : NaN)
      if (status >= 400 && status < 500 && ![408, 409, 429].includes(status)) {
        return failAndRefund(client, input, 'storage_failed')
      }
      return markMusicIndeterminate(input, result.interactionId)
    }
  } catch {
    return markMusicIndeterminate(input, result.interactionId)
  }

  try {
    if (!await transition(client, 'complete_music_generation', input, {
      p_output_path: path,
      p_output_byte_size: result.audio.byteLength,
      p_output_duration_sec: duration,
      p_generated_lyrics: result.generatedLyrics,
    })) return markMusicIndeterminate(input, result.interactionId)
    return { status: 'completed', generationId: input.generationId }
  } catch {
    return markMusicIndeterminate(input, result.interactionId)
  }
}
