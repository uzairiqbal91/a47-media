import { createClient } from '@/lib/supabase/server'
import { NextResponse } from 'next/server'
import { deleteDashScopeVoice } from '@/lib/ai/dashscope-tts'

/**
 * DELETE /api/voices/[id] — Delete a cloned voice + DashScope registration + storage file
 * The brand_kits.cloned_voice_id FK has ON DELETE SET NULL, so it auto-unlinks.
 */
export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  // Fetch the voice (verify ownership via RLS)
  const { data: voice, error: fetchError } = await supabase
    .from('cloned_voices')
    .select('*')
    .eq('id', id)
    .eq('publisher_id', user.id)
    .single()

  if (fetchError || !voice) {
    return NextResponse.json({ error: 'Voice not found' }, { status: 404 })
  }

  // Delete from DashScope (best effort — don't block on failure)
  if (voice.dashscope_voice_id) {
    try {
      await deleteDashScopeVoice(voice.dashscope_voice_id)
    } catch (err) {
      console.error('[voices] DashScope delete error (non-fatal):', err)
    }
  }

  // Delete audio file from storage (best effort)
  if (voice.ref_audio_path) {
    const { error: storageError } = await supabase.storage
      .from('voice-samples')
      .remove([voice.ref_audio_path])

    if (storageError) {
      console.error('[voices] Storage delete error (non-fatal):', storageError)
    }
  }

  // Delete DB row (cascades: brand_kits.cloned_voice_id → SET NULL)
  const { error: deleteError } = await supabase
    .from('cloned_voices')
    .delete()
    .eq('id', id)

  if (deleteError) {
    console.error('[voices] DELETE error:', deleteError)
    return NextResponse.json({ error: 'Failed to delete voice' }, { status: 500 })
  }

  return NextResponse.json({ success: true })
}
