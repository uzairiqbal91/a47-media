/**
 * AI Voice Studio — delete one generation (row + its stored audio).
 * Owner-scoped: another publisher's row reads as absent (404), never 403-leaked.
 */

import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { AI_VOICE_BUCKET } from '@/lib/ai/ai-voice-models'

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const supabase = await createClient()
    const { data: { user }, error: authError } = await supabase.auth.getUser()
    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const { id } = await params
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
      return NextResponse.json({ error: 'Invalid id' }, { status: 400 })
    }

    const serviceClient = await createServiceClient()
    const { data: row, error } = await serviceClient
      .from('ai_voice_generations')
      .select('id, publisher_id, storage_path')
      .eq('id', id)
      .maybeSingle()
    if (error) {
      console.error('[ai-voice] delete lookup failed:', error)
      return NextResponse.json({ error: 'Delete failed' }, { status: 500 })
    }
    // Absent and not-yours are indistinguishable on purpose.
    if (!row || row.publisher_id !== user.id) {
      return NextResponse.json({ error: 'Not found' }, { status: 404 })
    }

    // Storage first, best-effort — a stranded object is recoverable, a row
    // pointing at a deleted object is not.
    if (row.storage_path) {
      const { error: removeError } = await serviceClient.storage
        .from(AI_VOICE_BUCKET)
        .remove([row.storage_path])
      if (removeError) {
        console.error(`[ai-voice] storage remove failed for ${row.storage_path}:`, removeError)
      }
    }

    const { error: deleteError } = await serviceClient
      .from('ai_voice_generations')
      .delete()
      .eq('id', id)
      .eq('publisher_id', user.id)
    if (deleteError) {
      console.error('[ai-voice] row delete failed:', deleteError)
      return NextResponse.json({ error: 'Delete failed' }, { status: 500 })
    }

    return NextResponse.json({ ok: true })
  } catch (error) {
    console.error('[ai-voice] unhandled error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
