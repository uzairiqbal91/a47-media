/**
 * AI Voice Studio — delete one generation (row + its stored audio).
 * Owner-scoped: another publisher's row reads as absent (404), never 403-leaked.
 */

import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { AI_VOICE_BUCKET } from '@/lib/ai/ai-voice-models'
import { forbidExternalUser } from '@/lib/workspace/mc-capability-gates'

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
    const externalDenial = await forbidExternalUser(user.id, 'own_account')
    if (externalDenial) return externalDenial

    const { id } = await params
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
      return NextResponse.json({ error: 'Invalid id' }, { status: 400 })
    }

    const serviceClient = await createServiceClient()
    const { data: row, error } = await serviceClient
      .from('ai_voice_generations')
      .select('id, publisher_id, storage_path, status')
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

    /**
     * An in-flight generation may NOT be deleted, and the reason is money.
     *
     * POST charges upfront and refunds from its own `catch`. That refund is made
     * idempotent by `refund_voice_credits`, whose guard flips `credits_refunded`
     * on THIS row — and returns the `-1` "already refunded" sentinel when it finds
     * no row to flip. Deleting a `pending`/`processing` row therefore does not
     * merely race the generation: it makes the finalize UPDATE fail, and then
     * converts that failure's refund into a sentinel the caller reads as benign.
     * The charge stays, silently, with no alert — a deleted row cannot even be
     * found by the stranded-row sweep.
     */
    if (row.status === 'pending' || row.status === 'processing') {
      return NextResponse.json(
        { error: 'That voiceover is still generating. Wait for it to finish before deleting it.' },
        { status: 409 }
      )
    }

    /**
     * Row first, object second — which is the order the previous comment here
     * argued for and the code did backwards.
     *
     * Removing the object first and then failing to delete the row leaves a row
     * pointing at nothing: the library renders a player for audio that 404s. The
     * other order leaves an orphaned object, which is invisible to the user and
     * reclaimable from storage. Only one of the two is user-visible damage.
     */
    const { error: deleteError } = await serviceClient
      .from('ai_voice_generations')
      .delete()
      .eq('id', id)
      .eq('publisher_id', user.id)
    if (deleteError) {
      console.error('[ai-voice] row delete failed:', deleteError)
      return NextResponse.json({ error: 'Delete failed' }, { status: 500 })
    }

    if (row.storage_path) {
      const { error: removeError } = await serviceClient.storage
        .from(AI_VOICE_BUCKET)
        .remove([row.storage_path])
      if (removeError) {
        console.error(`[ai-voice] storage remove failed for ${row.storage_path}:`, removeError)
      }
    }

    return NextResponse.json({ ok: true, success: true })
  } catch (error) {
    console.error('[ai-voice] unhandled error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
