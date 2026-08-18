export const maxDuration = 120

import { NextResponse } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { deleteDashScopeVoice, registerVoiceClone } from '@/lib/ai/dashscope-tts'
import {
  deriveCloneProviderName,
  mapStudioClonedVoice,
  VOICE_CLONE_COST,
  VOICE_CLONE_MAX_BYTES,
  type StudioClonedVoiceServerRow,
} from '@/lib/ai/voice-clones'
import { refundCloneCredits } from '@/lib/credits/refund-clone-credits'
import { reportRefundFailure } from '@/lib/ops/report-refund-failure'
import { reportOpsAlert } from '@/lib/ops/report-ops-alert'

const CLONE_BUCKET = 'voice-clone-samples'
const SIGNED_URL_TTL_SECONDS = 3600
const PROVIDER_BUDGET_MS = 100_000
const INSUFFICIENT_CREDITS_ERROR = 'Insufficient credits'
const MAX_NAME_LENGTH = 100
const MAX_TRANSCRIPT_LENGTH = 5_000
const PROVIDER_ATTEMPT_MARKER = 'provider_registration_started'

const MIME_EXTENSIONS: Record<string, string> = {
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'audio/mpeg': 'mp3',
  'audio/mp4': 'm4a',
  'audio/x-m4a': 'm4a',
  'audio/webm': 'webm',
  'audio/aac': 'aac',
}

const CLONE_SELECT = [
  'id', 'publisher_id', 'name', 'preferred_name', 'dashscope_voice_id', 'dashscope_model',
  'ref_audio_path', 'ref_text', 'sample_duration_seconds', 'credits_charged',
  'credits_refunded', 'status', 'error_code', 'error_message', 'created_at', 'updated_at',
].join(', ')

type CloneRow = StudioClonedVoiceServerRow & {
  publisher_id: string
  preferred_name: string
  dashscope_voice_id: string | null
  dashscope_model: string
  ref_audio_path: string | null
  ref_text: string | null
  error_message: string | null
  updated_at: string
}

function baseMime(type: string): string {
  return type.split(';', 1)[0].trim().toLowerCase()
}

function isMissingError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error)
  return /(?:\b404\b|not[ -]?found|does not exist|no such)/i.test(message)
}

function providerErrorCode(error: unknown): 'validation' | 'timeout' | 'provider' {
  const message = error instanceof Error ? error.message : String(error)
  if (message.includes('[dashscope-timeout]')) return 'timeout'
  if (message.includes('[dashscope-validation]')) return 'validation'
  return 'provider'
}

async function signSample(service: SupabaseClient, path: string | null, publisherId: string): Promise<string | null> {
  if (!path || !path.startsWith(`${publisherId}/`)) return null
  const { data, error } = await service.storage.from(CLONE_BUCKET).createSignedUrl(path, SIGNED_URL_TTL_SECONDS)
  if (error) {
    console.error('[voices] sample signing failed:', error)
    return null
  }
  return data?.signedUrl ?? null
}

async function safeVoice(service: SupabaseClient, row: CloneRow) {
  return mapStudioClonedVoice(row, await signSample(service, row.ref_audio_path, row.publisher_id))
}

async function loadOwnedClone(service: SupabaseClient, cloneId: string, publisherId: string): Promise<CloneRow | null> {
  const { data, error } = await service.from('cloned_voices').select(CLONE_SELECT)
    .eq('id', cloneId).eq('publisher_id', publisherId).maybeSingle()
  if (error) throw error
  return data as unknown as CloneRow | null
}

async function markFailed(
  service: SupabaseClient,
  cloneId: string,
  publisherId: string,
  errorCode: 'validation' | 'timeout' | 'provider' | 'credit_indeterminate' | null,
  message: string,
): Promise<CloneRow | null> {
  const { data, error } = await service.from('cloned_voices')
    .update({ status: 'failed', error_code: errorCode, error_message: message, updated_at: new Date().toISOString() })
    .eq('id', cloneId).eq('publisher_id', publisherId).select(CLONE_SELECT).maybeSingle()
  if (error) console.error(`[voices] failed to mark clone ${cloneId} failed:`, error)
  return data as unknown as CloneRow | null
}

