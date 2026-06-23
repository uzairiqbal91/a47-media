import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { pollAvatarStatus } from '@/lib/ai/heygen-avatar-provider'
import { refundAvatarCredits } from '@/lib/credits/refund-avatar-credits'

export const maxDuration = 30

const POLL_DEBOUNCE_S = 10
// HeyGen's own max render is ~30 min; give renders 35 min before declaring stale.
const RENDER_TIMEOUT_MS = 35 * 60 * 1000

// GET /api/ai-avatars/[id] — poll status; serve HeyGen CDN URL on completion (reupload is Phase 3)
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const serviceClient = await createServiceClient()
  const { data: row, error } = await serviceClient
    .from('ai_avatar_generations')
    .select('*')
    .eq('id', id)
    .eq('publisher_id', user.id)
    .maybeSingle()
  if (error || !row) return NextResponse.json({ error: 'Not found' }, { status: 404 })

  // Terminal — return as-is
  if (['completed', 'failed', 'cancelled'].includes(row.status)) {
    return NextResponse.json(row)
  }

  // Not yet submitted (pending, no task) — nothing to poll
  if (!row.external_task_id) return NextResponse.json(row)

  // Render-age stale timeout (uses processing_started_at, not created_at)
  if (row.status === 'processing' && row.processing_started_at) {
    const age = Date.now() - new Date(row.processing_started_at).getTime()
    if (age > RENDER_TIMEOUT_MS) {
      // CAS so a concurrent poll/cron that just completed the render isn't overwritten;
      // only refund if THIS request actually claimed the processing→failed transition.
      const { data: timedOut } = await serviceClient.from('ai_avatar_generations')
        .update({ status: 'failed', error_code: 'timeout', error_message: 'Render timed out' })
        .eq('id', row.id).eq('status', 'processing')
        .select('id').maybeSingle()
      if (timedOut) {
        await refundAvatarCredits(serviceClient, row.id, user.id, row.credits_charged, 'render timed out')
        return NextResponse.json({ ...row, status: 'failed' })
      }
      const { data: fresh } = await serviceClient.from('ai_avatar_generations')
        .select('*').eq('id', row.id).maybeSingle()
      return NextResponse.json(fresh ?? row)
    }
  }

  // Debounce concurrent/multi-tab polls
  const secondsSinceUpdate = (Date.now() - new Date(row.updated_at).getTime()) / 1000
  if (secondsSinceUpdate < POLL_DEBOUNCE_S) return NextResponse.json(row)

  // Touch updated_at to debounce
  await serviceClient.from('ai_avatar_generations')
    .update({ updated_at: new Date().toISOString() })
    .eq('id', row.id).eq('status', 'processing')

  try {
    const result = await pollAvatarStatus(row.external_task_id)

    if (result.status === 'completed' && result.videoUrl) {
      // CAS: claim processing → completed (one winner among concurrent polls).
      // final_duration_sec is INTEGER — HeyGen returns a float (e.g. 2.6), so round it
      // or the UPDATE errors and the completion never persists.
      const { data: claimed, error: upErr } = await serviceClient
        .from('ai_avatar_generations')
        .update({
          status: 'completed',
          video_url: result.videoUrl,
          thumbnail_url: result.thumbnailUrl ?? row.thumbnail_url, // keep preset poster if HeyGen gives none
          final_duration_sec: result.durationSec != null ? Math.round(result.durationSec) : null,
          completed_via: 'poll',
          completed_at: new Date().toISOString(),
          reupload_status: 'pending', // cron reuploads to Supabase before the 7-day CDN URL expires
        })
        .eq('id', row.id)
        .eq('status', 'processing')
        .select('*')
        .maybeSingle()

      if (upErr) {
        // Don't lie to the client — leave the row processing so the next poll retries.
        console.error('[ai-avatars] completion update failed for', row.id, upErr.message)
        return NextResponse.json(row)
      }
      if (claimed) return NextResponse.json(claimed)
      // Lost the CAS race (webhook/another poll won) — return the freshest row.
      const { data: fresh } = await serviceClient
        .from('ai_avatar_generations')
        .select('*')
        .eq('id', row.id)
        .maybeSingle()
      return NextResponse.json(fresh ?? row)
    }

    if (result.status === 'failed') {
      const msg = result.errorMessage || 'HeyGen render failed'
      await serviceClient.from('ai_avatar_generations')
        .update({ status: 'failed', error_code: 'provider', error_message: msg })
        .eq('id', row.id).eq('status', 'processing')
      // Refund reason → credit_transactions.description: keep it a fixed category, not the
      // raw provider message (the full message is retained on the row's error_message).
      await refundAvatarCredits(serviceClient, row.id, user.id, row.credits_charged, 'render failed')
      return NextResponse.json({ ...row, status: 'failed' })
    }

    // waiting / processing / unknown — keep polling
    return NextResponse.json(row)
  } catch (err) {
    console.error('[ai-avatars] poll error for', row.id, err instanceof Error ? err.message : err)
    return NextResponse.json(row)
  }
}

// DELETE /api/ai-avatars/[id] — cancel (refund) if in-progress, else remove
export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const serviceClient = await createServiceClient()
  const { data: row, error } = await serviceClient
    .from('ai_avatar_generations')
    .select('id, status, credits_charged, avatar_source, portrait_url, storage_path')
    .eq('id', id)
    .eq('publisher_id', user.id)
    .maybeSingle()
  if (error || !row) return NextResponse.json({ error: 'Not found' }, { status: 404 })

  if (['pending', 'processing', 'downloading'].includes(row.status)) {
    // CAS on the observed status: if a concurrent poll/cron completed (or failed) the row
    // between our SELECT and here, do NOT clobber it to 'cancelled' and do NOT refund a
    // render the user actually received.
    const { data: cancelled } = await serviceClient.from('ai_avatar_generations')
      .update({ status: 'cancelled' })
      .eq('id', row.id)
      .eq('status', row.status)
      .select('id').maybeSingle()
    if (cancelled) {
      await refundAvatarCredits(serviceClient, row.id, user.id, row.credits_charged, 'cancelled by user')
      return NextResponse.json({ success: true })
    }
    const { data: fresh } = await serviceClient.from('ai_avatar_generations')
      .select('*').eq('id', row.id).maybeSingle()
    return NextResponse.json(fresh ?? { success: true })
  }

  // Clean up stored files best-effort, each in its own bucket.
  // Public ai_avatars: generated portrait (full URL) + reuploaded video (bare storage_path).
  const publicPaths: string[] = []
  if (row.avatar_source === 'generated' && typeof row.portrait_url === 'string' && row.portrait_url.includes('/ai_avatars/')) {
    const p = row.portrait_url.split('/ai_avatars/')[1]
    if (p) publicPaths.push(p)
  }
  if (typeof row.storage_path === 'string' && row.storage_path) {
    publicPaths.push(row.storage_path)
  }
  if (publicPaths.length) {
    await serviceClient.storage.from('ai_avatars').remove(publicPaths).catch(() => {})
  }
  // Private ai_avatar_uploads: the user's source photo (bare path in portrait_url).
  if (row.avatar_source === 'upload' && typeof row.portrait_url === 'string' && row.portrait_url) {
    await serviceClient.storage.from('ai_avatar_uploads').remove([row.portrait_url]).catch(() => {})
  }

  await serviceClient.from('ai_avatar_generations')
    .delete()
    .eq('id', row.id)
    .eq('publisher_id', user.id)

  return NextResponse.json({ success: true })
}
