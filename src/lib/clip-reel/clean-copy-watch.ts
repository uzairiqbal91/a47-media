/**
 * ENG-1617 — a clean copy that can REPLACE a clip: found (`findCleanCopy`), checked as a usable clip
 * (length, sound, frame), and watched for its own trim and clutter. Shared by the morning's watch
 * (`vetCandidate`) and every chat-made clip (`watchClip`: chat reels, roundups, styled videos).
 *
 * The copy may still carry something the frame comparison missed: it is planned like any clip, and
 * offered only when its own clean-up costs it no more than the original's (review: captions alone
 * start a hunt, and a clip used whole must not become a cropped copy), and never a drop.
 */
import { probeMedia } from './compose-seventy-thirty'
import { cleanUpCost, findCleanCopy, planAroundClutter, type CleanCopy, type CleanPlan, type FindCleanCopyParams } from './clean-copy'
import { REEL_MAX_SOURCE_SECONDS, REEL_MIN_SOURCE_SECONDS, watchReel, type ReelWatchResult } from './reel-watch'

/** Re-watching a clean copy for its own trim needs this much. */
export const REWATCH_NEEDS_MS = 60_000

export interface WatchedCleanCopy {
  copy: CleanCopy
  probed: { durationSeconds: number; width: number; height: number }
  window: ReelWatchResult['window']
  analysis: NonNullable<ReelWatchResult['analysis']>
  /** The copy's own clean-up: never a drop. */
  plan: Exclude<CleanPlan, { kind: 'drop' }>
}

export async function findAndWatchCleanCopy(params: FindCleanCopyParams & {
  /** The original's own clean-up, without a copy. */
  originalPlan: CleanPlan
  watch?: typeof watchReel
}): Promise<WatchedCleanCopy | null> {
  const copy = await findCleanCopy(params).catch(() => null)
  await params.onCost?.()
  if (!copy) return null
  const probed = await (params.probe ?? probeMedia)(copy.path).catch(() => null)
  // A copy outside the reel's length rules would only be skipped when the reel is made.
  if (!probed?.durationSeconds || !probed.width || !probed.height || !probed.hasAudio) return null
  if (probed.durationSeconds < REEL_MIN_SOURCE_SECONDS || probed.durationSeconds > REEL_MAX_SOURCE_SECONDS) return null
  if (params.timeLeft() < REWATCH_NEEDS_MS) return null
  const watched = await (params.watch ?? watchReel)({
    service: params.service,
    workspaceId: params.workspaceId,
    actorUserId: params.actorUserId,
    link: params.link,
    videoPath: copy.path,
    durationSeconds: probed.durationSeconds,
    bytes: copy.bytes,
    account: copy.account,
    platform: copy.platform,
    caption: copy.caption,
    attemptTimeoutMs: () => Math.min(90_000, params.timeLeft() - 20_000),
    mayRetry: () => false,
    cleanEdgesBudgetMs: () => Math.min(30_000, params.timeLeft() - 40_000),
  })
  params.costRefs.push(...watched.costRefs)
  await params.onCost?.()
  if (!watched.analysis) return null
  const plan = planAroundClutter(watched.analysis.clutter ?? [], watched.analysis.keepClear, watched.window, probed.durationSeconds)
  if (plan.kind === 'drop' || cleanUpCost(plan) > Math.min(cleanUpCost(params.originalPlan), cleanUpCost({ kind: 'crop' }))) return null
  return { copy, probed: { durationSeconds: probed.durationSeconds, width: probed.width, height: probed.height }, window: watched.window, analysis: watched.analysis, plan }
}
