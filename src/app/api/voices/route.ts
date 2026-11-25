export const maxDuration = 120

import { NextResponse } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { resolveWorkspaceActor, workspaceActorErrorResponse } from '@/lib/workspace/resolve-workspace-actor'
import { getDashScopeVoiceCloneAdapter, isDashScopeVoiceNotFound, registerVoiceClone } from '@/lib/ai/dashscope-tts'
import { registerQwenAudioVoice } from '@/lib/ai/dashscope-qwen-audio-voice-clones'
import {
  deriveCloneProviderName,
  deriveQwenAudioClonePrefix,
  isQwenAudioCloneLanguage,
  isQwenAudioCloneCreationEnabled,
  mapStudioClonedVoice,
  VOICE_CLONE_COST,
  VOICE_CLONE_CREATION_MARKER,
  VOICE_CLONE_MAX_BYTES,
  VOICE_CLONE_PROVIDER_ATTEMPT_MARKER,
  VOICE_CLONE_PROVIDER_SUCCEEDED_MARKER,
  VOICE_CLONE_SAMPLE_UPLOAD_MARKER,
  type StudioClonedVoiceServerRow,
  type QwenAudioCloneLanguage,
  type VoiceCloneProviderAdapter,
  type VoiceCloneProviderStatus,
} from '@/lib/ai/voice-clones'
import {
  createVoiceCloneProviderSignedUrl,
  deleteVoiceCloneSample,
  PRIVATE_VOICE_CLONE_BUCKET,
} from '@/lib/ai/voice-clone-storage'
import { reportOpsAlert } from '@/lib/ops/report-ops-alert'
import { recordVendorCost } from '@/lib/costs/record-vendor-cost'
import { VOICE_CLONE_USD, withTax } from '@/lib/costs/vendor-rates'
import { forbidExternalUser } from '@/lib/workspace/mc-capability-gates'
import { guestCheckResponse } from '@/lib/workspace/access-refusals'
import { checkGuestVoice, checkGuestWorkspace } from '@/lib/workspace/guest-own-account'
import { formatUsageDollars } from '@/lib/usage/prices'

const PROVIDER_BUDGET_MS = 100_000
const SAMPLE_UPLOAD_LEASE_MS = 5 * 60 * 1000
const COST = VOICE_CLONE_COST
const SELECT = [
  'id', 'publisher_id', 'client_workspace_id', 'name', 'preferred_name', 'dashscope_voice_id', 'dashscope_model',
  'provider_adapter', 'provider_status',
  'ref_audio_path', 'ref_audio_bucket', 'ref_text', 'sample_duration_seconds',
  'voice_clone_billing_id', 'credits_charged', 'credits_refunded', 'status',
  'error_code', 'error_message', 'created_at', 'updated_at',
].join(', ')
const EXTENSIONS: Record<string, string> = {
  'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/mpeg': 'mp3', 'audio/mp4': 'm4a',
  'audio/x-m4a': 'm4a', 'audio/webm': 'webm', 'audio/aac': 'aac',
}

type Row = StudioClonedVoiceServerRow & {
  publisher_id: string
  /** The CLIENT workspace whose voice this is (ENG-481 PR 2). Null for a personal clone. */
  client_workspace_id: string | null
  preferred_name: string
  provider_adapter: VoiceCloneProviderAdapter
  provider_status: VoiceCloneProviderStatus | null
  dashscope_voice_id: string | null
  dashscope_model: string
  ref_audio_path: string | null
  ref_audio_bucket: string
  ref_text: string | null
  voice_clone_billing_id: string | null
  error_message: string | null
  updated_at: string
}

type RpcResult<T> = { data: T | T[] | null; error: { message?: string } | null }

