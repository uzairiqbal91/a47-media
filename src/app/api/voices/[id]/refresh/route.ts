export const maxDuration = 45

import { NextResponse } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { queryQwenAudioVoice } from '@/lib/ai/dashscope-qwen-audio-voice-clones'
import { getDashScopeVoiceCloneAdapter, isDashScopeVoiceNotFound } from '@/lib/ai/dashscope-tts'
import {
  mapStudioClonedVoice,
  type StudioClonedVoiceServerRow,
  type VoiceCloneProviderStatus,
} from '@/lib/ai/voice-clones'
import { deleteVoiceCloneSample, PRIVATE_VOICE_CLONE_BUCKET } from '@/lib/ai/voice-clone-storage'

const SELECT = [
  'id', 'publisher_id', 'name', 'preferred_name', 'provider_adapter', 'provider_status',
  'dashscope_voice_id', 'dashscope_model', 'ref_audio_path', 'ref_audio_bucket',
  'sample_duration_seconds', 'voice_clone_billing_id', 'credits_charged', 'credits_refunded',
  'status', 'error_code', 'error_message', 'created_at', 'updated_at',
].join(', ')

type Row = StudioClonedVoiceServerRow & {
  publisher_id: string
  provider_adapter: 'qwen_tts_legacy' | 'qwen_audio'
  provider_status: VoiceCloneProviderStatus | null
  dashscope_voice_id: string | null
  ref_audio_path: string | null
  ref_audio_bucket: string | null
  error_message: string | null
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
    const signed = await service.storage.from(row.ref_audio_bucket || PRIVATE_VOICE_CLONE_BUCKET)
      .createSignedUrl(row.ref_audio_path, 3600)
    if (signed.error) console.error('[voice-refresh] sample preview signing failed')
    else sampleUrl = signed.data?.signedUrl ?? null
  }
  return mapStudioClonedVoice(row, sampleUrl)
}

async function persistProviderStatus(
  service: SupabaseClient,
  row: Row,
  providerStatus: VoiceCloneProviderStatus,
): Promise<Row | null> {
  let update = service.from('cloned_voices').update({
    provider_status: providerStatus,
    updated_at: new Date().toISOString(),
  }).eq('id', row.id)
    .eq('publisher_id', row.publisher_id)
    .eq('status', 'registering')
    .eq('provider_adapter', 'qwen_audio')
    .eq('dashscope_voice_id', row.dashscope_voice_id)
  update = row.provider_status === null
    ? update.is('provider_status', null)
    : update.eq('provider_status', row.provider_status)
  const { data, error } = await update.select(SELECT).maybeSingle()
  if (error) console.error('[voice-refresh] provider status persistence failed')
  return data as unknown as Row | null
}

async function cleanupRejected(service: SupabaseClient, row: Row, providerMissing: boolean): Promise<boolean> {
  let complete = true
  if (row.dashscope_voice_id && !providerMissing) {
    try {
      await getDashScopeVoiceCloneAdapter('qwen_audio').deleteVoice(row.dashscope_voice_id)
    } catch (error) {
      if (!isDashScopeVoiceNotFound(error)) {
        complete = false
        console.error('[voice-refresh] provider cleanup failed')
      }
    }
  }
  if (row.ref_audio_path) {
    if (!row.ref_audio_path.startsWith(`${row.publisher_id}/`)) {
      complete = false
      console.error('[voice-refresh] sample ownership check failed')
    } else {
      try {
        await deleteVoiceCloneSample(
          row.ref_audio_bucket || PRIVATE_VOICE_CLONE_BUCKET,
          row.ref_audio_path,
        )
      } catch {
        complete = false
        console.error('[voice-refresh] sample cleanup failed')
      }
    }
  }
  return complete
}

