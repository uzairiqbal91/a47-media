/**
 * ENG-1182 (B1) — "make me a reel about this news", in chat. Two background steps on the chat reel's
 * own row (B0), each in its own server slot (ffmpeg cannot run in the workflow bundle):
 *
 *  1. FIND (here): search X, YouTube and TikTok for the story, X and YouTube watched first (ENG-1617),
 *     or take the link the operator pasted — the way an Instagram video is given, since no vendor
 *     finds recent Instagram videos by topic, ENG-1170;
 *     keep credible accounts off the never-repost list, then download and WATCH the best two with the
 *     brand-fit check (A1) and the clutter plan (A3). The best fit is kept on the row, credited to its
 *     original creator. Nothing fits: the row fails with the reason and the charge is refunded.
 *  2. MAKE (`prepareReel`, the morning's maker): the kept clip in the brand's reel style, the caption
 *     with the credit, the cover, the piece in this conversation — approved by a person (B0).
 *
 * Chat reels never count toward the morning's limits; the client's usage is charged once when the
 * tool starts (and refunded if no reel comes of it).
 */
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { SupabaseClient } from '@supabase/supabase-js'

import { MAX_SOURCE_VIDEO_BYTES } from '@/lib/agent/watch-video'
import { loadWorkspaceBeat } from '@/lib/agent/workspace-beat-loader'
import { loadBrandIdentity } from '@/lib/brand/brand-identity'
import { readGuidelineGuardrails } from '@/lib/editorial/morning-pack-loader'
import { loadNeverRepostKeys, neverRepostKey } from '@/lib/editorial/never-repost'
import { YOUTUBE_MIN_VIEWS, credibleTopUp, rankTopUps } from '@/lib/editorial/video-topup'
import { acquireSocialVideo, classifyReelSourceUrl } from '@/lib/ingest/social-post-media'
import { YOUTUBE_MOMENT_MIN_MS } from '@/lib/ingest/youtube-moment'
import { X_MOMENT_MIN_MS } from '@/lib/ingest/x-moment'
import { searchTopicVideos, type FoundVideo, type VideoSearchOperation } from '@/lib/ingest/video-search'
import { searchYouTubeClips, type YouTubeClip } from '@/lib/ingest/youtube-clips'
import type { WorkspaceChargeResult } from '@/lib/usage/workspace-billing'

import type { BrandFitBrief } from './brand-fit'
import { CLEAN_COPY_SLOT_BUDGET_MS, REPOST_SKIPPED_REASON, cleanCopyNote, creditedHandles, isRepost, planAroundClutter, planPatches, wantsCleanCopy, type CleanPlan, type ClutterPatch, type CopyHuntReport } from './clean-copy'
import { findAndWatchCleanCopy } from './clean-copy-watch'
import { probeMedia } from './compose-seventy-thirty'
import { apifyRef, keepSource, recordComposeCost } from './prepare-reel'
import { rebaseOntoCut, smallerCopyFrame, smallerCopySize } from './keep-source'
import { REEL_MAX_SOURCE_SECONDS, REEL_MAX_WINDOW_SECONDS, REEL_MIN_SECONDS, REEL_MIN_SOURCE_SECONDS, showsBurnedInWords, watchReel, type ReelCostRef, type TimedBand } from './reel-watch'
import { cleanByStored } from './clip-edges'
import { costRefRows, reelLedgerLink, type ReelCreditPlatform, type ReelSourcePlatform } from './reel-store'
import { addCostAttribution, withCostAttribution } from '@/lib/ai/cost-attribution-context'
import { refundChatReel, tellChatVideoFailed } from './chat-reel-store'
import { ROUNDUP_MAX_STORIES, freeRoundupClips, type RoundupClip } from './roundup'
import { handleFromPostUrl } from './reel-limits'
import { checkOverlayText, mergeClutter } from './overlay-text-check'
import { interleave, watchListVideosForStory, type WatchListVideo } from './chat-watch-list'

export const CHAT_REEL_SEARCH_OPERATION = 'chat_reel_search' as const
/** How far back a chat story's videos may be (a chat story can be a few days old). */
const CHAT_SEARCH_HOURS = 7 * 24
/** Clips watched in the find step (in parallel), and the most considered. */
const WATCH_AT_MOST = 2
const SHORTLIST = 6
const FIND_BUDGET_MS = 270_000

function isReelPlatform(platform: string): platform is ReelSourcePlatform {
  return platform === 'instagram' || platform === 'tiktok' || platform === 'x'
}

export interface ChatReelRequest {
  /** What the reel is about, in the operator's words. */
  story: string
  /** ENG-1183 — a roundup: several stories (2–4), one reel. */
  stories?: string[]
  /** A video link the operator gave (any of Instagram, TikTok, X). */
  postUrl?: string | null
  /** A reel style named in the ask ("our breaking-news style"); the default style otherwise. */
  style?: string | null
}

export type FindOutcome =
  | { status: 'found'; reelId: string; postUrl: string }
  | { status: 'failed'; reelId: string; reason: string }
  | { status: 'not_claimed'; reelId: string }

interface ChatReelState {
  id: string
  client_workspace_id: string
  requested_by: string
  conversation_id: string | null
  chat_request: ChatReelRequest | null
  chat_charge: WorkspaceChargeResult | null
  cost_refs: Array<{ provider: string; external_id: string | null; cost_usd: number | null; recorded: boolean }> | null
}

/** The brand-fit brief for a chat reel: the brand's beat, voice and written rules (no morning routine). */
export async function chatBrandFitBrief(service: SupabaseClient, workspaceId: string): Promise<BrandFitBrief> {
  const [identity, beat, rules] = await Promise.all([
    loadBrandIdentity(workspaceId, service, { withImageBranding: false, suppressGuidelineApprovalAlert: true }).catch(() => null),
    loadWorkspaceBeat(workspaceId, service),
    readGuidelineGuardrails(service, workspaceId),
  ])
  return {
    brandName: identity?.name || 'this brand',
    beat,
    profile: identity?.lensVoiceBrief ?? null,
    audience: 'the brand\'s followers',
    regionLines: [],
    offLimits: [],
    ...rules,
  }
}