async function cleanupExternal(
  service: SupabaseClient,
  cloneId: string,
  providerVoiceId: string | null,
  samplePath: string | null,
): Promise<boolean> {
  let clean = true
  if (providerVoiceId) {
    try {
      await deleteDashScopeVoice(providerVoiceId)
    } catch (error) {
      if (!isMissingError(error)) {
        clean = false
        console.error(`[voices] provider cleanup failed for clone ${cloneId}:`, error)
      }
    }
  }
  if (samplePath) {
    const { error } = await service.storage.from(CLONE_BUCKET).remove([samplePath])
    if (error && !isMissingError(error)) {
      clean = false
      console.error(`[voices] sample cleanup failed for clone ${cloneId}:`, error)
    }
  }
  if (!clean) {
    await reportOpsAlert(service, {
      kind: 'voice_clone_cleanup_failure',
      dedupeKey: cloneId,
      message: `Voice clone ${cloneId} has external cleanup remaining`,
      context: { providerVoiceId: providerVoiceId ?? null, samplePath: samplePath ?? null },
    })
  }
  return clean
}

async function failedResponse(
  service: SupabaseClient,
  row: CloneRow,
  status: number,
  error: string,
  extra: Record<string, unknown> = {},
) {
  return NextResponse.json({ error, voice: await safeVoice(service, row), ...extra }, { status })
}