async function commitReady(service: SupabaseClient, row: Row) {
  const committed = await service.rpc('commit_voice_clone_charge', {
    p_clone_id: row.id,
    p_publisher_id: row.publisher_id,
  })
  const current = await load(service, row.id, row.publisher_id).catch(() => null)
  if (current?.status === 'ready') {
    return NextResponse.json({ voice: await safe(service, current) })
  }
  if (committed.error) console.error('[voice-refresh] atomic clone commit failed')
  return NextResponse.json({
    error: 'Your voice is still being finalized. Please check again shortly.',
    voice: current ? await safe(service, current) : await safe(service, row),
  }, { status: 502 })
}

async function releaseRejected(service: SupabaseClient, row: Row, providerMissing: boolean) {
  const cleanupComplete = await cleanupRejected(service, row, providerMissing)
  const released = await service.rpc('release_voice_clone_reservation', {
    p_clone_id: row.id,
    p_publisher_id: row.publisher_id,
    p_error_code: 'validation',
    p_error_message: 'provider_rejected_sample',
    p_cleanup_complete: cleanupComplete,
  })
  const current = await load(service, row.id, row.publisher_id).catch(() => null)
  if (released.error) {
    console.error('[voice-refresh] reservation release failed')
    return NextResponse.json({
      error: 'Voice status could not be finalized. Please check again shortly.',
      voice: current ? await safe(service, current) : await safe(service, row),
    }, { status: 502 })
  }
  return NextResponse.json({ voice: await safe(service, current ?? row) })
}

export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await createClient()
  const { data: { user }, error: authError } = await auth.auth.getUser()
  if (authError || !user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { id } = await params
  const service = await createServiceClient()
  let row: Row | null
  try {
    row = await load(service, id, user.id)
  } catch {
    console.error('[voice-refresh] owned clone lookup failed')
    return NextResponse.json({ error: 'Voice status could not be checked' }, { status: 500 })
  }
  if (!row) return NextResponse.json({ error: 'Voice not found' }, { status: 404 })
  if (row.status === 'ready' || row.status === 'failed') {
    return NextResponse.json({ voice: await safe(service, row) })
  }
  if (row.provider_adapter !== 'qwen_audio') {
    return NextResponse.json({ error: 'This voice does not use asynchronous registration' }, { status: 409 })
  }
  if (row.status !== 'registering' || !row.dashscope_voice_id) {
    return NextResponse.json({ error: 'Voice registration is not ready for a status check' }, { status: 409 })
  }
  if (row.provider_status === 'ok') return commitReady(service, row)
  if (row.provider_status === 'rejected') return releaseRejected(service, row, false)

  let queried: { status: VoiceCloneProviderStatus }
  try {
    queried = await queryQwenAudioVoice({ voiceId: row.dashscope_voice_id })
  } catch (error) {
    if (isDashScopeVoiceNotFound(error)) {
      const rejected = await persistProviderStatus(service, row, 'rejected')
      const current = rejected ?? await load(service, row.id, row.publisher_id).catch(() => null)
      if (current?.status !== 'registering' || current.provider_status !== 'rejected') {
        return NextResponse.json({ voice: await safe(service, current ?? row) })
      }
      return releaseRejected(service, current, true)
    }
    console.error('[voice-refresh] provider status query failed')
    return NextResponse.json({
      error: 'Voice status is temporarily unavailable. Please check again shortly.',
      voice: await safe(service, row),
    }, { status: 502 })
  }

  const persisted = await persistProviderStatus(service, row, queried.status)
  const current = persisted ?? await load(service, row.id, row.publisher_id).catch(() => null)
  if (!current) return NextResponse.json({ error: 'Voice not found' }, { status: 404 })
  if (current.status !== 'registering') {
    return NextResponse.json({ voice: await safe(service, current) })
  }
  if (queried.status === 'ok' && current.provider_status === 'ok') return commitReady(service, current)
  if (queried.status === 'rejected' && current.provider_status === 'rejected') {
    return releaseRejected(service, current, false)
  }
  return NextResponse.json({ voice: await safe(service, current) })
}