/** The search's results a chat reel may use: credible, off the never-repost list, best first. PURE. */
export function chatShortlist(found: readonly FoundVideo[], blocked: ReadonlySet<string>): FoundVideo[] {
  return rankTopUps(found.filter((video) => credibleTopUp(video, blocked))).slice(0, SHORTLIST)
}

/**
 * ENG-1617 (Andre, 23 Oct) — X and YouTube copies of a video are the cleanest as a rule (reposts on
 * Instagram and TikTok carry the reposter's logo and captions): they are watched first, then
 * Instagram and TikTok, each in the order they came. PURE.
 */
export function cleanestSourcesFirst<T extends { platform: string }>(candidates: readonly T[]): T[] {
  const rank = (platform: string) => (platform === 'x' || platform === 'youtube' ? 0 : 1)
  return candidates.map((c, i) => ({ c, i })).sort((a, b) => rank(a.c.platform) - rank(b.c.platform) || a.i - b.i).map((x) => x.c)
}

/**
 * ENG-1617 — a YouTube search's short clips a chat reel may use, most watched first: a real audience
 * ({@link YOUTUBE_MIN_VIEWS}; YouTube's search names no subscriber count), and never a channel on the
 * never-repost list (by handle, on any platform). PURE.
 */
export function usableYouTube(found: readonly YouTubeClip[], blocked: ReadonlySet<string>): ChatCandidate[] {
  return found
    .filter((v) => !v.long && (v.views ?? 0) >= YOUTUBE_MIN_VIEWS && !(['instagram', 'tiktok', 'x', 'youtube'] as const).some((p) => blocked.has(neverRepostKey(p, v.account))))
    .sort((a, b) => (b.views ?? 0) - (a.views ?? 0))
    .slice(0, SHORTLIST)
    .map((v) => ({ postUrl: v.postUrl, account: v.account, platform: 'youtube' as const, caption: v.caption }))
}

export interface Watched {
  video: { postUrl: string; account: string; platform: ClipPlatform; caption: string }
  fitScore: number
  kept: { source_storage_path: string; source_storage_provider: string; source_video_url: string }
  /** The kept file's length and frame (a cut or smaller copy's own, ENG-1230 / ENG-1600). */
  probed: { durationSeconds: number; width: number; height: number }
  window: { startSeconds: number; endSeconds: number; reason: string; trimChecked: boolean; adjustments: string[] }
  analysis: Record<string, unknown>
  /** ENG-1269 — the downloaded file (deleted with the job's work dirs) and the window on ITS timeline, for a second look before cleanup. */
  local: { path: string; window: { startSeconds: number; endSeconds: number } }
  /** A pasted company promo, allowed for a style-matched video and flagged for a person to check. */
  promo?: boolean
  /** ENG-1294 — a pasted clip shows its own graphics, kept (never cropped or dropped for): a person checks it. */
  graphicsKept?: boolean
  /** Andre, 15 Oct — the brand's off-limits topic a pasted clip touches: made, flagged for a person. */
  offLimits?: string
  /** ENG-1617 — the post the clip was found or pasted as, when a clean copy replaced it (`video` is whom it credits). */
  picked?: { postUrl: string; account: string; platform: ClipPlatform }
}

/** ENG-1272 — YouTube clips come only to a style-matched video's hunt (`WatchContext.allowYouTube`). */
export type ClipPlatform = ReelSourcePlatform | 'youtube'

export interface ChatCandidate {
  postUrl: string
  account: string
  platform: ClipPlatform
  caption: string
  /** ENG-1282 — a long YouTube video: only the moment that tells the story is downloaded. */
  long?: boolean
  /** ENG-1665 — whom the clip credits when it is not this post's account (a clean copy's original creator). */
  credit?: { postUrl: string; account: string; platform: ClipPlatform }
}

/** What watching a candidate needs from its job: the row, the costs and reasons it adds to, and its clock. */
export interface WatchContext {
  service: SupabaseClient
  reelId: string
  workspaceId: string
  requestedBy: string
  /** ENG-1141 — `taskId`: the agent task that asked, written on every ledger row the hunt records. */
  sink: { service: SupabaseClient; workspaceId: string; actorUserId: string; taskId?: string | null }
  blocked: ReadonlySet<string>
  brief: BrandFitBrief
  costRefs: ReelCostRef[]
  reasons: string[]
  /** ENG-1230 — the clips judged not to fit, and those too large to store: the summary names the true cause. */
  brandRejected: Set<string>
  tooLarge: Set<string>
  /** ENG-1600 — of those, the ones refused only for want of time in this slot (a longer one may keep them). */
  tooLargeForNow?: Set<string>
  workDirs: string[]
  timeLeft: () => number
  /** ENG-1272 — a YouTube clip may be downloaded (paid): only the style-matched video's hunt. */
  allowYouTube?: boolean
  /** ENG-1297 — keep the whole video, not just around the watch's window: its slides use many moments. */
  keepWhole?: boolean
  /** ENG-1617 — let this slot run up to this long from its start: a clean-copy hunt needs it. */
  extendSlot?: (budgetMs: number) => void
  /** ENG-1617 — the ledger operation a clean-copy hunt's searches are written under (a chat reel's by default). */
  searchOperation?: VideoSearchOperation
  /** ENG-1617 (review) — a person picked this clip (a plan card's alternate): a repost with no clean original is still used, as a pasted one is. */
  personPicked?: boolean
}

/**
 * Download, probe, check the never-repost list, WATCH (brand fit and clutter plan), look again for
 * added text, and keep one candidate clip. Null (with the reason in `ctx.reasons`) when it cannot be
 * used. Shared by the chat reel's find step and the style-matched video's clip hunt (ENG-1269).
 */
/** A YouTube clip's paid download is waited for: it needs this much of a slot to be watched and kept. */
export const YOUTUBE_WATCH_NEEDS_MS = 210_000

