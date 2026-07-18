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
import { AGENT_VIDEO_STORYBOARD_KIND } from '@/lib/agent/media-bridge'
import { withAdvisoryLock, hashLockKey } from '@/lib/api/advisory-lock'

export interface TriggerStitchResult {
  triggered: boolean
  reason?: string
}

/**
 * #380 — how long an item may sit at `video_status='stitching'` before the drain watchdog treats it as
 * stranded (a worker restart between accepting the job and PATCHing `completed`) and reverts it to
 * `rendering` so the reconcile leg re-triggers the stitch. Must exceed the worker's max single-job time.
 */
export const STITCH_STALE_MS = 10 * 60 * 1000

interface AgentVideoMeta {
  aspectRatio?: string | null
  visualStyle?: string | null
  stitchStartedAt?: string | null
}

/**
 * Merge a patch into `runs.metadata.agent_video` WITHOUT clobbering sibling keys (`aspectRatio`/
 * `visualStyle`). Read-modify-write is safe ONLY under the per-content-output advisory lock
 * (`agent-video-render:{contentOutputId}`) — triggerStitch is called from reconcileAgentVideoScenes
 * (which holds it) and reclaimStalledStitches takes it per row itself; a run is 1:1 with its content
 * output. Best-effort — a metadata write failure must not fail the stitch itself (it only affects the
 * staleness watchdog) — but it IS logged: a silently-unstamped stitch is invisible to the watchdog.
 */
async function patchAgentVideoMeta(serviceClient: SupabaseClient, runId: string, patch: Partial<AgentVideoMeta>): Promise<void> {
  const { data, error: readError } = await serviceClient.from('runs').select('metadata').eq('id', runId).maybeSingle()
  if (readError) {
    console.error(`[stitch] agent_video meta read failed for run ${runId}:`, readError.message)
    return
  }
  const metadata = ((data as { metadata?: Record<string, unknown> } | null)?.metadata ?? {}) as Record<string, unknown>
  const agentVideo = (metadata.agent_video ?? {}) as AgentVideoMeta
  const nextMeta = { ...metadata, agent_video: { ...agentVideo, ...patch } }
  const { error: writeError } = await serviceClient.from('runs').update({ metadata: nextMeta }).eq('id', runId)
  if (writeError) console.error(`[stitch] agent_video meta write failed for run ${runId}:`, writeError.message)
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
  /** The run this content output belongs to — the stitch-start timestamp is stamped on its metadata. */
  runId: string
  sections: StoryboardSection[]
  aspectRatio: string
}): Promise<TriggerStitchResult> {
  const { serviceClient, workspaceId, contentOutputId, runId, sections, aspectRatio } = params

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
  // reconciles `rendering` items, so `stitching` takes it out of scope). Stamp the stitch-start time on
  // the run metadata (#380) so the watchdog can detect a worker that restarted mid-job — content_outputs
  // has no updated_at, and runs.metadata.agent_video already carries aspectRatio/visualStyle (merged, not
  // clobbered).
  await patchAgentVideoMeta(serviceClient, runId, { stitchStartedAt: new Date().toISOString() })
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

interface StitchingRun {
  id: string
  metadata: { agent_video?: AgentVideoMeta } | null
}
interface StitchingRow {
  id: string
  run_id: string
  client_workspace_id: string | null
  runs: StitchingRun | StitchingRun[] | null
}
function firstStitchingRun(r: StitchingRow): StitchingRun | null {
  return Array.isArray(r.runs) ? r.runs[0] ?? null : r.runs
}

export interface ReclaimStalledStitchesResult {
  reverted: number
}

/**
 * #380 — staleness watchdog. Finds agent-video items stuck at `video_status='stitching'` whose
 * `runs.metadata.agent_video.stitchStartedAt` is older than {@link STITCH_STALE_MS} (a worker restart
 * between accepting the job and PATCHing `completed`) and reverts them to `rendering` so the reconcile
 * leg re-triggers the stitch next tick. The stale `stitchStartedAt` is cleared on revert so a re-stitch
 * stamps a fresh one (no immediate re-flap). Only agent-video storyboards are touched — Story Studio and
 * other `stitching` kinds are out of scope. Per-item isolation: one failure never aborts the sweep.
 */
export async function reclaimStalledStitches(serviceClient: SupabaseClient, limit = 20): Promise<ReclaimStalledStitchesResult> {
  const { data, error } = await serviceClient
    .from('content_outputs')
    .select('id, run_id, client_workspace_id, runs!inner(id, metadata)')
    .eq('video_status', 'stitching')
    .eq('content->>kind', AGENT_VIDEO_STORYBOARD_KIND)
    .eq('is_current', true)
    .limit(limit)
  if (error) {
    console.error('[reclaimStalledStitches] query failed:', error.message)
    return { reverted: 0 }
  }

  const cutoff = Date.now() - STITCH_STALE_MS
  let reverted = 0
  for (const row of (data ?? []) as StitchingRow[]) {
    const run = firstStitchingRun(row)
    const startedAt = run?.metadata?.agent_video?.stitchStartedAt
    const startedMs = startedAt ? Date.parse(startedAt) : NaN
    // Require a timestamp older than the window. A missing/unparseable timestamp is left alone (we can't
    // bound its age); a fresh one is a still-running worker.
    if (Number.isNaN(startedMs) || startedMs > cutoff) continue

    try {
      // Take the SAME per-content-output lock the render/reconcile paths hold — this is what makes the
      // revert + meta-clear atomic against a concurrent reconcile re-triggering the stitch (an unlocked
      // clear could null a FRESH stamp the re-stitch just wrote, leaving a live stitch the watchdog can
      // never reclaim). Contended → skip; someone is actively working the item.
      const locked = await withAdvisoryLock(serviceClient, hashLockKey(`agent-video-render:${row.id}`), async () => {
        const { data: claimed } = await serviceClient
          .from('content_outputs')
          .update({ video_status: 'rendering', video_stage: 'stitch stalled — retrying' })
          .eq('id', row.id)
          .eq('video_status', 'stitching') // CAS: don't fight a worker that just completed it
          .select('id')
          .maybeSingle()
        if (!claimed) return false // worker finished (or another sweep won) — nothing reverted
        if (run) await patchAgentVideoMeta(serviceClient, run.id, { stitchStartedAt: null })
        return true
      })
      if (locked.acquired && locked.result === true) reverted++
    } catch (err) {
      console.error(`[reclaimStalledStitches] revert failed for ${row.id}:`, err instanceof Error ? err.message : err)
    }
  }
  return { reverted }
}
