export const maxDuration = 120

import { NextResponse } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { deleteDashScopeVoice, isDashScopeVoiceNotFound, registerVoiceClone } from '@/lib/ai/dashscope-tts'
import {
  deriveCloneProviderName, mapStudioClonedVoice, VOICE_CLONE_COST,
  VOICE_CLONE_CREATION_MARKER, VOICE_CLONE_CREDIT_RECONCILIATION_MARKER,
  VOICE_CLONE_DEBIT_CONFIRMED_MARKER, VOICE_CLONE_MAX_BYTES,
  VOICE_CLONE_PROVIDER_ATTEMPT_MARKER, VOICE_CLONE_PROVIDER_SUCCEEDED_MARKER,
  VOICE_CLONE_SAMPLE_UPLOAD_MARKER,
  type StudioClonedVoiceServerRow,
} from '@/lib/ai/voice-clones'
import { refundCloneCredits } from '@/lib/credits/refund-clone-credits'
import { reportRefundFailure } from '@/lib/ops/report-refund-failure'
import { reportOpsAlert } from '@/lib/ops/report-ops-alert'

const BUCKET = 'voice-clone-samples'
const PROVIDER_BUDGET_MS = 100_000
// Longer than this route can stay alive, and equal to the stranded-work cron cadence.
const SAMPLE_UPLOAD_LEASE_MS = 5 * 60 * 1000
const COST = VOICE_CLONE_COST
const SELECT = [
  'id', 'publisher_id', 'name', 'preferred_name', 'dashscope_voice_id', 'dashscope_model',
  'ref_audio_path', 'ref_text', 'sample_duration_seconds', 'credits_charged',
  'credits_refunded', 'status', 'error_code', 'error_message', 'created_at', 'updated_at',
].join(', ')
const EXTENSIONS: Record<string, string> = {
  'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/mpeg': 'mp3', 'audio/mp4': 'm4a',
  'audio/x-m4a': 'm4a', 'audio/webm': 'webm', 'audio/aac': 'aac',
}

type Row = StudioClonedVoiceServerRow & {
  publisher_id: string
  preferred_name: string
  dashscope_voice_id: string | null
  dashscope_model: string
  ref_audio_path: string | null
  ref_text: string | null
  error_message: string | null
  updated_at: string
}

function baseMime(value: string) { return value.split(';', 1)[0].trim().toLowerCase() }
function providerCode(error: unknown): 'validation' | 'timeout' | 'provider' {
  const code = (error as { code?: string })?.code
  return code === 'VALIDATION' ? 'validation' : code === 'TIMEOUT' ? 'timeout' : 'provider'
}
function storageMissing(error: unknown) {
  const value = error as { status?: number; statusCode?: number | string; code?: string }
  return value?.status === 404 || Number(value?.statusCode) === 404 || value?.code === 'not_found'
}

async function load(service: SupabaseClient, id: string, publisherId: string): Promise<Row | null> {
  const { data, error } = await service.from('cloned_voices').select(SELECT)
    .eq('id', id).eq('publisher_id', publisherId).maybeSingle()
  if (error) throw error
  return data as unknown as Row | null
}

async function safe(service: SupabaseClient, row: Row) {
  let sampleUrl: string | null = null
  if (row.ref_audio_path?.startsWith(`${row.publisher_id}/`)) {
    const signed = await service.storage.from(BUCKET).createSignedUrl(row.ref_audio_path, 3600)
    if (signed.error) console.error('[voices] sample signing failed:', signed.error)
    else sampleUrl = signed.data?.signedUrl ?? null
  }
  return mapStudioClonedVoice(row, sampleUrl)
}