function baseMime(value: string) { return value.split(';', 1)[0].trim().toLowerCase() }
function providerCode(error: unknown): 'timeout' | 'provider' {
  const code = (error as { code?: string })?.code
  return code === 'TIMEOUT' ? 'timeout' : 'provider'
}
function definiteProviderFailure(error: unknown): {
  code: 'validation' | 'timeout' | 'provider'
  marker: string
} | null {
  const providerError = error as { code?: string; providerRequestStarted?: boolean }
  if (providerError.code === 'VALIDATION') return { code: 'validation', marker: 'provider_rejected_sample' }
  if (providerError.code === 'CONFIG') return { code: 'provider', marker: 'provider_configuration_failed' }
  if (providerError.code === 'AUTH') return { code: 'provider', marker: 'provider_authentication_failed' }
  if (providerError.code === 'TIMEOUT' && providerError.providerRequestStarted === false) {
    return { code: 'timeout', marker: 'provider_deadline_exhausted' }
  }
  return null
}
function firstRpcRow<T>(result: RpcResult<T>): T | null {
  return (Array.isArray(result.data) ? result.data[0] : result.data) ?? null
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
    const bucket = row.ref_audio_bucket || PRIVATE_VOICE_CLONE_BUCKET
    const signed = await service.storage.from(bucket).createSignedUrl(row.ref_audio_path, 3600)
    if (signed.error) console.error('[voices] sample preview signing failed')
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
  console.error(`[voices] ${phase} lifecycle transition failed`)
  await reportOpsAlert(service, {
    kind: 'voice_clone_lifecycle_failure', dedupeKey: row.id,
    message: `Voice clone ${row.id} could not persist ${phase}`,
    context: { phase, marker: row.error_message, hasError: error !== undefined },
  })
}

async function cleanupDefinite(
  service: SupabaseClient,
  row: Pick<Row, 'id' | 'publisher_id' | 'provider_adapter' | 'dashscope_voice_id' | 'ref_audio_path' | 'ref_audio_bucket'>,
): Promise<boolean> {
  let clean = true
  if (row.dashscope_voice_id) {
    try { await getDashScopeVoiceCloneAdapter(row.provider_adapter).deleteVoice(row.dashscope_voice_id) } catch (error) {
      if (!isDashScopeVoiceNotFound(error)) {
        clean = false
        console.error('[voices] provider cleanup failed')
      }
    }
  }
  if (row.ref_audio_path) {
    if (!row.ref_audio_path.startsWith(`${row.publisher_id}/`)) clean = false
    else {
      try {
        await deleteVoiceCloneSample(row.ref_audio_bucket || PRIVATE_VOICE_CLONE_BUCKET, row.ref_audio_path)
      } catch (error) {
        clean = false
        console.error('[voices] sample cleanup failed')
      }
    }
  }
  if (!clean) await reportOpsAlert(service, {
    kind: 'voice_clone_cleanup_failure', dedupeKey: row.id,
    message: `Voice clone ${row.id} has external cleanup remaining`,
    context: { providerAdapter: row.provider_adapter },
  })
  return clean
}

async function failResponse(service: SupabaseClient, row: Row, status: number, error: string, extra = {}) {
  return NextResponse.json({ error, voice: await safe(service, row), ...extra }, { status })
}

async function releaseReservation(
  service: SupabaseClient,
  row: Row,
  errorCode: 'validation' | 'provider' | 'timeout' | 'insufficient_credits',
  errorMessage: string,
  cleanupComplete = false,
): Promise<Row> {
  const released = await service.rpc('release_voice_clone_reservation', {
    p_clone_id: row.id,
    p_publisher_id: row.publisher_id,
    p_error_code: errorCode,
    p_error_message: errorMessage,
    p_cleanup_complete: cleanupComplete,
  })
  if (released.error) await opsLifecycle(service, row, 'reservation release', released.error)
  return (await load(service, row.id, row.publisher_id).catch(() => null)) ?? row
}

async function markProviderUnknown(
  service: SupabaseClient,
  row: Row,
  errorCode: 'timeout' | 'provider',
  provider?: { voiceId: string; targetModel: string },
): Promise<Row> {
  const marked = await service.rpc('mark_voice_clone_provider_unknown', {
    p_clone_id: row.id,
    p_publisher_id: row.publisher_id,
    p_error_code: errorCode,
    p_provider_voice_id: provider?.voiceId ?? null,
    p_provider_model: provider?.targetModel ?? null,
  })
  if (marked.error) await opsLifecycle(service, row, 'provider reconciliation', marked.error)
  return (await load(service, row.id, row.publisher_id).catch(() => null)) ?? row
}