/** How much of a slot a clip needs to be downloaded, watched and kept: a long video's moment (YouTube, X), a YouTube clip, any other clip. */
export function watchNeedsMs(candidate: Pick<ChatCandidate, 'postUrl' | 'long'>): number {
  const target = classifyReelSourceUrl(candidate.postUrl)
  const youtube = target.ok && target.platform === 'youtube'
  const x = target.ok && target.platform === 'x'
  if (x && candidate.long) return 120_000 + X_MOMENT_MIN_MS
  return youtube && candidate.long ? 120_000 + YOUTUBE_MOMENT_MIN_MS : youtube ? YOUTUBE_WATCH_NEEDS_MS : 120_000
}

/** ENG-1382 — why a clip's length cannot be used, naming the real length and the limit. PURE. */
export function clipLengthReason(seconds: number): string {
  if (seconds < REEL_MIN_SOURCE_SECONDS) return `this video is only ${Math.round(seconds)} seconds long; clips must be at least ${REEL_MIN_SOURCE_SECONDS} seconds.`
  const minutes = Math.max(1, Math.round(seconds / 60))
  return `this video is ${minutes} minute${minutes === 1 ? '' : 's'} long; only clips up to ${REEL_MAX_SOURCE_SECONDS / 60} minutes can be used.`
}

export async function watchCandidate(ctx: WatchContext, candidate: ChatCandidate, story: string | null, operatorChose = false): Promise<Watched | null> {
  const watched = await watchClip(ctx, candidate, story, operatorChose, false)
  return watched?.kept ? { ...watched, kept: watched.kept } : null
}

/** ENG-1600 — a one-clip chat reel's clip: `kept` is null when it was too large to keep before the reel is made. */
type ChatWatched = Omit<Watched, 'kept'> & { kept: Watched['kept'] | null }

