/**
 * Pure status resolution for paper_explainer reels — the counterpart to `resolveReelStatus`
 * (UGC ugc_ad/faceless) for the paper cutsheet shape (cuts, not A/B-roll segments).
 *
 * Extracted from the inline `paperStatusResponse` in `GET /api/reels/[id]` so BOTH the poll route
 * AND the reels-drain cron drive a paper reel to terminal through the SAME logic (a closed tab
 * would otherwise never resolve — the terminal CAS only runs when something evaluates this). Pure:
 * the caller does the I/O (fetch clip rows, CAS-persist the terminal transition) around it.
 */
import type { PaperCutSheet } from '@/lib/ai/reel/paper-cutsheet'

/** The clip-row fields the paper resolver reads (from `ai_video_generations`). */
export interface PaperClipRow {
  id: string
  status: string
  reupload_status: string | null
  video_url: string | null
}

/** Per-seedance-cut terminal state for the contact-sheet UI. */
export interface PaperClipState {
  cutId: string
  state: 'ready' | 'pending' | 'failed'
  url: string | null
}

export interface ResolvePaperStatusInput {
  /** the reel's stored cutsheet (`reel_spec`) — null if not yet derived */
  cutSheet: PaperCutSheet | null
  /** the ai_video_generations rows fetched for the seedance clip ids (any order) */
  clipRows: PaperClipRow[]
  /** the reel row's current status */
  reelStatus: string
}

export interface ResolvedPaperStatus {
  /** per-seedance-cut state (for the UI) */
  clips: PaperClipState[]
  /**
   * True when the reel should be CAS-claimed `ready` (past approval — stills present + status
   * `generating_assets` — and no seedance clip is still pending). The caller runs the CAS gated
   * on `status='generating_assets'`, so a false positive can't fire off the wrong base status.
   */
  readyToResolve: boolean
}

/**
 * Decide a paper reel's clip states + whether it is ready, from its cutsheet + clip rows.
 *
 * Post-approve (`generating_assets`) means `generatePaperClips` already ran, so every seedance cut
 * that was going to get a clip has a `clipGenerationId`. A cut still lacking one here never
 * submitted a clip (its still failed, or the clip submit failed) — that is TERMINAL (handover
 * falls back to the still), NOT pending; treating it as pending would keep the reel from ever
 * reaching `ready`. Pre-approve, a clip-less seedance cut simply hasn't started → pending (the
 * ready gate is off anyway).
 */
export function resolvePaperStatus(input: ResolvePaperStatusInput): ResolvedPaperStatus {
  const { cutSheet, clipRows, reelStatus } = input
  const cuts = cutSheet?.cuts ?? []
  const rowById = new Map(clipRows.map((r) => [r.id, r]))
  const isPostApprovePhase = reelStatus === 'generating_assets'

  const clips: PaperClipState[] = cuts
    .filter((c) => c.tier === 'seedance')
    .map((c) => {
      const row = c.clipGenerationId ? rowById.get(c.clipGenerationId) : undefined
      const state: 'ready' | 'pending' | 'failed' = !c.clipGenerationId
        ? (isPostApprovePhase ? 'failed' : 'pending')
        : !row ? 'pending'
        : (row.status === 'failed' || row.status === 'cancelled') ? 'failed'
        : (row.status === 'completed' && row.reupload_status === 'completed') ? 'ready'
        : 'pending'
      return { cutId: c.id, state, url: state === 'ready' ? (row?.video_url ?? null) : null }
    })

  const postApprove = isPostApprovePhase && cuts.some((c) => !!c.stillUrl)
  const anyPending = clips.some((c) => c.state === 'pending')
  return { clips, readyToResolve: postApprove && !anyPending }
}