async function transition(
  service: SupabaseClient,
  id: string,
  publisherId: string,
  expected: { status: string; marker: string | null; provider?: string | null; path?: string | null },
  patch: Record<string, unknown>,
): Promise<{ row: Row | null; error: unknown }> {
  let query = service.from('cloned_voices').update({ ...patch, updated_at: new Date().toISOString() })
    .eq('id', id).eq('publisher_id', publisherId).eq('status', expected.status)
  query = expected.marker === null ? query.is('error_message', null) : query.eq('error_message', expected.marker)
  if (expected.provider !== undefined) {
    query = expected.provider === null ? query.is('dashscope_voice_id', null) : query.eq('dashscope_voice_id', expected.provider)
  }
  if (expected.path !== undefined) {
    query = expected.path === null ? query.is('ref_audio_path', null) : query.eq('ref_audio_path', expected.path)
  }
  const { data, error } = await query.select(SELECT).maybeSingle()
  return { row: data as unknown as Row | null, error }
}

async function opsLifecycle(service: SupabaseClient, row: Row, phase: string, error?: unknown) {
  console.error(`[voices] ${phase} lifecycle transition failed for clone ${row.id}:`, error)
  await reportOpsAlert(service, {
    kind: 'voice_clone_lifecycle_failure', dedupeKey: row.id,
    message: `Voice clone ${row.id} could not persist ${phase}`,
    context: { publisherId: row.publisher_id, preferredName: row.preferred_name, phase, marker: row.error_message },
  })
}

async function opsProvider(service: SupabaseClient, row: Row, action: string, providerVoiceId?: string) {
  await reportOpsAlert(service, {
    kind: 'voice_clone_provider_reconciliation', dedupeKey: row.preferred_name,
    message: `Provider enrollment ${row.preferred_name} requires reconciliation`,
    context: {
      cloneId: row.id, publisherId: row.publisher_id, preferredName: row.preferred_name,
      providerVoiceId: providerVoiceId ?? row.dashscope_voice_id, lifecycleMarker: row.error_message,
      action, runbook: 'docs/runbooks/voice-clone-provider-reconciliation.md',
    },
  })
}

async function cleanup(service: SupabaseClient, row: Pick<Row, 'id' | 'publisher_id' | 'dashscope_voice_id' | 'ref_audio_path'>) {
  let clean = true
  if (row.dashscope_voice_id) {
    try { await deleteDashScopeVoice(row.dashscope_voice_id) } catch (error) {
      if (!isDashScopeVoiceNotFound(error)) { clean = false; console.error('[voices] provider cleanup failed:', error) }
    }
  }
  if (row.ref_audio_path) {
    if (!row.ref_audio_path.startsWith(`${row.publisher_id}/`)) clean = false
    else {
      const removed = await service.storage.from(BUCKET).remove([row.ref_audio_path])
      if (removed.error && !storageMissing(removed.error)) clean = false
    }
  }
  if (!clean) await reportOpsAlert(service, {
    kind: 'voice_clone_cleanup_failure', dedupeKey: row.id,
    message: `Voice clone ${row.id} has external cleanup remaining`,
    context: { providerVoiceId: row.dashscope_voice_id, samplePath: row.ref_audio_path },
  })
}

async function failResponse(service: SupabaseClient, row: Row, status: number, error: string, extra = {}) {
  return NextResponse.json({ error, voice: await safe(service, row), ...extra }, { status })
}