async function watchClip(ctx: WatchContext, candidate: ChatCandidate, story: string | null, operatorChose: boolean, keepAfterReel: boolean): Promise<ChatWatched | null> {
  const { service, reelId, sink, blocked, brief, costRefs, reasons, brandRejected, tooLarge, tooLargeForNow, workDirs, timeLeft } = ctx
  const reel = { client_workspace_id: ctx.workspaceId, requested_by: ctx.requestedBy }
  const link = { taskId: sink.taskId ?? null }
  const target = classifyReelSourceUrl(candidate.postUrl)
  if (!target.ok || !(isReelPlatform(target.platform) || (ctx.allowYouTube && target.platform === 'youtube'))) return null
  // A clip is only started with room to download, watch and keep it inside the slot. A YouTube run
  // is paid and waited for: it needs 90 s more, so its wait ends with room left to watch the clip.
  const youtube = target.platform === 'youtube'
  // ENG-1282 — a long video's moment (transcript, pick, cut) needs its own time before the watch.
  // ENG-1382 — a long pasted X video's too (its speech transcribed, the moment fetched part by part).
  const long = (youtube || target.platform === 'x') && candidate.long
  if (long && !story) { reasons.push(`${candidate.account || 'A clip'}: a long video is only cut for a story.`); return null }
  if (timeLeft() < watchNeedsMs({ postUrl: candidate.postUrl, long })) { reasons.push(`${candidate.account || 'A clip'}: there was no time left to watch it.`); return null }
  const workDir = await mkdtemp(join(tmpdir(), `chat-reel-${reelId.slice(0, 8)}-`))
  workDirs.push(workDir)
  const acquired = await acquireSocialVideo(target, {
    destDir: workDir, maxBytes: MAX_SOURCE_VIDEO_BYTES, sink, allowYouTube: ctx.allowYouTube,
    ...(youtube ? { youtubeWaitMs: timeLeft() - 120_000 } : {}),
    ...(youtube && candidate.long && story ? { youtubeMomentFor: story } : {}),
    ...(long && !youtube && story ? { xMoment: { story, overSeconds: REEL_MAX_SOURCE_SECONDS, waitMs: timeLeft() - 120_000 } } : {}),
  })
    .catch((error: unknown) => ({ ok: false as const, code: 'indeterminate' as const, reason: error instanceof Error ? error.message : String(error), costRefs: undefined }))
  if (target.platform !== 'x') costRefs.push(apifyRef(acquired))
  if (acquired.costRefs) costRefs.push(...acquired.costRefs)
  // ENG-1282 — a long video's reason says which step failed (its transcript, the pick, the cut).
  if (!acquired.ok) { reasons.push(`${candidate.account || 'A clip'}: ${long && acquired.reason ? acquired.reason : 'it could not be downloaded.'}`); return null }
  // ENG-1382 — a reason names the creator the platform gave when the link named none (it read ": too long or too short").
  const named = candidate.account || acquired.authorHandle || 'The video'
  const probed = await probeMedia(acquired.path)
  if (probed.durationSeconds == null || probed.width == null || probed.height == null || !probed.hasAudio) { reasons.push(`${named}: no usable video with sound.`); return null }
  if (probed.durationSeconds > REEL_MAX_SOURCE_SECONDS || probed.durationSeconds < REEL_MIN_SOURCE_SECONDS) { reasons.push(`${named}: ${clipLengthReason(probed.durationSeconds)}`); return null }
  // A pasted link is credited to the creator the platform names.
  const account = candidate.account || acquired.authorHandle || ''
  if (!account) { reasons.push('The video\'s creator could not be named, so it cannot be credited.'); return null }
  // A pasted link too: an account on the never-repost list is never reposted — the link's
  // account (often a reposter) AND the creator the platform names.
  // A YouTube channel is blocked by its handle on any platform (the never-repost list has no YouTube of its own).
  const blockedOn = (handle: string) => (candidate.platform === 'youtube'
    ? ['instagram', 'tiktok', 'x', 'youtube'].some((p) => blocked.has(neverRepostKey(p, handle)))
    : blocked.has(neverRepostKey(candidate.platform, handle)))
  const blockedHandle = [candidate.account, acquired.authorHandle ?? ''].find((handle) => handle && blockedOn(handle))
  if (blockedHandle) { reasons.push(`${blockedHandle} is on your never-repost list.`); return null }
  const watched = await watchReel({
    service,
    workspaceId: reel.client_workspace_id,
    actorUserId: reel.requested_by,
    link,
    videoPath: acquired.path,
    durationSeconds: probed.durationSeconds,
    bytes: acquired.bytes,
    account,
    platform: candidate.platform,
    caption: acquired.caption ?? candidate.caption,
    seedTranscript: acquired.seedTranscript ?? null,
    // A searched clip must show the story asked for and fit the brand's beat; a pasted one was
    // chosen by the operator: only the hard rules and the brand's red lines (Andre, 10 Oct).
    brandFit: operatorChose ? { ...brief, operatorChose: true } : story ? { ...brief, story } : brief,
    mayRetry: () => timeLeft() > 100_000,
    attemptTimeoutMs: () => Math.min(120_000, timeLeft() - 40_000),
    // ENG-1317 — the edges on clean breaks; the keep and the reply still fit after it. A video kept
    // whole for a storyboard is cut by the storyboard, not this window.
    // The overlay-text check after it needs 90 s left (review of #1704).
    cleanEdgesBudgetMs: () => (ctx.keepWhole ? 0 : Math.min(45_000, timeLeft() - 110_000)),
  })
  costRefs.push(...watched.costRefs)
  // ENG-1229 — the watch's times ran past the clip's end even after a re-ask: no trim to trust.
  if (watched.held) { reasons.push(`${account}: ${watched.held}`); return null }
  if (!watched.analysis || !watched.fit) { reasons.push(`${account}: it could not be watched.`); return null }
  if (!watched.fit.fits) { brandRejected.add(candidate.postUrl); reasons.push(`${account}: ${watched.fit.reason}`); return null }
  const analysis: Record<string, unknown> = { ...watched.analysis }
  const window = watched.window
  // ENG-1201 — a stricter second look for text an editor added (staging, 9 Oct: a creator's caption
  // the watch missed); what it finds joins the clutter cropped off or dropped for.
  const found = timeLeft() > 90_000
    ? mergeClutter(watched.analysis.clutter ?? [], await checkOverlayText({ service, workspaceId: reel.client_workspace_id, actorUserId: reel.requested_by, link, videoPath: acquired.path, window, workDir, costRefs, account }))
    : watched.analysis.clutter ?? []
  // ENG-1294 (Andre, 14 Oct) — a clip the operator pasted keeps its own graphics (name banners, on-screen
  // boxes): they are not clutter for it, so nothing crops or drops it for them. Searched clips are unchanged.
  // ENG-1317 — its own words on screen too, as the clean-area crop already does: only another outlet's
  // logo or a watermark counts (staging, 15 Oct: the 7-slide Videoclaw carousel was dropped whole when
  // the overlay check called the app demo's on-screen prompt "captions"; the day before it passed).
  // ENG-1442 — captions never crop or drop any clip now (`COUNTED_CLUTTER`); they stay on the row so our
  // subtitles are switched off for it. A pasted clip showing them is still flagged, as before.
  const clutter = operatorChose ? found.filter((item) => item.kind !== 'graphic') : found
  const graphicsKept = operatorChose && found.some((item) => item.kind === 'graphic' || item.kind === 'captions')
  analysis.clutter = clutter
  const plan: CleanPlan = planAroundClutter(clutter, watched.analysis.keepClear, window, probed.durationSeconds)
  // ENG-1617 (Andre, 23 Oct) — the cleanest copy first, a pasted clip's too: the same footage without
  // what someone else put on it, from X, YouTube or TikTok. It replaces the clip (its own watch, trim
  // and clean-up), credited to the ORIGINAL creator; none found: the clean-up below, as before.
  const file = { path: acquired.path, bytes: acquired.bytes, caption: acquired.caption ?? candidate.caption, seconds: probed.durationSeconds, width: probed.width, height: probed.height }
  const breaks = watched.analysis.breaks ?? null
  const credit: ClipState['credit'] = candidate.credit ?? { postUrl: candidate.postUrl, account, platform: candidate.platform }
  let adopted: ClipState | null = null
  let adoptedPostUrl = ''
  let huntReport: CopyHuntReport | null = null
  // Not for a long video's moment, nor a video kept whole for its slides' many moments.
  // ENG-1617 — a repost crediting its creator ("via @x") too: the original is looked for.
  if ((plan.kind !== 'clean' || wantsCleanCopy(clutter, window) || creditedHandles(file.caption ?? '', account, { markedOnly: true }).length > 0) && !candidate.long && !ctx.keepWhole) {
    ctx.extendSlot?.(CLEAN_COPY_SLOT_BUDGET_MS)
    const report: CopyHuntReport = { checked: [] }
    huntReport = report
    const copied = await findAndWatchCleanCopy({
      service,
      workspaceId: reel.client_workspace_id,
      actorUserId: reel.requested_by,
      link,
      original: {
        postUrl: candidate.postUrl,
        account,
        platform: candidate.platform,
        postedAt: acquired.postedAt ?? null,
        path: acquired.path,
        durationSeconds: probed.durationSeconds,
        caption: file.caption ?? '',
        storyPoint: watched.analysis.story_point,
        width: probed.width,
        height: probed.height,
      },
      searchOperation: ctx.searchOperation ?? CHAT_REEL_SEARCH_OPERATION,
      workDir,
      timeLeft,
      costRefs,
      originalPlan: plan,
      report,
    }).catch(() => null)
    if (copied) {
      const { copy } = copied
      adoptedPostUrl = copy.postUrl
      adopted = {
        file: { path: copy.path, bytes: copy.bytes, caption: copy.caption ?? file.caption, seconds: copied.probed.durationSeconds, width: copied.probed.width, height: copied.probed.height },
        window: copied.window,
        breaks: copied.analysis.breaks ?? null,
        plan: copied.plan,
        analysis: {
          ...copied.analysis,
          clean_copy: { post_url: copy.postUrl, account: copy.account, platform: copy.platform, note: cleanCopyNote(copy, clutter, operatorChose) },
        },
        credit: { postUrl: copy.creditPostUrl, account: copy.creditAccount, platform: copy.creditPlatform },
        graphicsKept: false,
      }
    }
  }
  // The copy is used only once its file is kept (review: a copy too large to keep in time lost the
  // clip); otherwise the original, cleaned up as before.
  if (adopted) {
    const used = await useClip(adopted, false)
    if (used) return used
    // ENG-1617 — the hunt says why its clean copy was not used.
    if (huntReport) huntReport.not_used = { post_url: adoptedPostUrl, reason: 'its file could not be stored' }
  }
  // ENG-1617 (Andre, 24 Oct) — a searched repost (another page's logo or watermark on it, or a caption
  // crediting someone else) whose clean original was not found or kept is not used: no reposting the
  // reposter. A clip the operator pasted is still used, cleaned up as before.
  if (!operatorChose && !ctx.personPicked && !candidate.long && !ctx.keepWhole && isRepost(clutter, watched.window, file.caption ?? '', account, watched.analysis.poster_kind)) {
    reasons.push(`${account}: ${REPOST_SKIPPED_REASON}`)
    return null
  }
  return useClip({ file, window, breaks, plan, analysis, credit, graphicsKept }, true)

  async function useClip(st: ClipState, last: boolean): Promise<ChatWatched | null> {
    let { window: clipWindow, plan: clipPlan, graphicsKept: kept } = st
    // ENG-1617 — what the hunt searched and checked stays on the row, as evidence.
    let clipAnalysis: Record<string, unknown> = { ...st.analysis, ...(huntReport ? { copy_hunt: huntReport } : {}) }
    // ENG-1317 — nor is it ever dropped: a logo that cannot be cropped or cut off stays, flagged for a
    // person to check (staging, 15 Oct: the next run dropped the same Videoclaw video for "another outlet's
    // logo", its only clip; the page crop still crops around another outlet's logo where it can).
    if (clipPlan.kind === 'drop' && operatorChose) { clipPlan = { kind: 'clean' }; kept = true }
    if (kept) clipAnalysis.graphics_kept = true
    // ENG-1442 (Andre, 19 Oct) — kept on the row: a pasted clip's reel cover keeps its own captions.
    if (operatorChose) clipAnalysis.pasted = true
    if (clipPlan.kind === 'drop') { reasons.push(`${account}: ${clipPlan.reason}`); return null }
    // ENG-1317 — the later start lands on a clean break too (never earlier: the clutter must not show).
    if (clipPlan.kind === 'trim') clipWindow = { ...clipWindow, ...cleanByStored({ ...clipWindow, startSeconds: clipPlan.startSeconds }, st.breaks, { duration: st.file.seconds, min: REEL_MIN_SECONDS, max: REEL_MAX_WINDOW_SECONDS, floor: clipPlan.startSeconds }), adjustments: [...clipWindow.adjustments, clipPlan.note] }
    if (clipPlan.kind !== 'clean') clipAnalysis.clean_plan = clipPlan
    // ENG-1230 — a clip over the video bucket's limit is kept as a smaller copy cut to its window; its
    // times move onto the copy, so the make step and every later change read one timeline.
    const keepName = `chat-reel-src-${reelId}-${randomUUID()}`
    const keeping = await keepSource(service, reel.requested_by, keepName, st.file.path, {
      durationSeconds: st.file.seconds,
      // ENG-1600 — a copy is costed at a server's pace for its frame (ENG-1463), so one that cannot finish
      // is never started. A one-clip chat reel keeps its clip after the reel instead (at full HD it is
      // refused at once); elsewhere (a roundup, a style-matched video's hunt) the copy is the smaller one
      // kept after a morning reel (ENG-1468): 720 px on its shorter side, about half the work (staging,
      // 22 Oct: an 85 s full-HD copy was started at full size and killed).
      ...(keepAfterReel ? { pixels: st.file.width * st.file.height } : smallerCopyFrame(st.file.width, st.file.height)),
      window: ctx.keepWhole ? { ...clipWindow, startSeconds: 0, endSeconds: st.file.seconds } : clipWindow,
      budgetMs: () => timeLeft() - 15_000,
      onCompute: async (seconds) => {
        costRefs.push(await recordComposeCost(service, { workspaceId: reel.client_workspace_id, ownerUserId: reel.requested_by, externalId: keepName, seconds, planItemId: null, taskId: link.taskId }))
      },
    })
    // ENG-1600 — a one-clip chat reel still uses a clip too large to keep now (prod, 22 Oct: an 86 s
    // full-HD clip was dropped as "too large to store"): its make step downloads it again, makes the reel
    // and keeps a 720p copy afterwards (ENG-1468), as a morning reel does. Nothing was cut, so its times
    // stay on the clip's own timeline.
    if (!keeping.kept && keeping.why === 'too_large' && keepAfterReel) clipAnalysis.keep_after_reel = true
    else if (!keeping.kept) {
      if (!last) return null
      if (keeping.why === 'too_large') tooLarge.add(candidate.postUrl)
      if (keeping.why === 'too_large' && keeping.noTime) tooLargeForNow?.add(candidate.postUrl)
      reasons.push(keeping.why === 'too_large' ? `${account}: the clip is too large to store, so it is not used.` : `${account}: the clip could not be kept.`)
      return null
    }
    const local = { path: st.file.path, window: { startSeconds: clipWindow.startSeconds, endSeconds: clipWindow.endSeconds } }
    let sourceSeconds = st.file.seconds
    let frame = { width: st.file.width, height: st.file.height }
    if (keeping.kept && keeping.cut) {
      ({ window: clipWindow, analysis: clipAnalysis } = rebaseOntoCut(clipWindow, clipAnalysis, keeping.cut))
      sourceSeconds = keeping.cut.seconds
      // ENG-1600 — a smaller copy's own frame: the makers place their crops on the kept file in pixels.
      // Unread, it is the size ffmpeg gives that copy.
      frame = keeping.cut.width && keeping.cut.height
        ? { width: keeping.cut.width, height: keeping.cut.height }
        : keepAfterReel ? frame : smallerCopySize(st.file.width, st.file.height)
    }
    return {
      video: { postUrl: st.credit.postUrl, account: st.credit.account, platform: st.credit.platform, caption: st.file.caption },
      fitScore: (watched.fit!.score ?? 0) * 10 + (watched.fit!.viralScore ?? 0),
      kept: keeping.kept,
      probed: { durationSeconds: sourceSeconds, ...frame },
      window: clipWindow,
      analysis: clipAnalysis,
      local,
      ...(watched.fit!.promo ? { promo: true } : {}),
      ...(kept ? { graphicsKept: true } : {}),
      ...(operatorChose && watched.fit!.offLimits ? { offLimits: watched.fit!.offLimits } : {}),
      // ENG-1665 (review) — also a clip credited to someone else: `picked` is the post actually watched.
      ...(st === adopted || (candidate.credit && candidate.credit.postUrl !== candidate.postUrl) ? { picked: { postUrl: candidate.postUrl, account, platform: candidate.platform } } : {}),
    }
  }
}

