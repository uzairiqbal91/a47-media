/**
 * U11 (R14) — the ONE serializer of per-scene render truth, consumed by the status route, the assembly
 * route, and the agent's `get_video_assembly` executor. Key-set parity between what the UI polls and
 * what the model reads is BY CONSTRUCTION (the same pattern as `allowedCameraKeys`): both surfaces emit
 * this function's output, so they cannot drift.
 *
 * Reads the `runs.storyboard` jsonb — what stitch/retry act on (≤60s stale vs the gen rows) — and:
 *   - exposes an explicit `assemblyState` so the model never has to infer "partial_held" from
 *     `rendered` + failure counts;
 *   - preserves the reconciler's decision-grade `error` strings verbatim;
 *   - passes transient heal states (`submitted` within the reconcile grace, a just-requeued `queued`)
 *     through as the NON-terminal statuses they are — never presented as failed/terminal.
 */
import type { StoryboardSection } from './build-storyboard'
import type { PartialAcceptStamp } from './stitch'

/**
 * The explicit item-level state. `partial_held` is derived HERE and nowhere else: a `rendered` item
 * with ≥1 failed scene is held for the operator's retry/accept decision. `rendered` (no failures) is
 * the clean awaiting-stitch resting state — a real state of the machine (worker unconfigured, or a
 * stitch failure recovered by U8), distinct from `rendering`.
 */
export type AssemblyState = 'draft' | 'rendering' | 'rendered' | 'partial_held' | 'stitching' | 'completed' | 'failed'

export interface SceneStatusView {
  index: number
  sceneId?: string
  title: string
  duration: number
  renderStatus: string | null
  /** The reconciler's error string, verbatim — decision-grade ("insufficient credits" vs a provider moderation message). */
  error: string | null
  clipReady: boolean
  narrationReady: boolean
  clipUrl: string | null
  narrationUrl: string | null
}

export interface VideoStatusView {
  reviewStatus: string | null
  videoStatus: string | null
  videoStage: string | null
  assemblyState: AssemblyState
  counts: { completed: number; failed: number; pending: number }
  /** The durable accept-partial provenance (U9), when a partial was accepted. */
  partialAccept: PartialAcceptStamp | null
  scenes: SceneStatusView[]
}

export function deriveAssemblyState(params: {
  videoStatus: string | null
  failedCount: number
}): AssemblyState {
  switch (params.videoStatus) {
    case 'rendering':
      return 'rendering'
    case 'rendered':
      return params.failedCount > 0 ? 'partial_held' : 'rendered'
    case 'stitching':
      return 'stitching'
    case 'completed':
      return 'completed'
    case 'failed':
      return 'failed'
    default:
      // storyboarding / null / legacy — the pre-approval authoring state.
      return 'draft'
  }
}

export function serializeVideoStatus(params: {
  sections: StoryboardSection[]
  reviewStatus: string | null
  videoStatus: string | null
  videoStage: string | null
  partialAccept?: PartialAcceptStamp | null
}): VideoStatusView {
  const scenes: SceneStatusView[] = params.sections.map((s, index) => ({
    index,
    ...(s.scene_id ? { sceneId: s.scene_id } : {}),
    title: s.title,
    duration: s.duration,
    renderStatus: s.render_status ?? null,
    error: s.error ?? null,
    clipReady: Boolean(s.render_status === 'completed' && s.clip_url),
    narrationReady: Boolean(s.narration_url),
    clipUrl: s.clip_url ?? null,
    narrationUrl: s.narration_url ?? null,
  }))

  // `completed` = scenes that could actually be in a stitched video (completed AND clip present).
  // A completed-but-clipless scene counts as PENDING here — its permanent URL is still being
  // re-synced, so claiming it completed would overstate what a stitch can deliver.
  //
  // DELIBERATE divergence from accept-partial's partition (review F10, round 2): accept-partial
  // treats the SAME clipless-completed scene as DROPPED, because accept is a TERMINAL decision made
  // at one instant (it stitches only what has a clip right now). This serializer is a LIVE VIEW —
  // the scene is expected to heal (URL re-sync), so "pending" is the honest live status, not
  // "dropped". Same predicate, opposite bucket, because one is a commitment and one is a snapshot.
  const completed = scenes.filter((s) => s.clipReady).length
  const failed = scenes.filter((s) => s.renderStatus === 'failed').length
  const pending = scenes.length - completed - failed

  return {
    reviewStatus: params.reviewStatus,
    videoStatus: params.videoStatus,
    videoStage: params.videoStage,
    assemblyState: deriveAssemblyState({ videoStatus: params.videoStatus, failedCount: failed }),
    counts: { completed, failed, pending },
    partialAccept: params.partialAccept ?? null,
    scenes,
  }
}