export async function GET() {
  const auth = await createClient()
  const { data: { user }, error: authError } = await auth.auth.getUser()
  if (authError || !user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const service = await createServiceClient()
  const { data, error } = await service.from('cloned_voices').select(SELECT)
    .eq('publisher_id', user.id).order('created_at', { ascending: false })
  if (error) {
    console.error('[voices] list failed:', error)
    return NextResponse.json({ error: 'Failed to fetch voices' }, { status: 500 })
  }
  return NextResponse.json({ voices: await Promise.all(((data ?? []) as unknown as Row[]).map((row) => safe(service, row))) })
}

export async function POST(request: Request) {
  const deadlineMs = Date.now() + PROVIDER_BUDGET_MS
  const auth = await createClient()
  const { data: { user }, error: authError } = await auth.auth.getUser()
  if (authError || !user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  let form: FormData
  try { form = await request.formData() } catch {
    return NextResponse.json({ error: 'Invalid multipart request' }, { status: 400 })
  }
  const audio = form.get('audio')
  const cloneId = typeof form.get('clone_id') === 'string' ? String(form.get('clone_id')).trim() : ''
  const name = typeof form.get('name') === 'string' ? String(form.get('name')).trim() : ''
  const transcript = typeof form.get('ref_text') === 'string' ? String(form.get('ref_text')).trim() : ''
  if (!(audio instanceof File)) return NextResponse.json({ error: 'Audio file is required' }, { status: 400 })
  if (!name || name.length > 100) return NextResponse.json({ error: 'Voice name must be 1-100 characters' }, { status: 400 })
  if (transcript.length > 5_000) return NextResponse.json({ error: 'Transcript must be 5,000 characters or fewer' }, { status: 400 })
  let preferredName: string
  try { preferredName = deriveCloneProviderName(cloneId) } catch {
    return NextResponse.json({ error: 'Clone id must be a valid UUID' }, { status: 400 })
  }
  if (audio.size > VOICE_CLONE_MAX_BYTES) return NextResponse.json({ error: 'Audio file must be under 10MB' }, { status: 400 })
  const mimeType = baseMime(audio.type)
  const extension = EXTENSIONS[mimeType]
  if (!extension) return NextResponse.json({ error: 'Unsupported audio format. Allowed: WAV, MP3, M4A, WEBM, AAC' }, { status: 400 })
  const duration = Number(form.get('sample_duration_seconds'))
  const displayDuration = Number.isFinite(duration) && duration > 0 ? duration : null
  const buffer = Buffer.from(await audio.arrayBuffer())
  const service = await createServiceClient()

  let row: Row | null
  try { row = await load(service, cloneId, user.id) } catch (error) {
    console.error('[voices] retry lookup failed:', error)
    return NextResponse.json({ error: 'Could not create voice' }, { status: 500 })
  }
  if (!row) {
    const created = await service.from('cloned_voices').insert({
      id: cloneId, publisher_id: user.id, name, preferred_name: preferredName,
      ref_text: transcript || null, sample_duration_seconds: displayDuration,
      credits_charged: 0, status: 'registering', error_message: VOICE_CLONE_CREATION_MARKER,
    }).select(SELECT).single()
    if (created.error || !created.data) {
      if (created.error?.code === '23505') {
        const winner = await load(service, cloneId, user.id).catch(() => null)
        return winner
          ? NextResponse.json({ error: 'Voice creation is already in progress.', voice: await safe(service, winner) }, { status: 409 })
          : NextResponse.json({ error: 'Clone id is already in use' }, { status: 409 })
      }
      return NextResponse.json({ error: 'Could not create voice' }, { status: 500 })
    }
    row = created.data as unknown as Row
  } else if (row.status !== 'registering') {
    return NextResponse.json({ voice: await safe(service, row) })
  }

  let path = row.ref_audio_path
  if (!path) {
    if (row.error_message !== VOICE_CLONE_CREATION_MARKER
      && row.error_message !== VOICE_CLONE_SAMPLE_UPLOAD_MARKER) {
      return failResponse(service, row, 409, 'Voice sample upload is already in progress.')
    }
    const claim = await service.rpc('claim_or_reclaim_voice_clone_sample_upload', {
      p_clone_id: cloneId,
      p_publisher_id: user.id,
      p_stale_before: new Date(Date.now() - SAMPLE_UPLOAD_LEASE_MS).toISOString(),
    })
    if (claim.error || !claim.data) {
      if (claim.error) console.error(`[voices] sample upload claim failed for clone ${cloneId}:`, claim.error)
      const winner = await load(service, cloneId, user.id).catch(() => null)
      if (winner?.status === 'ready' || winner?.status === 'failed' || winner?.status === 'deleting') {
        return NextResponse.json({ voice: await safe(service, winner) })
      }
      return winner
        ? failResponse(service, winner, 409, 'Voice sample upload is already in progress.')
        : NextResponse.json({ error: 'Voice sample upload could not start.' }, { status: 502 })
    }
    row = (await load(service, cloneId, user.id)) ?? row
    path = `${user.id}/clones/${cloneId}/original.${extension}`
    const uploaded = await service.storage.from(BUCKET).upload(path, buffer, { contentType: mimeType, upsert: false })
    if (uploaded.error) {
      const failed = await transition(service, cloneId, user.id,
        { status: 'registering', marker: VOICE_CLONE_SAMPLE_UPLOAD_MARKER, provider: null, path: null },
        { status: 'failed', ref_audio_path: path, error_code: 'provider', error_message: 'sample_upload_requires_review' })
      if (!failed.row) await opsLifecycle(service, row, 'sample upload failure', failed.error)
      else await reportOpsAlert(service, {
        kind: 'voice_clone_cleanup_failure', dedupeKey: cloneId,
        message: `Voice clone ${cloneId} has an ambiguous private sample upload`,
        context: { publisherId: user.id, samplePath: path, action: 'Inspect the existing object; never overwrite it.' },
      })
      return failed.row ? failResponse(service, failed.row, 502, 'Voice sample upload failed. Please try again.')
        : NextResponse.json({ error: 'Voice sample upload failed. Please try again.' }, { status: 502 })
    }
    const persisted = await transition(service, cloneId, user.id,
      { status: 'registering', marker: VOICE_CLONE_SAMPLE_UPLOAD_MARKER, provider: null, path: null },
      { ref_audio_path: path, error_message: VOICE_CLONE_CREATION_MARKER })
    if (!persisted.row) {
      const failed = await transition(service, cloneId, user.id,
        { status: 'registering', marker: VOICE_CLONE_SAMPLE_UPLOAD_MARKER, provider: null, path: null },
        { status: 'failed', ref_audio_path: path, error_code: 'provider', error_message: 'sample_cleanup_required' })
      if (failed.row) await cleanup(service, failed.row)
      else await opsLifecycle(service, row, 'sample coordinate persistence', persisted.error ?? failed.error)
      return failed.row ? failResponse(service, failed.row, 502, 'Voice sample could not be prepared.')
        : NextResponse.json({ error: 'Voice sample could not be prepared.' }, { status: 502 })
    }
    row = persisted.row
  }

  if (!row.dashscope_voice_id) {
    if (row.error_message === VOICE_CLONE_PROVIDER_ATTEMPT_MARKER) {
      await opsProvider(service, row, 'Reconcile preferred_name with DashScope before retrying.')
      return failResponse(service, row, 409, 'Voice registration outcome is still being reconciled.')
    }
    if (row.error_message !== VOICE_CLONE_CREATION_MARKER) {
      await opsProvider(service, row, 'Inspect the unexpected lifecycle marker.')
      return failResponse(service, row, 409, 'Voice creation is already being reconciled.')
    }
    const claim = await service.rpc('claim_voice_clone_provider_attempt', { p_clone_id: cloneId, p_publisher_id: user.id })
    if (claim.error || !claim.data) {
      const winner = await load(service, cloneId, user.id).catch(() => null)
      if (winner?.status === 'ready' || winner?.status === 'failed' || winner?.status === 'deleting') {
        return NextResponse.json({ voice: await safe(service, winner) })
      }
      if (!winner?.dashscope_voice_id || winner.error_message !== VOICE_CLONE_PROVIDER_SUCCEEDED_MARKER) {
        if (winner) await opsProvider(service, winner, 'Another request owns enrollment; inspect if stale.')
        return winner ? failResponse(service, winner, 409, 'Voice registration is already in progress.')
          : NextResponse.json({ error: 'Voice registration could not start.' }, { status: 502 })
      }
      row = winner
    } else {
      row = (await load(service, cloneId, user.id)) ?? row
      let registration
      try {
        registration = await registerVoiceClone({
          audioBuffer: buffer, mimeType, preferredName: row.preferred_name,
          refText: row.ref_text || undefined, deadlineMs,
        })
      } catch (error) {
        console.error(`[voices] provider registration failed for clone ${cloneId}:`, error)
        const code = providerCode(error)
        const unknown = code !== 'validation'
        const failed = await transition(service, cloneId, user.id,
          { status: 'registering', marker: VOICE_CLONE_PROVIDER_ATTEMPT_MARKER, provider: null, path },
          { status: 'failed', error_code: code, error_message: unknown ? VOICE_CLONE_PROVIDER_ATTEMPT_MARKER : 'provider_rejected_sample' })
        if (!failed.row) await opsLifecycle(service, row, 'provider rejection', failed.error)
        if (failed.row && !unknown) await cleanup(service, failed.row)
        if (unknown) await opsProvider(service, failed.row ?? row, 'Search DashScope by preferred_name, then attach or delete the result.')
        const copy = code === 'validation'
          ? 'The voice sample was not accepted. Check the format and recording guidance.'
          : 'Voice registration failed. Please try again.'
        return failed.row ? failResponse(service, failed.row, code === 'validation' ? 422 : 502, copy)
          : NextResponse.json({ error: copy }, { status: code === 'validation' ? 422 : 502 })
      }
      const persisted = await transition(service, cloneId, user.id,
        { status: 'registering', marker: VOICE_CLONE_PROVIDER_ATTEMPT_MARKER, provider: null, path },
        { dashscope_voice_id: registration.voiceId, dashscope_model: registration.targetModel, error_message: VOICE_CLONE_PROVIDER_SUCCEEDED_MARKER })
      if (!persisted.row) {
        const failed = await transition(service, cloneId, user.id,
          { status: 'registering', marker: VOICE_CLONE_PROVIDER_ATTEMPT_MARKER, provider: null, path },
          { status: 'failed', dashscope_voice_id: registration.voiceId, dashscope_model: registration.targetModel,
            error_code: 'provider', error_message: 'provider_cleanup_required' })
        if (failed.row) await cleanup(service, failed.row)
        else {
          await opsLifecycle(service, row, 'provider coordinate persistence', persisted.error ?? failed.error)
          await opsProvider(service, row, 'Search DashScope by preferred_name and persist or delete the voice.', registration.voiceId)
        }
        return failed.row ? failResponse(service, failed.row, 502, 'Voice registration could not be saved.')
          : NextResponse.json({ error: 'Voice registration could not be saved.' }, { status: 502 })
      }
      row = persisted.row
    }
  }

  const confirmedFailure = async (current: Row, marker: string, phase: string) => {
    const failed = await transition(service, cloneId, user.id,
      { status: 'registering', marker, provider: current.dashscope_voice_id, path: current.ref_audio_path },
      { status: 'failed', credits_charged: COST, error_code: 'provider', error_message: 'refund_required' })
    if (!failed.row) await opsLifecycle(service, current, `${phase} failure`, failed.error)
    const refundOutcome = await refundCloneCredits(service, cloneId, user.id, COST, phase)
    const refunded = refundOutcome === 'refunded' || refundOutcome === 'already_refunded'
    if (!refunded) await reportRefundFailure(service, {
      dedupeKey: cloneId,
      message: `Confirmed voice clone debit still requires refund after ${phase}`,
      context: { table: 'cloned_voices', publisherId: user.id, amount: COST, phase },
    })
    if (failed.row) await cleanup(service, failed.row)
    return (await load(service, cloneId, user.id).catch(() => null)) ?? failed.row ?? current
  }

  if (row.error_message !== VOICE_CLONE_DEBIT_CONFIRMED_MARKER) {
    const debit = await service.rpc('deduct_credits', {
      p_publisher_id: user.id, p_amount: COST,
      p_description: `Voice clone — ${COST} credits — clone ${cloneId}`,
      p_related_id: null, p_dedupe_id: cloneId,
    })
    let confirmed = debit.data === -1 || !debit.error
    let proofError: unknown = null
    if (debit.error && !debit.error.message?.includes('Insufficient credits')) {
      const proof = await service.from('credit_transactions').select('amount')
        .eq('publisher_id', user.id).eq('dedupe_id', cloneId).eq('type', 'deduction').eq('amount', -COST).maybeSingle()
      proofError = proof.error
      confirmed = !proof.error && !!proof.data
    }
    if (!confirmed) {
      const insufficient = debit.error?.message?.includes('Insufficient credits') ?? false
      const failed = await transition(service, cloneId, user.id,
        { status: 'registering', marker: VOICE_CLONE_PROVIDER_SUCCEEDED_MARKER, provider: row.dashscope_voice_id, path: row.ref_audio_path },
        { status: 'failed', credits_charged: 0, error_code: insufficient ? 'insufficient_credits' : 'credit_indeterminate',
          error_message: insufficient ? 'insufficient_credits' : VOICE_CLONE_CREDIT_RECONCILIATION_MARKER })
      if (!failed.row) {
        await opsLifecycle(service, row, insufficient ? 'insufficient-credit state' : 'credit-reconciliation state', failed.error)
        if (!insufficient) await reportRefundFailure(service, {
          dedupeKey: cloneId, message: `Voice clone debit and state require reconciliation for clone ${cloneId}`,
          context: { table: 'cloned_voices', publisherId: user.id, amount: COST, proofError },
        })
        return failResponse(service, row, 502, 'Could not safely finish voice creation.')
      }
      await cleanup(service, failed.row)
      if (!insufficient) await reportRefundFailure(service, {
        dedupeKey: cloneId, message: `Voice clone debit outcome requires reconciliation for clone ${cloneId}`,
        context: { table: 'cloned_voices', publisherId: user.id, amount: COST, proofError },
      })
      return insufficient
        ? failResponse(service, failed.row, 402, `You need ${COST} credits to create a voice.`, { required: COST })
        : failResponse(service, failed.row, 500, 'We could not confirm the credit charge. Our team has been notified.')
    }
    const charged = await transition(service, cloneId, user.id,
      { status: 'registering', marker: VOICE_CLONE_PROVIDER_SUCCEEDED_MARKER, provider: row.dashscope_voice_id, path: row.ref_audio_path },
      { credits_charged: COST, error_message: VOICE_CLONE_DEBIT_CONFIRMED_MARKER })
    if (!charged.row) {
      const winner = await load(service, cloneId, user.id).catch(() => null)
      if (winner?.status === 'ready') return NextResponse.json({ voice: await safe(service, winner) })
      if (winner?.status === 'registering' && winner.error_message === VOICE_CLONE_DEBIT_CONFIRMED_MARKER) row = winner
      else return failResponse(service, await confirmedFailure(row, VOICE_CLONE_PROVIDER_SUCCEEDED_MARKER, 'record-debit'), 502,
        'Voice creation could not be finalized.')
    } else row = charged.row
  }

  const ready = await transition(service, cloneId, user.id,
    { status: 'registering', marker: VOICE_CLONE_DEBIT_CONFIRMED_MARKER, provider: row.dashscope_voice_id, path: row.ref_audio_path },
    { status: 'ready', credits_charged: COST, error_code: null, error_message: null })
  if (!ready.row) {
    const winner = await load(service, cloneId, user.id).catch(() => null)
    if (winner?.status === 'ready') return NextResponse.json({ voice: await safe(service, winner) })
    return failResponse(service, await confirmedFailure(row, VOICE_CLONE_DEBIT_CONFIRMED_MARKER, 'finalize'), 502,
      'Voice creation could not be finalized.')
  }
  return NextResponse.json({ voice: await safe(service, ready.row) })
}