/** One way a watched clip can be used: its file, trim, clean-up, reading and whom it credits. */
interface ClipState {
  file: { path: string; bytes: number; caption: string; seconds: number; width: number; height: number }
  window: Watched['window']
  breaks: Parameters<typeof cleanByStored>[1]
  plan: CleanPlan
  analysis: Record<string, unknown>
  credit: { postUrl: string; account: string; platform: ClipPlatform }
  graphicsKept: boolean
}

/**
 * Step 1 — find the clip. Claims the row (queued + finding → making), never throws: every way out
 * leaves the row failed with a plain reason (refunded) or queued for the make step.
 */
// ENG-1609 — every vendor call finding this chat reel's clip (the searches, the watches, the brand
// check) is recorded against its workspace, user and chat task once the reel row is claimed.
export async function findChatReelClip(
  ...args: Parameters<typeof findChatReelClipInScope>
): ReturnType<typeof findChatReelClipInScope> {
  return withCostAttribution(null, () => findChatReelClipInScope(...args), args[1])
}

async function findChatReelClipInScope(
  service: SupabaseClient,
  reelId: string,
  deps: { dispatchMake?: (reelId: string) => Promise<unknown>; search?: typeof searchTopicVideos; searchYouTube?: typeof searchYouTubeClips; watchList?: typeof watchListVideosForStory; now?: Date } = {},
): Promise<FindOutcome> {
  const slotStart = Date.now()
  let deadline = slotStart + FIND_BUDGET_MS
  const timeLeft = () => deadline - Date.now()
  // ENG-1617 — a clean-copy hunt may stretch the slot (inside the route's 450 s).
  const extendSlot = (budgetMs: number) => { deadline = Math.max(deadline, slotStart + budgetMs) }
  const { data: claimed } = await service
    .from('editorial_reels')
    .update({ status: 'making', claimed_at: new Date().toISOString(), updated_at: new Date().toISOString() })
    .eq('id', reelId)
    .eq('origin', 'chat')
    .eq('status', 'queued')
    .eq('chat_stage', 'finding')
    .select('id, client_workspace_id, requested_by, conversation_id, chat_request, chat_charge, cost_refs')
    .maybeSingle()
  const reel = claimed as ChatReelState | null
  if (!reel) return { status: 'not_claimed', reelId }

  const costRefs: ReelCostRef[] = (reel.cost_refs ?? []).map((row) => ({ provider: row.provider as ReelCostRef['provider'], externalId: row.external_id, costUsd: row.cost_usd, recorded: row.recorded }))
  const saveCosts = async () => { await service.from('editorial_reels').update({ cost_refs: costRefRows(costRefs) }).eq('id', reelId) }
  const fail = async (reason: string): Promise<FindOutcome> => {
    await service.from('editorial_reels').update({ status: 'failed', error: reason, cost_refs: costRefRows(costRefs), updated_at: new Date().toISOString() }).eq('id', reelId)
    await refundChatReel(service, reel, reason)
    // Nothing was shown yet: the chat says it stopped (Andre, 15 Oct).
    await tellChatVideoFailed(service, reel, reason)
    return { status: 'failed', reelId, reason }
  }
  const request = reel.chat_request
  if (!request?.story && !request?.postUrl && !(request?.stories?.length)) return fail('The request did not say what the reel is about.')
  const sink = { service, workspaceId: reel.client_workspace_id, actorUserId: reel.requested_by, ...reelLedgerLink(reel) }
  addCostAttribution(reelId, { workspaceId: reel.client_workspace_id, publisherId: reel.requested_by, ...reelLedgerLink(reel) })

  const workDirs: string[] = []
  try {
    // ── The candidates: the operator's link, or a search of X, YouTube and TikTok ──
    let blocked: Set<string>
    try {
      blocked = await loadNeverRepostKeys(service, reel.client_workspace_id)
    } catch {
      return fail('The never-repost list could not be read, so no video was chosen. Try again in a minute.')
    }
    // ── Watch the best two at once: the brand verdict and the clutter plan ──
    const brief = await chatBrandFitBrief(service, reel.client_workspace_id)
    const reasons: string[] = []
    /** ENG-1230 — the clips judged not to fit, and those too large to store: the summary names the true cause. */
    const brandRejected = new Set<string>()
    const tooLarge = new Set<string>()
    // ENG-1617 — a YouTube clip may be downloaded (paid, a few minutes at most): YouTube is searched too.
    const watchCtx: WatchContext = { service, reelId, workspaceId: reel.client_workspace_id, requestedBy: reel.requested_by, sink, blocked, brief, costRefs, reasons, brandRejected, tooLarge, workDirs, timeLeft, extendSlot, allowYouTube: true }
    const watchOne = (candidate: ChatCandidate, story: string | null, operatorChose = false): Promise<Watched | null> => watchCandidate(watchCtx, candidate, story, operatorChose)
    // ── ENG-1183: a roundup — each story searched at once, its best clip watched, at most 4 ──
    if (Array.isArray(request.stories) && request.stories.length >= 2) {
      const stories = request.stories.slice(0, ROUNDUP_MAX_STORIES)
      // ENG-1196 — the client's watched Instagram accounts, read once for every story, beside the search.
      const watchList = (deps.watchList ?? watchListVideosForStory)(service, { workspaceId: reel.client_workspace_id, stories, blocked, sink })
      const perStory = await Promise.all(stories.map(async (story) => {
        const [searched, watched] = await Promise.all([
          (deps.search ?? searchTopicVideos)({ topic: story, platforms: ['x', 'tiktok'], sinceHours: CHAT_SEARCH_HOURS, sink, operation: CHAT_REEL_SEARCH_OPERATION, now: deps.now }).catch(() => null),
          watchList.then((byStory) => byStory.get(story) ?? []).catch(() => [] as WatchListVideo[]),
        ])
        const shortlist = cleanestSourcesFirst(interleave(watched, searched ? chatShortlist(searched.videos, blocked) : []))
        // The best clip, and the next one if the best cannot be used.
        const tried = shortlist.slice(0, 2)
        for (const video of tried) {
          const watched = await watchOne({ postUrl: video.postUrl, account: video.account, platform: video.platform, caption: video.caption }, story).catch(() => null)
          if (watched) return { story, watched }
        }
        const onlyTooLarge = tried.some((v) => tooLarge.has(v.postUrl)) && !tried.some((v) => brandRejected.has(v.postUrl))
        return { story, watched: null as Watched | null, reason: onlyTooLarge ? 'its video is too large to store' : searched ? (shortlist.length ? 'no clip fit the brand' : 'no recent video from a credible account') : 'the search failed' }
      }))
      const found = perStory.filter((s): s is { story: string; watched: Watched } => Boolean(s.watched))
      const leftOut = perStory.filter((s) => !s.watched).map((s) => ({ story: s.story, reason: (s as { reason?: string }).reason ?? 'no usable video' }))
      await saveCosts()
      if (found.length < 2) {
        const { deleteVideoFromStorage: drop } = await import('@/lib/storage/upload-video')
        for (const f of found) await drop(f.watched.kept.source_storage_path, f.watched.kept.source_storage_provider as never, service).catch(() => undefined)
        return fail(`Fewer than two of the stories have a usable video, so there is no roundup. ${leftOut.map((l) => `"${l.story}": ${l.reason}.`).join(' ')} Make separate reels, or a slideshow for a story with no video.`)
      }
      const clips: RoundupClip[] = found.map(({ story, watched }) => {
        const plan = watched.analysis.clean_plan as { kind?: string; top?: number; bottom?: number; patches?: ClutterPatch[] } | undefined
        return {
          story,
          postUrl: watched.video.postUrl,
          account: watched.video.account,
          // Whom it credits: a clean copy's original creator may be on YouTube (ENG-1617).
          platform: watched.video.platform as ReelCreditPlatform,
          ...watched.kept,
          width: watched.probed.width,
          height: watched.probed.height,
          window: { startSeconds: watched.window.startSeconds, endSeconds: watched.window.endSeconds },
          sentenceEnds: (watched.analysis.sentence_end_seconds as number[] | undefined) ?? [],
          crop: plan?.kind === 'crop' ? { top: plan.top ?? 0, bottom: plan.bottom ?? 0 } : null,
          ...(planPatches(plan).length ? { patches: planPatches(plan) } : {}),
          keepClear: (watched.analysis.keepClear as RoundupClip['keepClear']) ?? [],
          // ENG-1442 — captions burned in count too: they stay on the clip, so ours are left off over it.
          // ENG-1504 — and so does a clip whose words are sung (a song's lyrics are not subtitled).
          ...(showsBurnedInWords(watched.analysis as { subtitles?: TimedBand[]; clutter?: Array<{ kind: string } & TimedBand> }, watched.window) || watched.analysis.sung === true ? { ownSubtitles: true } : {}),
        }
      })
      const lead = clips[0]
      const { data: handedOn, error: handError } = await service.from('editorial_reels').update({
        status: 'queued',
        chat_stage: 'making',
        claimed_at: null,
        source_post_url: lead.postUrl,
        account: lead.account,
        platform: lead.platform,
        chat_request: { ...request, roundup_clips: clips, left_out: leftOut },
        cost_refs: costRefRows(costRefs),
        updated_at: new Date().toISOString(),
      }).eq('id', reelId).eq('status', 'making').select('id').maybeSingle()
      if (handError || !handedOn) {
        // Not recorded: the clips are no one's (and a write error fails the reel, refunded).
        await freeRoundupClips(service, clips)
        return handError ? fail('The stories\' clips could not be recorded. Try again in a minute.') : { status: 'not_claimed', reelId }
      }
      if (deps.dispatchMake) await deps.dispatchMake(reelId).catch(() => undefined)
      return { status: 'found', reelId, postUrl: lead.postUrl }
    }

    let candidates: ChatCandidate[]
    if (request.postUrl) {
      const target = classifyReelSourceUrl(request.postUrl)
      const account = handleFromPostUrl(request.postUrl)
      if (!target.ok || !isReelPlatform(target.platform)) return fail('That link could not be read as an Instagram, TikTok or X video.')
      candidates = [{ postUrl: request.postUrl, account: account ?? '', platform: target.platform as ReelSourcePlatform, caption: '' }]
    } else {
      // ENG-1196 — the client's watched Instagram accounts too, read beside the X and TikTok search;
      // ENG-1617 — and YouTube's recent short clips.
      const [searched, watchListed, youtube] = await Promise.all([
        (deps.search ?? searchTopicVideos)({
          topic: request.story,
          platforms: ['x', 'tiktok'],
          sinceHours: CHAT_SEARCH_HOURS,
          sink,
          operation: CHAT_REEL_SEARCH_OPERATION,
          now: deps.now,
        }).catch((error: unknown) => {
          console.error('[chat-reel] search failed', { reelId, error: (error as Error).message })
          return null
        }),
        (deps.watchList ?? watchListVideosForStory)(service, { workspaceId: reel.client_workspace_id, stories: [request.story ?? ''], blocked, sink })
          .then((byStory) => byStory.get(request.story ?? '') ?? [])
          .catch(() => [] as WatchListVideo[]),
        (deps.searchYouTube ?? searchYouTubeClips)({ topic: request.story ?? '', sinceHours: CHAT_SEARCH_HOURS, sink, operation: CHAT_REEL_SEARCH_OPERATION, now: deps.now })
          .catch(() => [] as YouTubeClip[]),
      ])
      if (!searched && watchListed.length === 0 && youtube.length === 0) return fail('The video search failed. Try again in a minute.')
      // ENG-1617 (Andre, 23 Oct) — X and YouTube first, then Instagram and TikTok.
      candidates = cleanestSourcesFirst([
        ...interleave(watchListed, searched ? chatShortlist(searched.videos, blocked) : [])
          .map((video): ChatCandidate => ({ postUrl: video.postUrl, account: video.account, platform: video.platform, caption: video.caption })),
        ...usableYouTube(youtube, blocked),
      ])
      if (candidates.length === 0) {
        return fail('No recent video of that story turned up on X, YouTube, TikTok or your watched Instagram accounts. Paste a video link (Instagram, TikTok or X) to make it from that one.')
      }
    }

    const searchedStory = request.postUrl ? null : (request.story ?? null)
    // ENG-1617 (review) — a YouTube clip's paid download is waited for (YOUTUBE_WATCH_NEEDS_MS): a slot
    // that watches one runs longer (inside the route's 450 s), so it is never refused for time.
    if (candidates.slice(0, WATCH_AT_MOST).some((c) => c.platform === 'youtube')) extendSlot(CLEAN_COPY_SLOT_BUDGET_MS)
    const watchRound = async (round: ChatCandidate[]) => (await Promise.all(round.map((c) => watchClip(watchCtx, c, searchedStory, Boolean(request.postUrl), true).catch((error: unknown) => {
      console.error('[chat-reel] a clip could not be watched', { reelId, error: (error as Error).message })
      return null
    })))).filter((w): w is ChatWatched => Boolean(w))
    let watched = await watchRound(candidates.slice(0, WATCH_AT_MOST))
    // ENG-1617 (review) — the first two were reposts with no clean original: the next two are watched,
    // while the slot still has room for them.
    const next = candidates.slice(WATCH_AT_MOST, WATCH_AT_MOST * 2)
    if (watched.length === 0 && next.length > 0 && reasons.some((r) => r.endsWith(REPOST_SKIPPED_REASON)) && next.every((c) => timeLeft() > watchNeedsMs(c) + 60_000)) {
      watched = await watchRound(next)
    }
    await saveCosts()
    if (watched.length === 0) {
      // "No clip fit the brand" only when a clip was judged not to fit; a clip that fit but could not
      // be used (too large to store, not downloadable…) is never reported as a misfit (ENG-1230).
      return fail(reasons.length > 0
        ? `${brandRejected.size > 0 ? 'No clip fit the brand.' : 'No clip could be used.'} ${reasons.slice(0, 3).join(' ')}`
        : 'No clip could be used.')
    }
    const best = watched.sort((a, b) => b.fitScore - a.fitScore)[0]
    // The ones not chosen: their kept files are deleted.
    const { deleteVideoFromStorage } = await import('@/lib/storage/upload-video')
    for (const other of watched.filter((w) => w !== best)) {
      if (other.kept) await deleteVideoFromStorage(other.kept.source_storage_path, other.kept.source_storage_provider as never, service).catch(() => undefined)
    }

    // ── Kept on the row; the make step takes it from here ──
    // Only while this slot still holds the row (the sweep may have failed it after a long find).
    const { data: handedOn, error: keepError } = await service.from('editorial_reels').update({
      status: 'queued',
      chat_stage: 'making',
      claimed_at: null,
      source_post_url: best.video.postUrl,
      account: best.video.account,
      platform: best.video.platform,
      source_caption: best.video.caption,
      source_seconds: best.probed.durationSeconds,
      source_width: best.probed.width,
      source_height: best.probed.height,
      ...(best.kept ?? {}),
      window_start: best.window.startSeconds,
      window_end: best.window.endSeconds,
      window_reason: best.window.reason,
      trim_checked: best.window.trimChecked,
      trim_adjustments: best.window.adjustments,
      analysis: best.analysis,
      cost_refs: costRefRows(costRefs),
      updated_at: new Date().toISOString(),
    }).eq('id', reelId).eq('status', 'making').select('id').maybeSingle()
    if (keepError || !handedOn) {
      const { deleteVideoFromStorage: drop } = await import('@/lib/storage/upload-video')
      if (best.kept) await drop(best.kept.source_storage_path, best.kept.source_storage_provider as never, service).catch(() => undefined)
      return keepError ? fail('The chosen clip could not be recorded. Try again in a minute.') : { status: 'not_claimed', reelId }
    }
    if (deps.dispatchMake) {
      await deps.dispatchMake(reelId).catch((error: unknown) => {
        console.error('[chat-reel] make hand-off failed; the sweep will make it', { reelId, error: (error as Error).message })
      })
    }
    return { status: 'found', reelId, postUrl: best.video.postUrl }
  } catch (error) {
    console.error('[chat-reel] find failed', { reelId, error: (error as Error).message })
    return fail('Finding a video failed. Try again in a minute.')
  } finally {
    for (const dir of workDirs) await rm(dir, { recursive: true, force: true }).catch(() => undefined)
  }
}
