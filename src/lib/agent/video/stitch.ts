/**
 * U7 — hand an approved, fully-rendered multi-scene video off to the server-side stitch worker (the
 * managed ffmpeg service) to combine into one 9:16 MP4. Called from the reconcile pass once every
 * approved scene has rendered to a permanent URL.
 *
 * The worker downloads the ordered clip + narration URLs, combines them (matching the local-handover
 * recipe), uploads the final MP4, and PATCHes `content_outputs.video_status='completed'` itself (the
 * feed polls that row — no callback endpoint needed). This module just marks the item `stitching` and
 * POSTs the job.
 *
 * BACKWARD-COMPATIBLE: if `VIDEO_STITCH_WORKER_URL`/`_SECRET` are unset (or the handoff fails), the item
 * is left `rendered` — the pre-U7 terminal state (awaiting the local-ffmpeg handover) — so shipping this
 * code before the worker is wired changes nothing. The worker URL is our OWN configured env (not
 * user-supplied), so the outbound POST is not an SSRF surface.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import type { StoryboardSection } from './build-storyboard'

export interface TriggerStitchResult {
  triggered: boolean
  reason?: string
}

/** Leave the item in the pre-U7 terminal state (scenes rendered; combine not done). */
async function markAwaitingStitch(serviceClient: SupabaseClient, workspaceId: string, contentOutputId: string): Promise<void> {
  await serviceClient
    .from('content_outputs')
    .update({ video_status: 'rendered', video_stage: 'awaiting stitch' })
    .eq('id', contentOutputId)
    .eq('client_workspace_id', workspaceId)
}

/**
 * Trigger the combine. Returns `{ triggered: true }` after the worker accepts the job (item →
 * `stitching`; the worker will flip it to `completed`). Returns `{ triggered: false, reason }` — leaving
 * the item `rendered` — when the worker is unconfigured, there are no completed scenes, or the handoff
 * fails. Never throws.
 */
export async function triggerStitch(params: {
  serviceClient: SupabaseClient
  workspaceId: string
  contentOutputId: string
  sections: StoryboardSection[]
  aspectRatio: string
}): Promise<TriggerStitchResult> {
  const { serviceClient, workspaceId, contentOutputId, sections, aspectRatio } = params

  const rawUrl = process.env.VIDEO_STITCH_WORKER_URL
  const secret = process.env.VIDEO_STITCH_WORKER_SECRET
  if (!rawUrl || !secret) return { triggered: false, reason: 'stitch worker not configured' }

  // Only completed scenes, in order, with their (permanent) clip + narration URLs. A failed scene is
  // skipped — the combined video is the scenes that rendered.
  const scenes = sections
    .filter((s) => s.render_status === 'completed' && s.clip_url)
    .map((s) => ({ clipUrl: s.clip_url as string, narrationUrl: s.narration_url ?? null }))
  if (scenes.length === 0) return { triggered: false, reason: 'no completed scenes to stitch' }

  // Mark `stitching` BEFORE the POST so a concurrent reconcile can't double-trigger (the cron only
  // reconciles `rendering` items, so `stitching` takes it out of scope).
  await serviceClient
    .from('content_outputs')
    .update({ video_status: 'stitching', video_stage: 'stitching', video_progress: 90 })
    .eq('id', contentOutputId)
    .eq('client_workspace_id', workspaceId)

  try {
    const res = await fetch(`${rawUrl.replace(/\/+$/, '')}/stitch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${secret}` },
      body: JSON.stringify({ contentOutputId, aspectRatio, scenes }),
    })
    if (!res.ok) {
      await markAwaitingStitch(serviceClient, workspaceId, contentOutputId)
      return { triggered: false, reason: `stitch worker returned ${res.status}` }
    }
    return { triggered: true }
  } catch (err) {
    await markAwaitingStitch(serviceClient, workspaceId, contentOutputId)
    return { triggered: false, reason: err instanceof Error ? err.message : 'stitch request failed' }
  }
}
