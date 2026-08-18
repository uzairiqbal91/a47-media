import { NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { deleteDashScopeVoice, isDashScopeVoiceNotFound } from '@/lib/ai/dashscope-tts'
import { mapStudioClonedVoice, type StudioClonedVoiceServerRow } from '@/lib/ai/voice-clones'

const CLONE_BUCKET = 'voice-clone-samples'
const MAX_NAME_LENGTH = 100
const CLONE_SELECT = [
  'id', 'publisher_id', 'name', 'status', 'dashscope_voice_id', 'ref_audio_path',
  'sample_duration_seconds', 'credits_charged', 'credits_refunded', 'error_code', 'created_at',
].join(', ')

type CloneRow = StudioClonedVoiceServerRow & {
  publisher_id: string
  dashscope_voice_id: string | null
  ref_audio_path: string | null
}

function isStorageObjectNotFound(error: unknown): boolean {
  const value = error as { status?: number; statusCode?: number | string; code?: string }
  return value?.status === 404 || Number(value?.statusCode) === 404 || value?.code === 'not_found'
}

async function actor() {
  const auth = await createClient()
  const { data: { user }, error } = await auth.auth.getUser()
  return error ? null : user
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const user = await actor()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { id } = await params
  const body = await request.json().catch(() => null)
  const name = typeof body?.name === 'string' ? body.name.trim() : ''
  if (!name || name.length > MAX_NAME_LENGTH) {
    return NextResponse.json({ error: 'Voice name must be 1-100 characters' }, { status: 400 })
  }

  const service = await createServiceClient()
  const { data: owned, error: readError } = await service.from('cloned_voices').select(CLONE_SELECT)
    .eq('id', id).eq('publisher_id', user.id).maybeSingle()
  if (readError) {
    console.error(`[voices] rename lookup failed for clone ${id}:`, readError)
    return NextResponse.json({ error: 'Failed to rename voice' }, { status: 500 })
  }
  if (!owned) return NextResponse.json({ error: 'Voice not found' }, { status: 404 })

  const { data, error } = await service.from('cloned_voices')
    .update({ name, updated_at: new Date().toISOString() })
    .eq('id', id).eq('publisher_id', user.id).select(CLONE_SELECT).maybeSingle()
  if (error || !data) {
    console.error(`[voices] rename failed for clone ${id}:`, error)
    return NextResponse.json({ error: 'Failed to rename voice' }, { status: 500 })
  }
  return NextResponse.json({ voice: mapStudioClonedVoice(data as unknown as CloneRow, null) })
}

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const user = await actor()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { id } = await params
  const service = await createServiceClient()
  const { data, error: readError } = await service.from('cloned_voices').select(CLONE_SELECT)
    .eq('id', id).eq('publisher_id', user.id).maybeSingle()
  if (readError) {
    console.error(`[voices] delete lookup failed for clone ${id}:`, readError)
    return NextResponse.json({ error: 'Failed to delete voice' }, { status: 500 })
  }
  const voice = data as CloneRow | null
  if (!voice) return NextResponse.json({ error: 'Voice not found' }, { status: 404 })
  if (voice.status === 'registering') {
    return NextResponse.json({ error: 'Voice creation is still in progress' }, { status: 409 })
  }

  if (voice.status !== 'deleting') {
    const { data: claimed, error: claimError } = await service.from('cloned_voices')
      .update({ status: 'deleting', updated_at: new Date().toISOString() })
      .eq('id', id).eq('publisher_id', user.id).eq('status', voice.status)
      .select(CLONE_SELECT).maybeSingle()
    if (claimError || !claimed) {
      console.error(`[voices] delete claim failed for clone ${id}:`, claimError)
      return NextResponse.json({ error: 'Failed to start voice deletion' }, { status: 409 })
    }
    Object.assign(voice, claimed)
  }

  if (voice.dashscope_voice_id) {
    try {
      await deleteDashScopeVoice(voice.dashscope_voice_id)
    } catch (error) {
      if (!isDashScopeVoiceNotFound(error)) {
        console.error(`[voices] provider delete failed for clone ${id}:`, error)
        return NextResponse.json({ error: 'Voice cleanup is temporarily unavailable. Please retry.' }, { status: 502 })
      }
    }
  }
  if (voice.ref_audio_path) {
    if (!voice.ref_audio_path.startsWith(`${user.id}/`)) {
      console.error(`[voices] refusing unowned sample path for deleting clone ${id}`)
      return NextResponse.json({ error: 'Voice sample cleanup requires operator review.' }, { status: 502 })
    }
    const { error } = await service.storage.from(CLONE_BUCKET).remove([voice.ref_audio_path])
    if (error && !isStorageObjectNotFound(error)) {
      console.error(`[voices] sample delete failed for clone ${id}:`, error)
      return NextResponse.json({ error: 'Voice cleanup is temporarily unavailable. Please retry.' }, { status: 502 })
    }
  }

  const { error: deleteError } = await service.from('cloned_voices').delete()
    .eq('id', id).eq('publisher_id', user.id).eq('status', 'deleting')
  if (deleteError) {
    console.error(`[voices] row delete failed for clone ${id}:`, deleteError)
    return NextResponse.json({ error: 'Failed to delete voice' }, { status: 500 })
  }
  // brand_kits.cloned_voice_id is ON DELETE SET NULL, so this final row delete
  // atomically makes every workspace fall back to its stock voice.
  return NextResponse.json({ success: true })
}
