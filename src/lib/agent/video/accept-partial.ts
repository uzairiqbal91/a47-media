/**
 * U9 (R11/R12) — accept a PARTIAL multi-scene video (≥1 failed scene) and stitch it from the scenes
 * that completed, dropping the failed ones for good; and retry a stitch that failed after the U8
 * recovery rule returned the item to `rendered`.
 *
 * This is the ONE chokepoint both surfaces call — the workspace route (human in SmartAssembly) and
 * the agent tool `resolve_partial_video` — so the race rules live in exactly one place:
 *
 *   1. The per-content-output advisory lock (`agent-video-render:{id}`, the same scope every render/
 *      reconcile/watchdog path holds). Lock refused → 409 "render in progress" (the accept-during-retry
 *      case).
 *   2. Server-side re-verification UNDER the lock: `review_status='approved'`, `video_status='rendered'`,
 *      every scene settled, ≥1 completed clip — never trust the caller's view of the item.
 *   3. Provenance BEFORE the transition: `runs.metadata.agent_video.partialAccept` (droppedIndexes,
 *      acceptedBy, acceptedAt, via, agentTaskId) is stamped under the lock via `patchAgentVideoMeta`.
 *   4. CAS `rendered → stitching` — `triggerStitch`'s plain update is not enough for a user-facing
 *      accept; the CAS loser (double-click) is an idempotent no-op, not an error.
 *
 * The stitch dispatch itself reuses `postStitchJob` (completed-scenes-only payload). A dispatch failure
 * reverts to `rendered` with a retryable stage — the provenance stamp stays (consent was given), so a
 * later `retry_stitch` re-dispatches without asking again.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { withAdvisoryLock, hashLockKey } from '@/lib/api/advisory-lock'
import { AGENT_VIDEO_STORYBOARD_KIND } from '@/lib/agent/media-bridge'
import {
  patchAgentVideoMeta,
  postStitchJob,
  stampStitchJob,
  STITCH_FAILED_RETRYABLE_STAGE,
  type AgentVideoMeta,
  type PartialAcceptStamp,
} from './stitch'
import type { StoryboardSection } from './build-storyboard'

export type AcceptPartialMode = 'accept_partial' | 'retry_stitch'

export interface AcceptPartialActor {
  /** The human this accept is attributed to — route caller, or `agent_tasks.triggered_by`. */
  userId: string
  via: 'route' | 'agent'
  /** The agent task carrying the human instruction (required context when via='agent'). */
  agentTaskId?: string | null
}

export type AcceptPartialResult =
  | {
      ok: true
      /** True when a concurrent request already moved the item to `stitching` (idempotent no-op). */
      alreadyStitching?: boolean
      droppedIndexes: number[]
      completedCount: number
    }
  | { ok: false; status: 404 | 409 | 422 | 502; reason: string }

interface RunRow {
  id: string
  metadata: { agent_video?: AgentVideoMeta } | null
  storyboard: { sections?: StoryboardSection[] } | null
}

interface ContentOutputRow {
  id: string
  run_id: string
  content: { kind?: string } | null
  review_status: string | null
  video_status: string | null
  video_stage: string | null
  runs: RunRow | RunRow[] | null
}

function firstRun(co: ContentOutputRow): RunRow | null {
  return Array.isArray(co.runs) ? co.runs[0] ?? null : co.runs
}

/** A scene that is neither completed nor failed is still in flight — the item is not acceptable yet. */
function unsettled(s: StoryboardSection): boolean {
  return s.render_status !== 'completed' && s.render_status !== 'failed'
}

