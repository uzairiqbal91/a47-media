import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * ENG-534 — the seam the 70/30 clip reel is made through.
 *
 * ── Why a seam and not a direct import ──
 * The compositor is ENG-535 (PR #807, branch `andreteow01/eng-535-clip-reel-compositor`) and is not
 * on `main` at the time this unit was written. Importing a module that does not exist breaks the
 * build; importing it through a computed specifier breaks it differently (webpack turns
 * `import(variable)` into a context module and vite resolves a literal one at TRANSFORM time, so a
 * missing file fails a whole test file's collection rather than returning "absent"). Neither is a
 * seam; both are a way to be surprised at deploy time.
 *
 * So the runner is an ordinary injected function with ONE default, and the default is honest about
 * what is deployed. When #807 lands, {@link resolveClipReelRunner} changes to call the real module —
 * the wiring instructions and the exact `makeClipReel` signature are written out below — and
 * nothing else in this folder moves.
 *
 * ── Why "not deployed" is not a failure ──
 * Andre's rule for a clip that cannot be used is to FALL BACK to a carousel, record the swap, and
 * tell the client — never to drop the piece. "The compositor is not deployed yet" is exactly that
 * case, so every `clip_reel` pick still gets made today, as a carousel, with the card and the
 * notification saying why. That is the same path a licence refusal or a failed download takes, so
 * the fallback is exercised in production from day one rather than sitting untested until #807
 * merges.
 */

/** Where in the compositor a failure happened. #807's own `ClipReelStage`, plus one of ours. */
export type ClipReelFailureStage =
  | 'licence'
  | 'download'
  | 'still'
  | 'compose'
  | 'store'
  | 'record'
  /** OURS: no compositor is deployed in this build. Never returned once #807 has merged. */
  | 'unavailable'

export interface ClipReelRequest {
  service: SupabaseClient
  workspaceId: string
  /** The routine's `owner_user_id` — the publisher and credit account the reel is booked to. */
  ownerUserId: string
  headline: string
  /** The post caption. The reel's own copy; the sources ride the caption at publish time. */
  caption: string
  /** `daily_plan_items.sources`, raw jsonb. NEVER the clip permalink — those are news sources. */
  sources: unknown
  /** `daily_plan_items.material.footage`, raw jsonb. Only `fetched`/`supplied` may be composited. */
  footage: unknown
  /** `editorial_routines.cleared_footage_accounts`, raw jsonb. An account not on it is never used. */
  clearedAccounts: unknown
  planItemId: string
}

export type ClipReelOutcome =
  | { ok: true; contentOutputId: string; videoUrl: string; durationSeconds: number }
  | {
      ok: false
      stage: ClipReelFailureStage
      /** Plain language. It reaches the client verbatim inside the fallback sentence. */
      reason: string
      /** A transient failure; nothing durable was destroyed and a retry is safe. */
      retryable?: boolean
    }

export type ClipReelRunner = (request: ClipReelRequest) => Promise<ClipReelOutcome>

/**
 * The default runner while ENG-535 is unmerged.
 *
 * It refuses, in the client's own words, and the execution sweep turns that refusal into a recorded
 * `format_fallback` and a carousel — the same handling a real compositor failure gets.
 */
export const clipReelUnavailable: ClipReelRunner = async () => ({
  ok: false,
  stage: 'unavailable',
  reason: 'the clip compositor is not switched on yet',
})

/**
 * The one wiring point.
 *
 * ─────────────────────────────────────────────────────────────────────────────────────────────
 * TO WIRE ENG-535 (PR #807), replace the body of this function with:
 *
 *   return async (request) => {
 *     const [{ makeClipReel }, { resolveFootageForPick }] = await Promise.all([
 *       import('@/lib/clip-reel/make-clip-reel'),
 *       import('@/lib/clip-reel/fetch-instagram-clip'),
 *     ])
 *     const footage = await resolveFootageForPick({
 *       clearedAccounts: request.clearedAccounts as never,
 *       supplied: suppliedFrom(request.footage),        // material.footage clip_url / storage path
 *       postUrl: sourcePostUrlFrom(request.footage),
 *     })
 *     const result = await makeClipReel(request.service, {
 *       workspaceId: request.workspaceId,
 *       ownerUserId: request.ownerUserId,
 *       headline: request.headline,
 *       caption: request.caption,
 *       sources: request.sources as never,
 *       footage,
 *       planItemId: request.planItemId,
 *     })
 *     return result.ok
 *       ? { ok: true, contentOutputId: result.contentOutputId, videoUrl: result.videoUrl,
 *           durationSeconds: result.durationSeconds }
 *       : { ok: false, stage: result.stage, reason: result.reason, retryable: result.retryable }
 *   }
 *
 * `makeClipReel` on that branch is `(service, params) => MakeClipReelResult`, its failure shape is
 * `{ ok: false, stage, reason, retryable? }`, and it REFUSES a regulated workspace at
 * `stage: 'licence'` with a reason prefixed `regulated_video_unsupported:` — which this sweep
 * already handles as an ordinary fallback to a carousel.
 *
 * The dynamic imports above are deliberate and safe ONCE THE FILES EXIST: `makeClipReel` pulls in
 * `sharp`, `ffmpeg-static`, `node:child_process` and `node:fs`, so a STATIC import of it from
 * anything the tool registry can reach would break the workflow bundle.
 * ─────────────────────────────────────────────────────────────────────────────────────────────
 */
export function resolveClipReelRunner(): ClipReelRunner {
  return clipReelUnavailable
}
