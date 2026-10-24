/**
 * ENG-1617 — a clean copy that can REPLACE a clip: found (`findCleanCopy`), checked as a usable clip
 * (length, sound, frame), and watched for its own trim and clutter. Shared by the morning's watch
 * (`vetCandidate`) and every chat-made clip (`watchClip`: chat reels, roundups, styled videos).
 *
 * The copy may still carry something the frame comparison missed: it is planned like any clip, and
 * offered only when its own clean-up costs it no more than the original's (review: captions alone
 * start a hunt, and a clip used whole must not become a cropped copy), and never a drop. A copy that
 * only loses its opening seconds counts as no costlier than a blur (Andre, 24 Oct).
 */
import { probeMedia } from './compose-seventy-thirty'
import { cleanUpCost, copyCleanUpCost, findCleanCopy, planAroundClutter, type CleanCopy, type CleanPlan, type FindCleanCopyParams } from './clean-copy'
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
  // ENG-1617 (berita ks, 24 Oct) — a clean copy found but not used says why on the hunt's record.
  const notUsed = (reason: string): null => {
    if (params.report) params.report.not_used = { post_url: copy.postUrl, reason }
    return null
  }
  const probed = await (params.probe ?? probeMedia)(copy.path).catch(() => null)
  // A copy outside the reel's length rules would only be skipped when the reel is made.
  if (!probed?.durationSeconds || !probed.width || !probed.height || !probed.hasAudio) return notUsed('its file could not be read, or it has no sound')
  if (probed.durationSeconds < REEL_MIN_SOURCE_SECONDS || probed.durationSeconds > REEL_MAX_SOURCE_SECONDS) return notUsed(`it is ${Math.round(probed.durationSeconds)} s long, outside what a reel is made from`)
  if (params.timeLeft() < REWATCH_NEEDS_MS) return notUsed('no time was left to watch it')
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
    // ENG-1617 (berita ks, 24 Oct) — one failed watch threw a clean copy away: a second try, with room for it.
    mayRetry: () => params.timeLeft() >= 2 * REWATCH_NEEDS_MS,
    cleanEdgesBudgetMs: () => Math.min(30_000, params.timeLeft() - 40_000),
  })
  params.costRefs.push(...watched.costRefs)
  await params.onCost?.()
  if (!watched.analysis) return notUsed(`watching it failed: ${watched.held ?? watched.error ?? 'no answer'}`)
  const plan = planAroundClutter(watched.analysis.clutter ?? [], watched.analysis.keepClear, watched.window, probed.durationSeconds)
  if (plan.kind === 'drop') return notUsed(plan.reason)
  if (copyCleanUpCost(plan, watched.window, watched.analysis) > Math.min(cleanUpCost(params.originalPlan), cleanUpCost({ kind: 'crop' }))) {
    return notUsed(`its own clean-up (${plan.kind}) costs it more than the original's (${params.originalPlan.kind})`)
  }
  return { copy, probed: { durationSeconds: probed.durationSeconds, width: probed.width, height: probed.height }, window: watched.window, analysis: watched.analysis, plan }
}
