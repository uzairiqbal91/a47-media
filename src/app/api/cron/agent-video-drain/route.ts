/**
 * Agent multi-scene video drain (U6) — resumes + completes approved storyboards OUTSIDE a request.
 *
 * The approve route renders the first couple of scenes inline; this cron:
 *   (a) RESUMES any still-`queued` scenes of an approved, rendering storyboard (closed tab / timed-out
 *       request), submitting a bounded batch per tick via `renderApprovedScenes`, and
 *   (b) RECONCILES already-submitted scenes against their generation rows, RE-SYNCING the denorm clip
 *       URL from the (permanent, post-reupload) generation `video_url` — the CDN-expiry re-sync rule —
 *       and flipping the item to `rendered` once every scene is done (awaiting the U7 stitch).
 *
 * AUTH: enforces `CRON_SECRET` (an unauthenticated reconcile endpoint that drives PAID renders +
 * reuploads is a work-amplification / DoS surface). Mirrors the `ai-video-reupload` cron gate.
 */

import { NextRequest, NextResponse } from 'next/server'
import { createServiceClient } from '@/lib/supabase/server'
import { AGENT_VIDEO_STORYBOARD_KIND } from '@/lib/agent/media-bridge'
import { renderApprovedScenes, reconcileAgentVideoScenes } from '@/lib/agent/video/render-scenes'
import { reclaimStalledStitches, recoverStitchFailures } from '@/lib/agent/video/stitch'
import { hasAgentVideoDrainWork } from '@/lib/agent/video/drain-idle'
import type { StoryAspectRatio, VisualStyle } from '@/types/story-studio'

// Keyframe generation is synchronous (GPT Image 2) → give the tick room. Bounded work per tick keeps
// it inside this window: ITEMS_PER_TICK items × SCENES_PER_RENDER_CALL scenes.
export const maxDuration = 300
export const dynamic = 'force-dynamic'

/** How many rendering storyboards to service per tick (each resumes a bounded scene batch). */
const ITEMS_PER_TICK = 2

interface RunMeta {
  id: string
  publisher_id: string
  metadata: { agent_video?: { aspectRatio?: string | null; visualStyle?: string | null; retryActor?: string | null } } | null
}
interface RenderingRow {
  id: string
  run_id: string
  client_workspace_id: string | null
  runs: RunMeta | RunMeta[] | null
}

function firstRun(r: RenderingRow): RunMeta | null {
  return Array.isArray(r.runs) ? r.runs[0] ?? null : r.runs
}

export async function GET(request: NextRequest) {
  const cronSecret = process.env.CRON_SECRET
  const authHeader = request.headers.get('authorization')
  if (!cronSecret || authHeader !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const serviceClient = await createServiceClient()

  if (!(await hasAgentVideoDrainWork(serviceClient))) {
    console.log('[agent-video-drain] skipped_idle')
    return NextResponse.json({
      processed: 0,
      stitchReverted: 0,
      stitchRecovered: 0,
      skipped_idle: true,
      items: [],
    })
  }

  // #380 — recover any storyboard stranded at `stitching` by a worker restart: revert it to `rendering`
  // so the reconcile leg below re-triggers the stitch. Runs before the main sweep and never throws.
  let stitchReverted = 0
  try {
    stitchReverted = (await reclaimStalledStitches(serviceClient)).reverted
  } catch (err) {
    console.error('[agent-video-drain] stitch watchdog failed:', err instanceof Error ? err.message : err)
  }

  // U8 (R13) — an item the WORKER failed at stitch, but that still has completed clips, is returned to
  // `rendered` with a retryable stage so the retry-stitch / accept-partial affordances can re-enter.
  // All-scenes-render-failed items stay `failed`. Never throws.
  let stitchRecovered = 0
  try {
    stitchRecovered = (await recoverStitchFailures(serviceClient)).recovered
  } catch (err) {
    console.error('[agent-video-drain] stitch-failure recovery failed:', err instanceof Error ? err.message : err)
  }

  // Pick up APPROVED agent storyboards that are still rendering — OR that were approved via the generic
  // feed review button and are still `storyboarding` (so a render always starts once approved).
  const { data, error } = await serviceClient
    .from('content_outputs')
    .select('id, run_id, client_workspace_id, runs!inner(id, publisher_id, metadata)')
    .in('video_status', ['storyboarding', 'rendering'])
    .eq('review_status', 'approved')
    .eq('content->>kind', AGENT_VIDEO_STORYBOARD_KIND)
    .not('client_workspace_id', 'is', null)
    .eq('is_current', true)
    .order('created_at', { ascending: true })
    .limit(ITEMS_PER_TICK)

  if (error) {
    return NextResponse.json({ error: 'query failed', detail: error.message }, { status: 500 })
  }

  const rows = (data ?? []) as RenderingRow[]
  const results: Array<Record<string, unknown>> = []

  for (const row of rows) {
    const run = firstRun(row)
    const workspaceId = row.client_workspace_id
    if (!run || !workspaceId) continue
    const meta = run.metadata?.agent_video
    const aspectRatio = (meta?.aspectRatio ?? '9:16') as StoryAspectRatio
    const visualStyle = (meta?.visualStyle ?? null) as VisualStyle | null

    // Isolate each item: one storyboard's render/reconcile throwing must not abort the batch or starve
    // the newer rows behind it (they'd never be serviced on this or — being oldest-first — later ticks).
    try {
      // Resume any still-queued scenes (bounded), then reconcile submitted ones + maybe flip to rendered.
      // R2-F2 — a retry instructed via the agent persists its billing actor (`retryActor`); resumed
      // batches bill THAT human, not the run owner. The narration voice is WORKSPACE-keyed (#343), so
      // it resolves identically no matter which human triggers or retries — no actor threading needed.
      const submit = await renderApprovedScenes({
        serviceClient,
        workspaceId,
        actorUserId: meta?.retryActor ?? run.publisher_id,
        contentOutputId: row.id,
        aspectRatio,
        visualStyle,
      })
      const reconcile = await reconcileAgentVideoScenes({
        serviceClient,
        workspaceId,
        contentOutputId: row.id,
        runId: row.run_id,
        aspectRatio,
      })

      results.push({ contentOutputId: row.id, submitted: submit.submitted ?? 0, reconciled: reconcile.reconciled, rendered: reconcile.rendered })
    } catch (err) {
      console.error(`[agent-video-drain] item ${row.id} failed:`, err instanceof Error ? err.message : err)
      results.push({ contentOutputId: row.id, error: err instanceof Error ? err.message : 'unknown' })
    }
  }

  return NextResponse.json({ processed: results.length, stitchReverted, stitchRecovered, items: results })
}