export async function acceptPartialAndStitch(params: {
  serviceClient: SupabaseClient
  workspaceId: string
  contentOutputId: string
  actor: AcceptPartialActor
  mode: AcceptPartialMode
}): Promise<AcceptPartialResult> {
  const { serviceClient, workspaceId, contentOutputId, actor, mode } = params

  const locked = await withAdvisoryLock(
    serviceClient,
    hashLockKey(`agent-video-render:${contentOutputId}`),
    async (): Promise<AcceptPartialResult> => {
      // Re-read FRESH under the lock — never trust the caller's view.
      const { data: coData } = await serviceClient
        .from('content_outputs')
        .select('id, run_id, content, review_status, video_status, video_stage, video_progress, runs!inner(id, metadata, storyboard)')
        .eq('id', contentOutputId)
        .eq('client_workspace_id', workspaceId)
        .eq('is_current', true)
        .maybeSingle()
      const co = coData as ContentOutputRow | null
      if (!co) return { ok: false, status: 404, reason: 'Video not found in this workspace' }
      if (co.content?.kind !== AGENT_VIDEO_STORYBOARD_KIND) {
        return { ok: false, status: 409, reason: 'This is not a multi-scene storyboard.' }
      }

      // The same server-side approval re-check the render path applies (R4 lineage).
      if (co.review_status !== 'approved') {
        return { ok: false, status: 409, reason: `not approved (review_status=${co.review_status ?? 'null'})` }
      }

      const status = co.video_status ?? ''
      if (status === 'stitching') {
        // A concurrent accept/reconcile already dispatched — idempotent from the caller's view.
        return { ok: true, alreadyStitching: true, droppedIndexes: [], completedCount: 0 }
      }
      if (status !== 'rendered') {
        return { ok: false, status: 409, reason: `not acceptable in state "${status || 'unknown'}"` }
      }

      const run = firstRun(co)
      const sections = run?.storyboard?.sections
      if (!run || !Array.isArray(sections) || sections.length === 0) {
        return { ok: false, status: 409, reason: 'no storyboard scenes' }
      }
      if (sections.some(unsettled)) {
        return { ok: false, status: 409, reason: 'scenes are still rendering — wait for them to settle' }
      }

      // Review F10 — the partition is based on WHAT WILL ACTUALLY BE STITCHED (postStitchJob sends
      // completed scenes WITH a clip URL): a completed-but-clipless scene will not be in the final
      // video, so it belongs in droppedIndexes — the provenance and the user-facing message must
      // never claim a scene that silently vanished.
      const stitched = sections.filter((s) => s.render_status === 'completed' && s.clip_url)
      const droppedIndexes = sections
        .map((s, i) => (s.render_status === 'completed' && s.clip_url ? -1 : i))
        .filter((i) => i >= 0)
      const completedCount = stitched.length
      if (completedCount === 0) {
        return { ok: false, status: 409, reason: 'no completed scenes to stitch' }
      }

      if (mode === 'accept_partial') {
        if (droppedIndexes.length === 0) {
          return {
            ok: false,
            status: 409,
            reason:
              co.video_stage === STITCH_FAILED_RETRYABLE_STAGE
                ? 'nothing to accept — no failed scenes; use retry_stitch'
                : 'nothing to accept — no failed scenes',
          }
        }
        // Provenance BEFORE the transition, under the lock (R12). The stamp is the durable record that
        // a human chose to drop these scenes for good. An explicit accept also resets the
        // auto-redispatch budget (R2-F6) — fresh consent, fresh cap.
        const stamp: PartialAcceptStamp = {
          droppedIndexes,
          acceptedBy: actor.userId,
          acceptedAt: new Date().toISOString(),
          via: actor.via,
          ...(actor.via === 'agent' ? { agentTaskId: actor.agentTaskId ?? null } : {}),
        }
        await patchAgentVideoMeta(serviceClient, run.id, {
          partialAccept: stamp,
          stitchStartedAt: new Date().toISOString(),
          stitchRedispatchCount: null,
        })
      } else {
        // retry_stitch: re-dispatch only, allowed whenever ≥1 clip-ready scene exists (R2-F8 — a
        // clipless-completed scene must not 409 the retry; the zero-stitchable case already 409'd
        // above). No provenance is stamped here — it is a re-dispatch, not a new drop decision; the
        // response's droppedIndexes tells the caller exactly what will not be in the video. The
        // explicit human retry also resets the auto-redispatch budget (R2-F6).
        await patchAgentVideoMeta(serviceClient, run.id, {
          stitchStartedAt: new Date().toISOString(),
          stitchRedispatchCount: null,
        })
      }

      // CAS `rendered → stitching`. The loser of a double-click matches zero rows → idempotent no-op.
      const priorProgress = (co as { video_progress?: number | null }).video_progress ?? null
      const { data: claimed } = await serviceClient
        .from('content_outputs')
        .update({ video_status: 'stitching', video_stage: 'stitching', video_progress: 90 })
        .eq('id', co.id)
        .eq('client_workspace_id', workspaceId)
        .eq('video_status', 'rendered')
        .select('id')
        .maybeSingle()
      if (!claimed) {
        return { ok: true, alreadyStitching: true, droppedIndexes, completedCount }
      }
      // Same stamp-time identity reset every stitching-writer performs (U12/F4): clear any stale
      // heartbeat and mint this dispatch's job id, so a zombie worker on a superseded job can never
      // beat/complete this one. R2-F5: a REAL stamp failure (not the pre-DDL missing column) must
      // not dispatch unfenced — treat it exactly like a dispatch failure (CAS'd revert below).
      const jobId = crypto.randomUUID()
      const stamp = await stampStitchJob(serviceClient, co.id, jobId)
      if (stamp === 'failed') {
        await serviceClient
          .from('content_outputs')
          .update({ video_status: 'rendered', video_stage: STITCH_FAILED_RETRYABLE_STAGE, video_progress: priorProgress })
          .eq('id', co.id)
          .eq('client_workspace_id', workspaceId)
          .eq('video_status', 'stitching')
        return { ok: false, status: 502, reason: 'stitch identity stamp failed — try again' }
      }

      const aspectRatio = run.metadata?.agent_video?.aspectRatio ?? '9:16'
      const posted = await postStitchJob({ serviceClient, workspaceId, runId: run.id, contentOutputId: co.id, aspectRatio, sections, stitchJobId: stamp === 'stamped' ? jobId : null })
      if (!posted.triggered) {
        // Revert to the retryable resting state, restoring the pre-claim progress (leaving 90 would
        // show a near-done bar on an item that is not stitching). The provenance stamp stays —
        // consent was given; a later retry_stitch re-dispatches without asking again.
        await serviceClient
          .from('content_outputs')
          .update({ video_status: 'rendered', video_stage: STITCH_FAILED_RETRYABLE_STAGE, video_progress: priorProgress })
          .eq('id', co.id)
          .eq('client_workspace_id', workspaceId)
          .eq('video_status', 'stitching')
        return { ok: false, status: posted.permanent ? 422 : 502, reason: posted.reason ?? 'stitch worker unavailable' }
      }

      return { ok: true, droppedIndexes, completedCount }
    },
  )

  if (!locked.acquired) {
    // The accept-during-retry case: renderApprovedScenes (or the watchdog) holds the item.
    return { ok: false, status: 409, reason: 'a render is in progress for this video — try again shortly' }
  }
  return locked.result
}