export async function GET() {
  const auth = await createClient()
  const { data: { user }, error: authError } = await auth.auth.getUser()
  if (authError || !user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const service = await createServiceClient()
  const { data, error } = await service.from('cloned_voices').select(CLONE_SELECT)
    .eq('publisher_id', user.id).order('created_at', { ascending: false })
  if (error) {
    console.error('[voices] list failed:', error)
    return NextResponse.json({ error: 'Failed to fetch voices' }, { status: 500 })
  }
  const voices = await Promise.all(((data ?? []) as unknown as CloneRow[]).map((row) => safeVoice(service, row)))
  return NextResponse.json({ voices })
}

export async function POST(request: Request) {
  const deadlineMs = Date.now() + PROVIDER_BUDGET_MS
  const auth = await createClient()
  const { data: { user }, error: authError } = await auth.auth.getUser()
  if (authError || !user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  let formData: FormData
  try {
    formData = await request.formData()
  } catch {
    return NextResponse.json({ error: 'Invalid multipart request' }, { status: 400 })
  }
  const audio = formData.get('audio')
  const cloneIdValue = formData.get('clone_id')
  const nameValue = formData.get('name')
  const transcriptValue = formData.get('ref_text')
  const cloneId = typeof cloneIdValue === 'string' ? cloneIdValue.trim() : ''
  const name = typeof nameValue === 'string' ? nameValue.trim() : ''
  const transcript = typeof transcriptValue === 'string' ? transcriptValue.trim() : ''
  if (!(audio instanceof File)) return NextResponse.json({ error: 'Audio file is required' }, { status: 400 })
  if (!name || name.length > MAX_NAME_LENGTH) {
    return NextResponse.json({ error: 'Voice name must be 1-100 characters' }, { status: 400 })
  }
  if (transcript.length > MAX_TRANSCRIPT_LENGTH) {
    return NextResponse.json({ error: 'Transcript must be 5,000 characters or fewer' }, { status: 400 })
  }
  let preferredName: string
  try {
    preferredName = deriveCloneProviderName(cloneId)
  } catch {
    return NextResponse.json({ error: 'Clone id must be a valid UUID' }, { status: 400 })
  }
  if (audio.size > VOICE_CLONE_MAX_BYTES) {
    return NextResponse.json({ error: 'Audio file must be under 10MB' }, { status: 400 })
  }
  const mimeType = baseMime(audio.type)
  const extension = MIME_EXTENSIONS[mimeType]
  if (!extension) {
    return NextResponse.json({ error: 'Unsupported audio format. Allowed: WAV, MP3, M4A, WEBM, AAC' }, { status: 400 })
  }
  const durationInput = Number(formData.get('sample_duration_seconds'))
  const displayDuration = Number.isFinite(durationInput) && durationInput > 0 ? durationInput : null
  const audioBuffer = Buffer.from(await audio.arrayBuffer())
  const service = await createServiceClient()

  let row: CloneRow | null
  try {
    row = await loadOwnedClone(service, cloneId, user.id)
  } catch (error) {
    console.error('[voices] owned retry lookup failed:', error)
    return NextResponse.json({ error: 'Could not create voice' }, { status: 500 })
  }
  if (row && row.status !== 'registering') {
    return NextResponse.json({ voice: await safeVoice(service, row) })
  }
  if (!row) {
    const { data, error } = await service.from('cloned_voices').insert({
      id: cloneId, publisher_id: user.id, name, preferred_name: preferredName,
      ref_text: transcript || null, sample_duration_seconds: displayDuration,
      credits_charged: VOICE_CLONE_COST, status: 'registering',
    }).select(CLONE_SELECT).single()
    if (error || !data) {
      if ((error as { code?: string } | null)?.code === '23505') {
        return NextResponse.json({ error: 'Clone id is already in use' }, { status: 409 })
      }
      console.error('[voices] insert failed:', error)
      return NextResponse.json({ error: 'Could not create voice' }, { status: 500 })
    }
    row = data as unknown as CloneRow
  }

  const samplePath = row.ref_audio_path ?? `${user.id}/clones/${cloneId}/original.${extension}`
  if (!row.ref_audio_path) {
    const { error: uploadError } = await service.storage.from(CLONE_BUCKET).upload(samplePath, audioBuffer, {
      contentType: mimeType, upsert: false,
    })
    if (uploadError) {
      console.error(`[voices] upload failed for clone ${cloneId}:`, uploadError)
      const failed = await markFailed(service, cloneId, user.id, 'provider', 'Voice sample upload failed.')
      return failed ? failedResponse(service, failed, 502, 'Voice sample upload failed. Please try again.')
        : NextResponse.json({ error: 'Voice sample upload failed. Please try again.' }, { status: 502 })
    }
    const { data, error } = await service.from('cloned_voices')
      .update({ ref_audio_path: samplePath, updated_at: new Date().toISOString() })
      .eq('id', cloneId).eq('publisher_id', user.id).eq('status', 'registering')
      .select(CLONE_SELECT).maybeSingle()
    if (error || !data) {
      console.error(`[voices] failed to persist sample path for clone ${cloneId}:`, error)
      await cleanupExternal(service, cloneId, null, samplePath)
      const failed = await markFailed(service, cloneId, user.id, 'provider', 'Voice sample could not be prepared.')
      return failed ? failedResponse(service, failed, 502, 'Voice sample could not be prepared.')
        : NextResponse.json({ error: 'Voice sample could not be prepared.' }, { status: 502 })
    }
    row = data as unknown as CloneRow
  }

  let providerVoiceId = row.dashscope_voice_id
  if (!providerVoiceId) {
    if (row.error_message === PROVIDER_ATTEMPT_MARKER) {
      return NextResponse.json({ error: 'Voice registration outcome is still being reconciled.', voice: await safeVoice(service, row) }, { status: 409 })
    }
    const { data: claimed, error: claimError } = await service.from('cloned_voices')
      .update({ error_message: PROVIDER_ATTEMPT_MARKER, updated_at: new Date().toISOString() })
      .eq('id', cloneId).eq('publisher_id', user.id).eq('status', 'registering')
      .select(CLONE_SELECT).maybeSingle()
    if (claimError || !claimed) {
      console.error(`[voices] failed to persist provider claim for clone ${cloneId}:`, claimError)
      const failed = await markFailed(service, cloneId, user.id, 'provider', 'Voice registration could not start.')
      return failed ? failedResponse(service, failed, 502, 'Voice registration could not start.')
        : NextResponse.json({ error: 'Voice registration could not start.' }, { status: 502 })
    }
    row = claimed as unknown as CloneRow
    let registration
    try {
      registration = await registerVoiceClone({ audioBuffer, mimeType, preferredName, refText: transcript || undefined, deadlineMs })
    } catch (error) {
      console.error(`[voices] provider registration failed for clone ${cloneId}:`, error)
      await cleanupExternal(service, cloneId, null, samplePath)
      const code = providerErrorCode(error)
      const failed = await markFailed(service, cloneId, user.id, code, 'Voice registration was not accepted.')
      if (code !== 'validation') {
        await reportOpsAlert(service, {
          kind: 'voice_clone_provider_reconciliation',
          dedupeKey: cloneId,
          message: `Voice clone ${cloneId} has an unknown provider enrollment outcome`,
          context: { publisherId: user.id, preferredName },
        })
      }
      const status = code === 'validation' ? 422 : 502
      const copy = code === 'validation'
        ? 'The voice sample was not accepted. Check the format and recording guidance.'
        : 'Voice registration failed. Please try again.'
      return failed ? failedResponse(service, failed, status, copy) : NextResponse.json({ error: copy }, { status })
    }
    providerVoiceId = registration.voiceId
    const { data: persisted, error: persistError } = await service.from('cloned_voices').update({
      dashscope_voice_id: registration.voiceId, dashscope_model: registration.targetModel,
      error_message: null, updated_at: new Date().toISOString(),
    }).eq('id', cloneId).eq('publisher_id', user.id).eq('status', 'registering')
      .select(CLONE_SELECT).maybeSingle()
    if (persistError || !persisted) {
      console.error(`[voices] provider coordinates failed to persist for clone ${cloneId}:`, persistError)
      await cleanupExternal(service, cloneId, registration.voiceId, samplePath)
      const failed = await markFailed(service, cloneId, user.id, 'provider', 'Voice registration could not be saved.')
      return failed ? failedResponse(service, failed, 502, 'Voice registration could not be saved.')
        : NextResponse.json({ error: 'Voice registration could not be saved.' }, { status: 502 })
    }
    row = persisted as unknown as CloneRow
  }

  const { data: balance, error: deductError } = await service.rpc('deduct_credits', {
    p_publisher_id: user.id, p_amount: VOICE_CLONE_COST,
    p_description: `Voice clone — ${VOICE_CLONE_COST} credits — clone ${cloneId}`,
    p_related_id: null, p_dedupe_id: cloneId,
  })
  let debitConfirmed = balance === -1 || !deductError
  if (deductError && !deductError.message?.includes(INSUFFICIENT_CREDITS_ERROR)) {
    const { data: proof, error: proofError } = await service.from('credit_transactions').select('amount')
      .eq('publisher_id', user.id).eq('dedupe_id', cloneId).eq('type', 'deduction')
      .eq('amount', -VOICE_CLONE_COST).maybeSingle()
    debitConfirmed = !proofError && !!proof
  }
  if (!debitConfirmed) {
    await cleanupExternal(service, cloneId, providerVoiceId, samplePath)
    const indeterminate = !deductError?.message?.includes(INSUFFICIENT_CREDITS_ERROR)
    const failed = await markFailed(service, cloneId, user.id, indeterminate ? 'credit_indeterminate' : null,
      indeterminate ? 'Credit deduction requires reconciliation.' : 'Insufficient credits.')
    if (indeterminate) {
      await reportRefundFailure(service, {
        dedupeKey: cloneId,
        message: `Voice clone debit outcome requires reconciliation for clone ${cloneId}`,
        context: { table: 'cloned_voices', publisherId: user.id, amount: VOICE_CLONE_COST },
      })
    }
    if (!failed) return NextResponse.json({ error: 'Could not finish voice creation' }, { status: 500 })
    return indeterminate
      ? failedResponse(service, failed, 500, 'We could not confirm the credit charge. Our team has been notified.')
      : failedResponse(service, failed, 402, `You need ${VOICE_CLONE_COST} credits to create a voice.`, { required: VOICE_CLONE_COST })
  }

  const { data: ready, error: finalizeError } = await service.from('cloned_voices')
    .update({ status: 'ready', error_code: null, error_message: null, updated_at: new Date().toISOString() })
    .eq('id', cloneId).eq('publisher_id', user.id).eq('status', 'registering')
    .select(CLONE_SELECT).maybeSingle()
  if (finalizeError || !ready) {
    console.error(`[voices] finalization failed for clone ${cloneId}:`, finalizeError)
    const failed = await markFailed(service, cloneId, user.id, 'provider', 'Voice creation could not be finalized.')
    if (failed) await refundCloneCredits(service, cloneId, user.id, failed.credits_charged, 'finalize')
    await cleanupExternal(service, cloneId, providerVoiceId, samplePath)
    return failed ? failedResponse(service, failed, 502, 'Voice creation could not be finalized.')
      : NextResponse.json({ error: 'Voice creation could not be finalized.' }, { status: 502 })
  }
  return NextResponse.json({ voice: await safeVoice(service, ready as unknown as CloneRow) })
}