export async function GET() {
  const auth = await createClient()
  const { data: { user }, error: authError } = await auth.auth.getUser()
  if (authError || !user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const service = await createServiceClient()
  const { data, error } = await service.from('cloned_voices').select(SELECT)
    .eq('publisher_id', user.id).order('created_at', { ascending: false })
  if (error) {
    console.error('[voices] list failed')
    return NextResponse.json({ error: 'Failed to fetch voices' }, { status: 500 })
  }
  return NextResponse.json({ voices: await Promise.all(((data ?? []) as unknown as Row[]).map((row) => safe(service, row))) })
}

export async function POST(request: Request) {
  const deadlineMs = Date.now() + PROVIDER_BUDGET_MS
  const auth = await createClient()
  const { data: { user }, error: authError } = await auth.auth.getUser()
  if (authError || !user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const externalDenial = await forbidExternalUser(user.id, 'own_account')
  if (externalDenial) return externalDenial

  let form: FormData
  try { form = await request.formData() } catch {
    return NextResponse.json({ error: 'Invalid multipart request' }, { status: 400 })
  }
  const audio = form.get('audio')
  const cloneId = typeof form.get('clone_id') === 'string' ? String(form.get('clone_id')).trim() : ''
  const name = typeof form.get('name') === 'string' ? String(form.get('name')).trim() : ''
  const transcript = typeof form.get('ref_text') === 'string' ? String(form.get('ref_text')).trim() : ''
  const languageHint = form.get('languageHint')
  if (!(audio instanceof File)) return NextResponse.json({ error: 'Audio file is required' }, { status: 400 })
  if (!name || name.length > 100) return NextResponse.json({ error: 'Voice name must be 1-100 characters' }, { status: 400 })
  if (transcript.length > 5_000) return NextResponse.json({ error: 'Transcript must be 5,000 characters or fewer' }, { status: 400 })
  const requestedAdapter: VoiceCloneProviderAdapter = isQwenAudioCloneCreationEnabled()
    ? 'qwen_audio'
    : 'qwen_tts_legacy'
  let preferredName: string
  try {
    preferredName = requestedAdapter === 'qwen_audio'
      ? deriveQwenAudioClonePrefix(cloneId)
      : deriveCloneProviderName(cloneId)
  } catch {
    return NextResponse.json({ error: 'Clone id must be a valid UUID' }, { status: 400 })
  }
  if (audio.size === 0) return NextResponse.json({ error: 'Audio file cannot be empty' }, { status: 400 })
  if (audio.size >= VOICE_CLONE_MAX_BYTES) return NextResponse.json({ error: 'Audio file must be under 10MB' }, { status: 400 })
  const mimeType = baseMime(audio.type)
  const extension = EXTENSIONS[mimeType]
  if (!extension) return NextResponse.json({ error: 'Unsupported audio format. Allowed: WAV, MP3, M4A, WEBM, AAC' }, { status: 400 })
  if (requestedAdapter === 'qwen_audio' && !['wav', 'mp3', 'm4a'].includes(extension)) {
    return NextResponse.json({ error: 'Unsupported audio format for the current cloning model. Allowed: WAV, MP3, M4A' }, { status: 400 })
  }
  // ENG-481 PR 2 — an optional OWNER for this clone.
  //
  // Cloning used to exist only on the consumer AI Voice page, where "yours" was the whole model.
  // Brand Setup clones a CLIENT's voice, and the person clicking is whichever staff member is on
  // the call — so the voice has to belong to the workspace or it leaves with them. The creator
  // still pays and still owns it personally (`publisher_id`); this is the second owner.
  //
  // Authorized here against the workspace, with the same predicate every workspace surface uses.
  // A caller who may not write to that workspace is refused BEFORE any credit is reserved or any
  // audio is uploaded — an unauthorized clone must cost nobody anything.
  const rawWorkspaceId = form.get('client_workspace_id')
  const clientWorkspaceId = typeof rawWorkspaceId === 'string' && rawWorkspaceId.trim() ? rawWorkspaceId.trim() : null
  if (clientWorkspaceId) {
    const actor = await resolveWorkspaceActor(clientWorkspaceId, user.id)
    // `workspaceActorErrorResponse` exists so a database blip reads as a 500 rather than as
    // "your access was revoked" — telling a staff member they lack permission when the RPC simply
    // failed sends them hunting for a problem that is not theirs.
    if (!actor.ok) return workspaceActorErrorResponse(actor)
    // ENG-2365: the resolver admits a guest to a brand they review. They may not file a voice there.
    const guestDenial = guestCheckResponse(await checkGuestWorkspace(actor.client, user.id, clientWorkspaceId))
    if (guestDenial) return guestDenial
  }

  const duration = Number(form.get('sample_duration_seconds'))
  const displayDuration = Number.isFinite(duration) && duration > 0 && duration <= 60 ? duration : null
  const buffer = Buffer.from(await audio.arrayBuffer())
  const service = await createServiceClient()

  let row: Row | null
  try { row = await load(service, cloneId, user.id) } catch {
    console.error('[voices] retry lookup failed')
    return NextResponse.json({ error: 'Could not create voice' }, { status: 500 })
  }
  if (row) {
    const guestDenial = guestCheckResponse(await checkGuestVoice(service, user.id, row))
    if (guestDenial) return guestDenial
  }
  if (row && clientWorkspaceId && !row.client_workspace_id) {
    // A durable retry: the row already exists (a first attempt that failed at upload or at the
    // provider), so the insert below is skipped and nothing would ever set the owner. Without
    // this, a clone started before the workspace was known — or retried from Brand Setup — stays
    // personally owned and invisible to the workspace, while the screen promised the opposite.
    // Authorization for this workspace already happened above, before any credit was reserved.
    const { error: adoptError } = await service.from('cloned_voices')
      .update({ client_workspace_id: clientWorkspaceId })
      .eq('id', cloneId).eq('publisher_id', user.id).is('client_workspace_id', null)
    if (adoptError) console.error(`[voices] failed to adopt clone ${cloneId} into workspace:`, adoptError)
    else row = { ...row, client_workspace_id: clientWorkspaceId }
  }
  if (!row) {
    if (requestedAdapter === 'qwen_audio' && !isQwenAudioCloneLanguage(languageHint)) {
      return NextResponse.json({ error: 'Choose a supported sample language' }, { status: 400 })
    }
    const created = await service.from('cloned_voices').insert({
      id: cloneId,
      publisher_id: user.id,
      client_workspace_id: clientWorkspaceId,
      name,
      preferred_name: preferredName,
      provider_adapter: requestedAdapter,
      provider_status: null,
      ref_text: transcript || null,
      ref_audio_bucket: PRIVATE_VOICE_CLONE_BUCKET,
      sample_duration_seconds: displayDuration,
      credits_charged: 0,
      status: 'registering',
      error_message: VOICE_CLONE_CREATION_MARKER,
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
  // Retries must obey the adapter already persisted on the clone, not today's
  // creation flag. Validate before reserving or durably claiming provider work.
  if (row.provider_adapter === 'qwen_audio' && !isQwenAudioCloneLanguage(languageHint)) {
    return NextResponse.json({ error: 'Choose a supported sample language' }, { status: 400 })
  }

  // This is a temporary hold, not the final charge. It is the first external-effect
  // boundary and is atomically replayed by the server-owned billing identity.
  const reservation = await service.rpc('reserve_voice_clone_credits', {
    p_clone_id: cloneId,
    p_publisher_id: user.id,
  }) as RpcResult<{ billing_id: string; outcome: string; balance: number }>
  if (reservation.error) {
    const insufficient = reservation.error.message?.includes('Insufficient credits') ?? false
    const limited = reservation.error.message?.includes('Too many active voice clone reservations') ?? false
    if (insufficient) {
      const failed = await transition(service, cloneId, user.id,
        { status: 'registering', marker: VOICE_CLONE_CREATION_MARKER, provider: null, path: null },
        { status: 'failed', error_code: 'insufficient_credits', error_message: 'insufficient_credits' })
      if (!failed.row) {
        await opsLifecycle(service, row, 'insufficient-credit state', failed.error)
        return NextResponse.json({ error: 'Could not safely record the usage result.' }, { status: 502 })
      }
      return failResponse(service, failed.row, 402, `Not enough usage left. Creating a voice needs ${formatUsageDollars(COST)}.`, { required: COST })
    }
    console.error('[voices] reservation failed')
    return NextResponse.json({
      error: limited
        ? 'Two voice creations are already in progress. Please wait for one to finish.'
        : 'Voice creation could not reserve usage. Please try again.',
    }, { status: limited ? 429 : 502 })
  }
  if (!firstRpcRow(reservation)) {
    return NextResponse.json({ error: 'Voice creation could not reserve usage.' }, { status: 502 })
  }
  row = (await load(service, cloneId, user.id).catch(() => null)) ?? row

  let path = row.ref_audio_path
  if (!path) {
    if (row.error_message !== VOICE_CLONE_CREATION_MARKER && row.error_message !== VOICE_CLONE_SAMPLE_UPLOAD_MARKER) {
      return failResponse(service, row, 409, 'Voice sample upload is already in progress.')
    }
    const claim = await service.rpc('claim_or_reclaim_voice_clone_sample_upload', {
      p_clone_id: cloneId,
      p_publisher_id: user.id,
      p_stale_before: new Date(Date.now() - SAMPLE_UPLOAD_LEASE_MS).toISOString(),
    })
    if (claim.error || !claim.data) {
      const winner = await load(service, cloneId, user.id).catch(() => null)
      if (winner && winner.status !== 'registering') return NextResponse.json({ voice: await safe(service, winner) })
      return winner
        ? failResponse(service, winner, 409, 'Voice sample upload is already in progress.')
        : NextResponse.json({ error: 'Voice sample upload could not start.' }, { status: 502 })
    }
    // Re-read to pick up what the claim wrote — an OPTIMISATION, so it must not throw. `load` rethrows
    // any PostgREST error, and the claim above is already held: an unhandled 500 here leaves the row
    // marked in-progress, every retry 409s for the full stranded-clone window, the reserved credits
    // stay reserved, and the reaper eventually alerts on a voice that was never enrolled.
    row = (await load(service, cloneId, user.id).catch(() => null)) ?? row
    path = `${user.id}/clones/${cloneId}/original.${extension}`
    const uploaded = await service.storage.from(PRIVATE_VOICE_CLONE_BUCKET)
      .upload(path, buffer, { contentType: mimeType, upsert: false })
    if (uploaded.error) {
      const coordinated = await transition(service, cloneId, user.id,
        { status: 'registering', marker: VOICE_CLONE_SAMPLE_UPLOAD_MARKER, provider: null, path: null },
        { ref_audio_path: path, ref_audio_bucket: PRIVATE_VOICE_CLONE_BUCKET, error_message: VOICE_CLONE_CREATION_MARKER })
      const cleanupRow = coordinated.row ?? { ...row, ref_audio_path: path, ref_audio_bucket: PRIVATE_VOICE_CLONE_BUCKET }
      // An upload error does not prove absence: Storage can lose a success reply.
      // Never delete the clone-specific object on that ambiguous outcome.
      await reportOpsAlert(service, {
        kind: 'voice_clone_cleanup_failure', dedupeKey: cloneId,
        message: 'A voice clone has an ambiguous private sample upload',
        context: { action: 'Verify the clone-owned object before deleting it.' },
      })
      const failed = await releaseReservation(service, cleanupRow as Row, 'provider', 'sample_upload_failed')
      return failResponse(service, failed, 502, 'Voice sample upload failed. Please try again.')
    }
    const persisted = await transition(service, cloneId, user.id,
      { status: 'registering', marker: VOICE_CLONE_SAMPLE_UPLOAD_MARKER, provider: null, path: null },
      { ref_audio_path: path, ref_audio_bucket: PRIVATE_VOICE_CLONE_BUCKET, error_message: VOICE_CLONE_CREATION_MARKER })
    if (!persisted.row) {
      const cleaned = await cleanupDefinite(service, { ...row, ref_audio_path: path, ref_audio_bucket: PRIVATE_VOICE_CLONE_BUCKET })
      const failed = await releaseReservation(service, row, 'provider', 'sample_coordinate_failed', cleaned)
      return failResponse(service, failed, 502, 'Voice sample could not be prepared.')
    }
    row = persisted.row
  }

  if (!row.dashscope_voice_id) {
    if (row.error_message === VOICE_CLONE_PROVIDER_ATTEMPT_MARKER) {
      return failResponse(service, row, 409, 'Voice registration outcome is still being reconciled.')
    }
    if (row.error_message !== VOICE_CLONE_CREATION_MARKER) {
      return failResponse(service, row, 409, 'Voice creation is already being reconciled.')
    }
    const claim = await service.rpc('claim_voice_clone_provider_attempt', {
      p_clone_id: cloneId,
      p_publisher_id: user.id,
    })
    if (claim.error || !claim.data) {
      const winner = await load(service, cloneId, user.id).catch(() => null)
      if (winner && winner.status !== 'registering') return NextResponse.json({ voice: await safe(service, winner) })
      if (!winner?.dashscope_voice_id || winner.error_message !== VOICE_CLONE_PROVIDER_SUCCEEDED_MARKER) {
        return winner
          ? failResponse(service, winner, 409, 'Voice registration is already in progress.')
          : NextResponse.json({ error: 'Voice registration could not start.' }, { status: 502 })
      }
      row = winner
    } else {
      // Re-read to pick up what the claim wrote — an OPTIMISATION, so it must not throw. `load` rethrows
    // any PostgREST error, and the claim above is already held: an unhandled 500 here leaves the row
    // marked in-progress, every retry 409s for the full stranded-clone window, the reserved credits
    // stay reserved, and the reaper eventually alerts on a voice that was never enrolled.
    row = (await load(service, cloneId, user.id).catch(() => null)) ?? row
      let registration: {
        voiceId: string
        targetModel: string
        status: VoiceCloneProviderStatus | null
      }
      try {
        if (row.provider_adapter === 'qwen_audio') {
          let signedAudioUrl: string
          try {
            signedAudioUrl = await createVoiceCloneProviderSignedUrl({
              id: row.id,
              ref_audio_bucket: row.ref_audio_bucket,
              ref_audio_path: path,
            })
          } catch {
            const cleaned = await cleanupDefinite(service, row)
            const failed = await releaseReservation(service, row, 'provider', 'sample_signing_failed', cleaned)
            return failResponse(service, failed, 502, 'Voice registration could not start. Please try again later.')
          }
          const enrolled = await registerQwenAudioVoice({
            signedAudioUrl,
            prefix: row.preferred_name,
            languageHint: languageHint as QwenAudioCloneLanguage,
            deadlineMs,
          })
          registration = {
            voiceId: enrolled.voiceId,
            targetModel: enrolled.model,
            status: enrolled.status,
          }
        } else {
          const enrolled = await registerVoiceClone({
            audioBuffer: buffer,
            mimeType,
            preferredName: row.preferred_name,
            refText: row.ref_text || undefined,
            deadlineMs,
          })
          registration = {
            voiceId: enrolled.voiceId,
            targetModel: enrolled.targetModel,
            status: null,
          }
        }
      } catch (error) {
        const providerError = error as {
          code?: unknown
          providerCode?: unknown
          requestId?: unknown
          status?: unknown
        }
        console.error('[voices] provider registration failed', {
          code: typeof providerError.code === 'string' ? providerError.code : null,
          providerCode: typeof providerError.providerCode === 'string' ? providerError.providerCode : null,
          requestId: typeof providerError.requestId === 'string' ? providerError.requestId : null,
          status: typeof providerError.status === 'number' ? providerError.status : null,
        })
        const definite = definiteProviderFailure(error)
        if (definite) {
          const cleaned = await cleanupDefinite(service, row)
          const failed = await releaseReservation(service, row, definite.code, definite.marker, cleaned)
          return failResponse(
            service,
            failed,
            definite.code === 'validation' ? 422 : 502,
            definite.code === 'validation'
              ? 'The voice sample was not accepted. Check the format and recording guidance.'
              : 'Voice registration could not start. Please try again later.',
          )
        }
        const code = providerCode(error)
        const failed = await markProviderUnknown(service, row, code)
        return failResponse(service, failed, 502,
          'Voice registration outcome is unconfirmed. We are still checking it; do not start another clone.')
      }
      // ENG-1141 — DashScope bills the enrollment once it returns a voice; keyed on the voice.
      recordVendorCost({
        provider: 'dashscope',
        operation: 'voice_clone',
        costUsd: withTax('dashscope', VOICE_CLONE_USD),
        basis: 'rate_table',
        externalId: `voice_clone:${registration.voiceId}`,
        units: { model: registration.targetModel, voices: 1 },
        attribution: { workspaceId: clientWorkspaceId, publisherId: user.id },
      })
      const persisted = await transition(service, cloneId, user.id,
        { status: 'registering', marker: VOICE_CLONE_PROVIDER_ATTEMPT_MARKER, provider: null, path },
        {
          dashscope_voice_id: registration.voiceId,
          dashscope_model: registration.targetModel,
          provider_adapter: row.provider_adapter,
          provider_status: registration.status,
          error_message: VOICE_CLONE_PROVIDER_SUCCEEDED_MARKER,
        })
      if (!persisted.row) {
        const failed = await markProviderUnknown(service, row, 'provider', registration)
        return failResponse(service, failed, 502,
          'Voice registration outcome is unconfirmed. We are still checking it; do not start another clone.')
      }
      row = persisted.row
    }
  }

  if (row.provider_adapter === 'qwen_audio' && row.provider_status !== 'ok') {
    return NextResponse.json({ voice: await safe(service, row) })
  }

  const committed = await service.rpc('commit_voice_clone_charge', {
    p_clone_id: cloneId,
    p_publisher_id: user.id,
  }) as RpcResult<{ outcome: string; balance: number }>
  const current = await load(service, cloneId, user.id).catch(() => null)
  if (current?.status === 'ready') return NextResponse.json({ voice: await safe(service, current) })
  if (committed.error) console.error('[voices] atomic clone commit failed')
  return failResponse(service, current ?? row, 502,
    'Your voice was accepted and is still being finalized. It will appear automatically.')
}
