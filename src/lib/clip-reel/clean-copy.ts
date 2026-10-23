/**
 * ENG-1173 (A3) — always the cleanest copy (Andre, 9 Oct: "when it found the viral video already, it
 * should endeavor to find the cleanest copy of it… a clean copy should not have any clutter").
 *
 * Runs while a clip is watched — a morning contender (`vetCandidate`), a chat reel's, a roundup's or a
 * styled video's clip, a pasted one too (`watchClip`, ENG-1617) — for one that FITS the brand and
 * carries what someone else put on it: another outlet's logo, a platform watermark, or a reposter's
 * burned-in captions (`wantsCleanCopy`). Captions alone never crop or drop a clip (ENG-1442), but a
 * copy without them is better (Andre, 23 Oct):
 *
 *   1. search X, YouTube and TikTok at once for the same clip (the caption's and the story's key
 *      words, last 30 days); Instagram cannot be searched by topic (ENG-1170);
 *   2. download up to 6 copies, X and YouTube first, and confirm a copy is the SAME footage by
 *      comparing frames (never by caption: X rarely says who posted first), and that it is clean;
 *   3. a clean copy replaces the cluttered one unless it is really poor (below 720p and blurrier than
 *      the original); the sharper copy wins, even from TikTok, and X and YouTube break a tie. The caption credits the ORIGINAL creator — the
 *      earliest poster among the matching copies — not whoever posted the clean one;
 *   4. no clean copy: today's clean-up (ENG-1322) — blur a mark where it sits, crop a bar off at the
 *      top or bottom edge, or start after clutter that only shows in the opening seconds; otherwise
 *      the clip is dropped, with the reason on the card, and the next fit is used.
 *
 * Cropping and cutting are switched on (Andre, 9 Oct: no legal check needed). A morning's searches and
 * downloads count toward its daily cap; a step that runs out of time crops or drops — the cluttered
 * copy is never used unflagged.
 */
import { execFile } from 'node:child_process'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type { SupabaseClient } from '@supabase/supabase-js'
import sharp from 'sharp'
import { z } from 'zod'

import { GEMINI_FLASH_MODEL, callOpenRouterVisionWithFinishReason, parseAIResponse } from '@/lib/ai/openrouter'
import { recordOpenRouterCost, type LedgerLink } from '@/lib/ai/openrouter-cost-ledger'
import { MAX_SOURCE_VIDEO_BYTES } from '@/lib/agent/watch-video'
import { loadNeverRepostKeys, neverRepostKey } from '@/lib/editorial/never-repost'
import { acquireSocialVideo, classifyReelSourceUrl } from '@/lib/ingest/social-post-media'
import { searchTopicVideos, type FoundVideo, type VideoSearchOperation } from '@/lib/ingest/video-search'
import { searchYouTubeClips, youtubeVideoId, type YouTubeClip } from '@/lib/ingest/youtube-clips'

import type { KeepClearBand } from './brand-reel-layout'
import { extractClipFrame, ffmpegBinaryPath, probeMedia } from './compose-seventy-thirty'
import { COUNTED_CLUTTER, type ClutterItem, type ReelCostRef } from './reel-watch'

const execFileAsync = promisify(execFile)

/** A band this close to an edge can be cropped off; anything reaching further in is the picture. */
export const CROP_EDGE_LIMIT = 0.3
/** Never keep less than this much of the frame's height. */
export const CROP_MIN_KEPT = 0.6
/** A shortened window must still be this long (a short source is used whole down to 8 s). */
const MIN_WINDOW_SECONDS = 15
/** How many copies are downloaded and compared (each a download, and one compare call; ENG-1617: 6, was 2). */
export const MAX_COPIES_COMPARED = 6
/** Downloaded and compared at once: six actor runs at a time would crowd the vendor. */
const COPIES_AT_ONCE = 3
/** ENG-1617 (Andre, 23 Oct) — a viral clip is often first posted days before it spreads: 30 days (was 3). */
export const COPY_SEARCH_HOURS = 30 * 24
/**
 * ENG-1617 (staging, 23 Oct) — how long a copy may be against the original: a repost is often trimmed
 * or padded (the clean 11 s YouTube Short of a 20 s TikTok was left out at ±25%). The frames decide
 * whether it is the same footage.
 */
export const COPY_LENGTH_RANGE = { min: 0.5, max: 2 } as const
/** ENG-1617 — "clean wins, unless it's really poor": a copy at least this sharp on its shorter side. */
export const CLEAN_COPY_MIN_SHORT_SIDE = 720
/** A copy this sharp on its shorter side (full HD) is as good as copies come: the hunt stops there. */
const FULL_HD_SHORT_SIDE = 1080
/** ENG-1617 — X and YouTube copies are the cleanest as a rule (Andre, 23 Oct): they win between equally sharp copies. */
const PREFERRED_PLATFORMS: ReadonlySet<string> = new Set(['x', 'youtube'])
export const COPY_LEDGER_OPERATION: VideoSearchOperation = 'reel_search'
export const COPY_COMPARE_TAG = 'reel.clean_copy'

/** A band at least this wide is a bar across the picture (cropped off at an edge); narrower is a mark. */
const WIDE_SHARE = 0.6
/** ENG-1322 (Andre, 15 Oct: "blur just the logo") — the most of the frame one blurred piece may cover. */
export const MAX_BLUR_SHARE = 0.12
/** A blur starts this much before the watch says a mark appears, and ends this much after. */
const PATCH_PAD_SECONDS = 0.5

/** ENG-1322 — a piece of clutter blurred where it is: fractions of the frame, seconds of the source. */
export interface ClutterPatch { left: number; top: number; right: number; bottom: number; from_seconds: number | null; to_seconds: number | null }

export type CleanPlan =
  | { kind: 'clean' }
  | { kind: 'crop'; top: number; bottom: number; note: string; patches?: ClutterPatch[] }
  | { kind: 'trim'; startSeconds: number; note: string }
  | { kind: 'blur'; patches: ClutterPatch[]; note: string }
  | { kind: 'drop'; reason: string }

/** The clutter left once the blurred pieces are blurred (a blurred piece is no longer cropped around). PURE. */
export function withoutPatched<T extends Pick<ClutterItem, 'top' | 'bottom' | 'left' | 'right'>>(clutter: readonly T[], patches: readonly ClutterPatch[]): T[] {
  const same = (c: T, p: ClutterPatch) => c.top === p.top && c.bottom === p.bottom && (c.left ?? 0) === p.left && (c.right ?? 1) === p.right
  return clutter.filter((c) => !patches.some((p) => same(c, p)))
}

/** The blurred pieces a plan carries (a crop may carry some too). PURE. */
export function planPatches(plan: { kind?: string; patches?: ClutterPatch[] } | null | undefined): ClutterPatch[] {
  return plan && (plan.kind === 'crop' || plan.kind === 'blur') && Array.isArray(plan.patches) ? plan.patches : []
}

const KIND_WORDS: Record<ClutterItem['kind'], string> = {
  captions: 'captions burned in',
  outlet_logo: "another outlet's logo on it",
  graphic: 'graphics burned in',
  watermark: 'a watermark on it',
}

/**
 * What to do with a clip whose clutter could not be avoided by a clean copy. PURE.
 * Only clutter that shows inside the chosen window counts, and only what someone other than the
 * creator put on top (ENG-1322: another outlet's logo, a platform watermark). Captions burned in are
 * never a reason to crop, trim or drop a clip (ENG-1442): it is used as it is, with ours off.
 * A bar across the picture is cropped off at the top or bottom edge (anywhere else, the clip is not
 * used); a mark (a logo, a watermark) is blurred where it sits, the frame kept whole.
 */
export function planAroundClutter(
  clutter: readonly ClutterItem[],
  keepClear: readonly KeepClearBand[],
  window: { startSeconds: number; endSeconds: number },
  sourceSeconds: number,
): CleanPlan {
  const inWindow = clutter
    .filter((c) => COUNTED_CLUTTER.has(c.kind))
    .filter((c) => c.from_seconds == null || c.to_seconds == null || c.to_seconds > c.from_seconds)
    .filter((c) => (c.to_seconds ?? Infinity) > window.startSeconds + 0.2 && (c.from_seconds ?? 0) < window.endSeconds - 0.2)
  if (inWindow.length === 0) return { kind: 'clean' }

  // Clutter that shows only in the OPENING seconds (it is already there when the window starts and
  // goes before it ends): start after it, if enough is left. Clutter that appears mid-way is not cut.
  const allEarly = inWindow.every((c) => c.to_seconds != null && c.to_seconds < window.endSeconds && (c.from_seconds ?? 0) <= window.startSeconds + 0.5)
  if (allEarly) {
    const start = Math.max(...inWindow.map((c) => c.to_seconds as number)) + 0.3
    const minLength = Math.min(MIN_WINDOW_SECONDS, sourceSeconds)
    if (window.endSeconds - start >= minLength) return { kind: 'trim', startSeconds: Math.round(start * 100) / 100, note: 'Starts after the clutter in the opening seconds.' }
  }

  const across = (c: ClutterItem) => (c.right ?? 1) - (c.left ?? 0)
  const drop = (blocking: ClutterItem): CleanPlan => ({ kind: 'drop', reason: `Dropped: ${KIND_WORDS[blocking.kind]}, and no clean copy was found.` })
  // Bars across the picture (a reposter's caption bar): cropped off at the top or bottom edge, if no
  // face is lost and most of the picture stays; anywhere else, the clip is not used.
  // A band croppable WITH its 0.02 margin: one reaching the edge limit itself would be cut flush.
  // A mark too big to blur (a reposter's caption block) is cropped like a bar when it sits at an edge.
  const big = (c: ClutterItem) => across(c) * (c.bottom - c.top) > MAX_BLUR_SHARE
  const atTop = (c: ClutterItem) => c.bottom + 0.02 <= CROP_EDGE_LIMIT
  const atBottom = (c: ClutterItem) => c.top - 0.02 >= 1 - CROP_EDGE_LIMIT
  const wide = inWindow.filter((c) => across(c) >= WIDE_SHARE || (big(c) && (atTop(c) || atBottom(c))))
  const top = wide.filter(atTop)
  const bottom = wide.filter(atBottom)
  const middle = wide.filter((c) => !top.includes(c) && !bottom.includes(c))
  if (middle.length > 0) return drop(middle[0])
  const cropTop = top.length > 0 ? Math.max(...top.map((c) => c.bottom)) + 0.02 : 0
  const cropBottom = bottom.length > 0 ? 1 - Math.min(...bottom.map((c) => c.top)) + 0.02 : 0
  if (1 - cropTop - cropBottom < CROP_MIN_KEPT) return drop(wide[0])
  if (keepClear.some((band) => band.kind === 'face' && (band.top < cropTop || band.bottom > 1 - cropBottom))) return drop(wide[0])
  // ENG-1322 (Andre, 15 Oct: "blur just the logo") — a mark (a logo, a watermark, a reposter's tag)
  // is blurred where it sits and the frame kept whole; one too big to be a mark is not blurred.
  const marks = inWindow.filter((c) => !wide.includes(c))
    // A mark wholly inside a cropped-off band is gone already.
    .filter((c) => !(c.bottom <= cropTop || c.top >= 1 - cropBottom))
  const tooBig = marks.find(big)
  if (tooBig) return drop(tooBig)
  const patches: ClutterPatch[] = marks.map((c) => ({ left: c.left ?? 0, top: c.top, right: c.right ?? 1, bottom: c.bottom, from_seconds: c.from_seconds ?? null, to_seconds: c.to_seconds ?? null }))
  const words = (items: readonly ClutterItem[]) => [...new Set(items.map((c) => KIND_WORDS[c.kind]))].join(' and ')
  if (cropTop || cropBottom) {
    return {
      kind: 'crop',
      top: Math.round(cropTop * 1000) / 1000,
      bottom: Math.round(cropBottom * 1000) / 1000,
      note: `Cropped to remove ${words([...top, ...bottom])}.${patches.length ? ` Blurred ${words(marks)}.` : ''}`,
      ...(patches.length ? { patches } : {}),
    }
  }
  return { kind: 'blur', patches, note: `Blurred ${words(marks)} where it sits.` }
}

/** ENG-1617 — what someone else put on a clip that a clean copy would be free of (captions too: ENG-1442 keeps them, but a copy without them is better). */
const COPY_WORTHY: ReadonlySet<ClutterItem['kind']> = new Set(['captions', 'outlet_logo', 'watermark'])

/** Whether a clip's clutter inside its window is worth hunting a clean copy for (ENG-1617). PURE. */
export function wantsCleanCopy(clutter: readonly ClutterItem[], window: { startSeconds: number; endSeconds: number }): boolean {
  return clutter.some((c) => COPY_WORTHY.has(c.kind)
    && (c.to_seconds ?? Infinity) > window.startSeconds + 0.2 && (c.from_seconds ?? 0) < window.endSeconds - 0.2)
}

/**
 * ENG-1617 — a slot that hunts a clean copy may run this long from its start (the search, a few
 * downloads at once, the compares and the copy's own watch), like a video's own slot (ENG-1463):
 * inside the route's 450 s and the 8-minute stale line.
 */
export const CLEAN_COPY_SLOT_BUDGET_MS = 420_000

const PLATFORM_NAMES: Record<CopyPlatform | 'instagram', string> = { x: 'X', youtube: 'YouTube', tiktok: 'TikTok', instagram: 'Instagram' }

/**
 * ENG-1617 (Andre, 23 Oct) — the one line the plan shows when a clean copy was used: where it came
 * from, whom it credits, and what the first copy had on it. PURE.
 */
export function cleanCopyNote(copy: Pick<CleanCopy, 'platform' | 'account' | 'creditAccount'>, clutter: readonly ClutterItem[], pasted: boolean): string {
  const had = [...new Set(clutter.filter((c) => COPY_WORTHY.has(c.kind)).map((c) => KIND_WORDS[c.kind]))].join(' and ')
  const credit = copy.creditAccount.toLowerCase() === copy.account.toLowerCase() ? '' : `, credited to ${copy.creditAccount}`
  return `Using a clean copy from ${PLATFORM_NAMES[copy.platform]} (${copy.account}${credit}).${had ? ` The ${pasted ? 'copy you sent' : 'first copy found'} had ${had}.` : ''}`
}

/** Bands of the full frame, re-expressed in a frame with `top`/`bottom` cropped off. PURE. */
export function shiftBands<T extends { top: number; bottom: number }>(bands: readonly T[], crop: { top: number; bottom: number }): T[] {
  const keep = 1 - crop.top - crop.bottom
  return bands.flatMap((band) => {
    const top = Math.max(0, (band.top - crop.top) / keep)
    const bottom = Math.min(1, (band.bottom - crop.top) / keep)
    return bottom > top ? [{ ...band, top, bottom }] : []
  })
}

/**
 * The filter that blurs the patches where they sit (ENG-1322), then crops the bands off. Patch times
 * are the source's, moved onto the encoded span. PURE.
 */
export function cleanClipFilter(crop: { top: number; bottom: number }, patches: readonly ClutterPatch[] = [], spanStart = 0): string {
  const keep = 1 - crop.top - crop.bottom
  // Even sides: x264 needs them.
  const cropStep = `crop=iw:trunc(ih*${keep.toFixed(4)}/2)*2:0:trunc(ih*${crop.top.toFixed(4)}/2)*2`
  const blurred = patchSteps('[0:v]', patches, spanStart, 'k')
  return [...blurred.steps, `${blurred.out}${cropStep}[v]`].join(';')
}

/**
 * ENG-1322 — the steps that blur each patch where it sits (on an input that starts `spanStart` seconds
 * into the source), and the label they end on. No patches: no steps, the input itself. PURE.
 */
export function patchSteps(input: string, patches: readonly ClutterPatch[], spanStart: number, prefix: string): { steps: string[]; out: string } {
  const steps: string[] = []
  let from = input
  patches.forEach((p, k) => {
    const w = (p.right - p.left).toFixed(4)
    const h = (p.bottom - p.top).toFixed(4)
    const x = p.left.toFixed(4)
    const y = p.top.toFixed(4)
    // Half a second either side: the watch's times are close, not exact (a crop never had the problem).
    const on = p.from_seconds != null && p.to_seconds != null
      ? `:enable='between(t,${Math.max(0, p.from_seconds - spanStart - PATCH_PAD_SECONDS).toFixed(2)},${Math.max(0, p.to_seconds - spanStart + PATCH_PAD_SECONDS).toFixed(2)})'`
      : ''
    steps.push(`${from}split[${prefix}${k}a][${prefix}${k}b]`)
    steps.push(`[${prefix}${k}b]crop=max(2\\,trunc(iw*${w}/2)*2):max(2\\,trunc(ih*${h}/2)*2):trunc(iw*${x}/2)*2:trunc(ih*${y}/2)*2,gblur=sigma=18[${prefix}${k}c]`)
    steps.push(`[${prefix}${k}a][${prefix}${k}c]overlay=trunc(W*${x}/2)*2:trunc(H*${y}/2)*2${on}[${prefix}${k}]`)
    from = `[${prefix}${k}]`
  })
  return { steps, out: from }
}

/**
 * Crop a top and/or bottom band off a clip, and (ENG-1322) blur the patches where they sit, keeping
 * its sound. The result is a new file. Only the part `span` names is encoded (the reel's window with
 * a little room either side): a whole 5-minute source would not re-encode inside a slot.
 */
export async function cropClip(srcPath: string, destPath: string, crop: { top: number; bottom: number }, timeoutMs = 60_000, span?: { startSeconds: number; durationSeconds: number }, patches: readonly ClutterPatch[] = []): Promise<void> {
  const binary = ffmpegBinaryPath()
  if (!binary) throw new Error('ffmpeg is not available')
  await execFileAsync(binary, [
    '-hide_banner', '-nostdin', '-y',
    ...(span ? ['-ss', span.startSeconds.toFixed(3), '-t', span.durationSeconds.toFixed(3)] : []),
    '-i', srcPath, '-filter_complex', cleanClipFilter(crop, patches, span?.startSeconds ?? 0), '-map', '[v]', '-map', '0:a?',
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-c:a', 'copy', '-movflags', '+faststart', destPath,
  ], { timeout: timeoutMs, maxBuffer: 8 * 1024 * 1024 })
}

/* ───────────────────────────── the copy search ───────────────────────────── */

/** Up to six distinctive words from the caption and the story's point: what the copies will share. */
export function copySearchQuery(caption: string, storyPoint: string): string {
  const stop = new Set(['the', 'a', 'an', 'and', 'or', 'of', 'in', 'on', 'at', 'to', 'for', 'with', 'is', 'are', 'was', 'this', 'that', 'it', 'by', 'from', 'video', 'watch', 'shows', 'via', 'new'])
  const words = `${storyPoint} ${caption}`
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/[@#]\w+/g, ' ')
    .replace(/[^A-Za-z0-9\s'-]/g, ' ')
    .toLowerCase()
    .split(/\s+/)
    .filter((w) => w.length > 2 && !stop.has(w))
  return [...new Set(words)].slice(0, 6).join(' ')
}

const compareSchema = z.object({
  same_footage: z.boolean(),
  copy_has_clutter: z.boolean(),
  clutter: z.string().max(200).catch(''),
})

export interface CleanCopy {
  postUrl: string
  account: string
  platform: CopyPlatform
  path: string
  bytes: number
  caption: string | null
  /** The earliest poster among the matching copies — whom the caption credits. */
  creditAccount: string
  creditPostUrl: string
  creditPlatform: CopyPlatform | 'instagram'
}

/** ENG-1617 — where a copy can come from: X, YouTube and TikTok are searched (Instagram cannot be, ENG-1170). */
export type CopyPlatform = 'x' | 'youtube' | 'tiktok'

/** ENG-1617 — one copy the hunt checked, and what became of it. */
export interface CheckedCopy {
  post_url: string
  account: string
  platform: CopyPlatform
  outcome: 'same_clean' | 'same_cluttered' | 'different' | 'not_downloaded' | 'no_time' | 'unreadable'
  clutter?: string
  width?: number
  height?: number
}

/** ENG-1617 — what a clean-copy hunt searched and checked: evidence on the clip's analysis (`copy_hunt`). */
export interface CopyHuntReport {
  query?: string
  found?: number
  compared?: number
  checked: CheckedCopy[]
}

/** A copy the search found, before it is downloaded. */
export interface CopyCandidate {
  platform: CopyPlatform
  postUrl: string
  account: string
  caption: string
  postedAt: string | null
  views: number | null
  durationSeconds: number | null
}

export interface FindCleanCopyParams {
  service: SupabaseClient
  workspaceId: string
  actorUserId: string
  /** ENG-1141 — the run / plan item / task this spend served, written on its ledger rows. */
  link?: LedgerLink
  original: {
    postUrl: string
    account: string
    platform: 'instagram' | 'tiktok' | 'x' | 'youtube'
    postedAt: string | null
    path: string
    durationSeconds: number
    caption: string
    storyPoint: string
    /** ENG-1617 — the original's frame: a blurrier clean copy is used only when the original is no sharper. */
    width?: number | null
    height?: number | null
  }
  /**
   * The ledger operation the searches are written under: a morning's (`reel_search`) counts toward
   * its daily cap; a chat reel's or a styled video's is the client's own search.
   */
  searchOperation?: VideoSearchOperation
  workDir: string
  /**
   * How much of the slot is left (ms). Each paid step starts only with room for itself AND what
   * follows it: a TikTok or YouTube copy is an actor run of up to ~100 s, an X copy a few seconds.
   */
  timeLeft: () => number
  costRefs: ReelCostRef[]
  /** Called after every paid step, so a slot that dies part-way leaves its costs on the row. */
  onCost?: () => Promise<unknown>
  /** ENG-1617 — filled with what the hunt searched and each copy it checked (kept on the clip's analysis). */
  report?: CopyHuntReport
  /** Test seams. */
  search?: typeof searchTopicVideos
  searchYouTube?: typeof searchYouTubeClips
  acquire?: typeof acquireSocialVideo
  compare?: typeof callOpenRouterVisionWithFinishReason
  probe?: typeof probeMedia
  neverRepost?: typeof loadNeverRepostKeys
}

/**
 * The copies worth downloading, best first (ENG-1617, Andre 23 Oct): never the original itself, never
 * an account on the never-repost list, half to twice its length (a repost is often trimmed or padded); X and YouTube before TikTok, then the
 * most watched. PURE.
 */
export function rankCopies(found: readonly CopyCandidate[], original: { postUrl: string; durationSeconds: number }, blocked: ReadonlySet<string>): CopyCandidate[] {
  const d = original.durationSeconds
  const originalKey = postKey(original.postUrl)
  const seen = new Set<string>([originalKey])
  return found
    .filter((v) => v.durationSeconds != null && v.durationSeconds >= d * COPY_LENGTH_RANGE.min && v.durationSeconds <= d * COPY_LENGTH_RANGE.max)
    // A YouTube channel is blocked by its handle on any platform (the list has no YouTube of its own).
    .filter((v) => !(v.platform === 'youtube' ? ['instagram', 'tiktok', 'x', 'youtube'] : [v.platform]).some((p) => blocked.has(neverRepostKey(p, v.account))))
    .filter((v) => !seen.has(postKey(v.postUrl)) && Boolean(seen.add(postKey(v.postUrl))))
    .sort((a, b) => Number(PREFERRED_PLATFORMS.has(b.platform)) - Number(PREFERRED_PLATFORMS.has(a.platform)) || (b.views ?? 0) - (a.views ?? 0))
    .slice(0, MAX_COPIES_COMPARED)
}

/** A downloaded copy that showed the same footage, and whether it was clean. */
export interface MatchedCopy {
  video: CopyCandidate
  path: string
  bytes: number
  caption: string | null
  clean: boolean
  width: number | null
  height: number | null
}

/**
 * The clean copy to use, or null (ENG-1617, Andre 23 Oct: "clean wins, unless it's really poor"). A
 * copy at least {@link CLEAN_COPY_MIN_SHORT_SIDE} pixels on its shorter side, or no blurrier than the
 * original, may replace it; then the sharper wins, even from TikTok (Andre, 23 Oct), and X and YouTube
 * win only between equally sharp copies. PURE.
 */
export function pickCleanCopy(matched: readonly MatchedCopy[], original: { width?: number | null; height?: number | null }): MatchedCopy | null {
  const shortSide = (w: number | null | undefined, h: number | null | undefined) => (w && h ? Math.min(w, h) : 0)
  const originalSide = shortSide(original.width, original.height)
  const sharpEnough = (m: MatchedCopy) => shortSide(m.width, m.height) >= Math.min(CLEAN_COPY_MIN_SHORT_SIDE, originalSide || CLEAN_COPY_MIN_SHORT_SIDE)
  const usable = matched.filter((m) => m.clean && sharpEnough(m))
  return [...usable].sort((a, b) => (b.width ?? 0) * (b.height ?? 0) - (a.width ?? 0) * (a.height ?? 0)
    || Number(PREFERRED_PLATFORMS.has(b.video.platform)) - Number(PREFERRED_PLATFORMS.has(a.video.platform)))[0] ?? null
}

/**
 * Search X, YouTube and TikTok for the same clip and return a clean copy, or null. The copies are
 * downloaded and compared a few at a time; every paid step is named in `costRefs` (the searches are
 * on the ledger under `searchOperation`).
 */
export async function findCleanCopy(params: FindCleanCopyParams): Promise<CleanCopy | null> {
  const query = copySearchQuery(params.original.caption, params.original.storyPoint)
  if (!query || params.timeLeft() < STEP_NEEDS_MS.search) return null
  const sink = { service: params.service, workspaceId: params.workspaceId, actorUserId: params.actorUserId, ...params.link }
  const operation = params.searchOperation ?? COPY_LEDGER_OPERATION
  // A copy from an account on the never-repost list is never used; a list that cannot be read stops the hunt.
  const blocked = await (params.neverRepost ?? loadNeverRepostKeys)(params.service, params.workspaceId).catch(() => null)
  if (!blocked) return null
  // The search's own runs are on the ledger under `operation`, which the cap reads by operation; they
  // are NOT added to `costRefs` too, or the cap would count them twice.
  const [found, youtube] = await Promise.all([
    (params.search ?? searchTopicVideos)({ topic: query, sinceHours: COPY_SEARCH_HOURS, sink, operation })
      .catch(() => ({ videos: [] as FoundVideo[], searches: [] })),
    (params.searchYouTube ?? searchYouTubeClips)({ topic: query, sinceHours: COPY_SEARCH_HOURS, sink, operation })
      .catch(() => [] as YouTubeClip[]),
  ])
  const copies = rankCopies([
    ...found.videos,
    // Only a video short enough to download whole (a long one's moment is a story's, not a copy's).
    ...youtube.filter((c) => !c.long).map((c): CopyCandidate => ({ platform: 'youtube', postUrl: c.postUrl, account: c.account, caption: c.caption, postedAt: c.postedAt, views: c.views, durationSeconds: c.durationSeconds })),
  ], params.original, blocked)
  if (params.report) Object.assign(params.report, { query, found: found.videos.length + youtube.length, compared: copies.length })
  if (copies.length === 0) return null

  const matched: MatchedCopy[] = []
  const note = (copy: CopyCandidate, outcome: CheckedCopy['outcome'], extra: Partial<CheckedCopy> = {}) => {
    params.report?.checked.push({ post_url: copy.postUrl, account: copy.account, platform: copy.platform, outcome, ...extra })
  }
  const tryCopy = async (copy: CopyCandidate, index: number): Promise<void> => {
    const target = classifyReelSourceUrl(copy.postUrl)
    if (!target.ok) return note(copy, 'unreadable')
    if (params.timeLeft() < (target.platform === 'x' ? STEP_NEEDS_MS.xCopy : STEP_NEEDS_MS.paidCopy)) return note(copy, 'no_time')
    const dir = join(params.workDir, `copy-${index}`)
    await mkdir(dir, { recursive: true })
    const got = await (params.acquire ?? acquireSocialVideo)(target, {
      destDir: dir, maxBytes: MAX_SOURCE_VIDEO_BYTES, sink,
      // ENG-1617 — a YouTube copy is downloaded (paid, per second): its run's wait, plus up to a minute to
      // fetch the file, ends with room to compare it.
      ...(target.platform === 'youtube' ? { allowYouTube: true, youtubeWaitMs: params.timeLeft() - STEP_NEEDS_MS.compare - YOUTUBE_FILE_FETCH_MS } : {}),
    }).catch((error: unknown) => ({ ok: false as const, code: 'indeterminate' as const, reason: (error as Error).message }))
    const run = got as { runId?: string; costUsd?: number | null }
    if (target.platform !== 'x') {
      params.costRefs.push({ provider: 'apify', externalId: run.runId ?? null, costUsd: run.costUsd ?? null, recorded: Boolean(run.runId) })
      await params.onCost?.()
    }
    if (!got.ok) return note(copy, 'not_downloaded')
    if (params.timeLeft() < STEP_NEEDS_MS.compare) return note(copy, 'no_time')
    const probed = await (params.probe ?? probeMedia)(got.path).catch(() => null)
    if (!probed?.durationSeconds || !probed.hasAudio) return note(copy, 'unreadable')
    // The same moments of both: copies are often trimmed differently, so the times are taken from
    // the shorter of the two.
    const times = [0.25, 0.5, 0.75].map((share) => Math.max(0.5, Math.min(params.original.durationSeconds, probed.durationSeconds!) * share))
    const [originalFrames, copyFrames] = await Promise.all([
      framesAt(params.original.path, times, join(params.workDir, `orig-${index}`)),
      framesAt(got.path, times, join(dir, 'f')),
    ])
    if (originalFrames.length === 0 || copyFrames.length === 0) return note(copy, 'unreadable')
    const verdict = await compareFrames(params, originalFrames, copyFrames)
    await params.onCost?.()
    note(copy, !verdict ? 'unreadable' : !verdict.same_footage ? 'different' : verdict.copy_has_clutter ? 'same_cluttered' : 'same_clean', {
      ...(verdict?.clutter ? { clutter: verdict.clutter.slice(0, 120) } : {}),
      ...(probed.width && probed.height ? { width: probed.width, height: probed.height } : {}),
    })
    if (verdict?.same_footage) matched.push({ video: copy, path: got.path, bytes: got.bytes, caption: got.caption ?? copy.caption, clean: !verdict.copy_has_clutter, width: probed.width ?? null, height: probed.height ?? null })
  }
  // A few at a time, X and YouTube first (X's are free); once a clean full-HD copy is in hand, none
  // sharper is likely, so no more are paid for.
  for (let at = 0; at < copies.length; at += COPIES_AT_ONCE) {
    if (at > 0 && matched.some((m) => m.clean && Math.min(m.width ?? 0, m.height ?? 0) >= FULL_HD_SHORT_SIDE)) break
    await Promise.all(copies.slice(at, at + COPIES_AT_ONCE).map((copy, k) => tryCopy(copy, at + k)))
  }

  const best = pickCleanCopy(matched, params.original)
  if (!best) return null
  // The earliest poster of the same footage is credited, whoever's copy is used.
  const posters = [
    { account: params.original.account, postUrl: params.original.postUrl, platform: params.original.platform, at: params.original.postedAt },
    ...matched.map((m) => ({ account: m.video.account, postUrl: m.video.postUrl, platform: m.video.platform, at: m.video.postedAt })),
  ].filter((p) => p.at).sort((a, b) => postedBy(a) - postedBy(b))
  // The credit moves to a copy only when it is KNOWN to be earlier: an undated original keeps it
  // (a dated re-upload is not proof it came first).
  const original = { account: params.original.account, postUrl: params.original.postUrl, platform: params.original.platform }
  const credit = params.original.postedAt ? posters[0] ?? original : original
  return {
    postUrl: best.video.postUrl,
    account: best.video.account,
    platform: best.video.platform,
    path: best.path,
    bytes: best.bytes,
    caption: best.caption,
    creditAccount: credit.account,
    creditPostUrl: credit.postUrl,
    creditPlatform: credit.platform,
  }
}

/**
 * When a poster's post is known to be up by. YouTube's search often gives only the day (midnight):
 * read as the END of that day, so a re-upload is not credited for being "earlier" the same day.
 */
function postedBy(poster: { platform: string; at: string | null }): number {
  const at = new Date(poster.at!).getTime()
  return poster.platform === 'youtube' && at % 86_400_000 === 0 ? at + 86_399_000 : at
}

/** One spelling per post (an X post by its id; anything else by its link without the query). */
function postKey(url: string): string {
  const x = /(?:x|twitter)\.com\/(?:[^/]+|i(?:\/web)?)\/status(?:es)?\/(\d+)/i.exec(url)
  if (x) return `x:${x[1]}`
  const tiktok = /tiktok\.com\/(?:@[^/]+\/)?(?:video|v)\/(\d+)/i.exec(url)
  if (tiktok) return `tiktok:${tiktok[1]}`
  const instagram = /instagram\.com\/(?:[^/]+\/)?(?:p|reel|reels|tv)\/([A-Za-z0-9_-]+)/i.exec(url)
  if (instagram) return `instagram:${instagram[1]}`
  // ENG-1617 — a YouTube video by its id: a watch link's id is in its query, which is dropped below.
  const youtube = youtubeVideoId(url)
  if (youtube) return `youtube:${youtube}`
  return url.split('?')[0].replace(/^https?:\/\/(www\.|m\.)?/i, '').replace(/\/$/, '').toLowerCase()
}

/** Each slot step starts only with room for itself and what follows it (compare, re-watch, writes). */
/** compare 80 s (frames + one call + the re-watch's start); a TikTok or YouTube copy ~100 s + compare; X ~10 s + compare; the search up to 90 s + an X copy. */
export const STEP_NEEDS_MS = { search: 180_000, paidCopy: 180_000, xCopy: 90_000, compare: 80_000 } as const
/** A YouTube download's file fetch after its run (`downloadYouTubeClip`: up to a minute). */
const YOUTUBE_FILE_FETCH_MS = 60_000

/**
 * ENG-1617 (review) — how much of a clip a clean-up costs it: none, a blurred mark, a later start, a
 * band cropped off, dropped. A copy replaces a clip only when its own clean-up costs no more. PURE.
 */
export function cleanUpCost(plan: Pick<CleanPlan, 'kind'>): number {
  return { clean: 0, blur: 1, trim: 2, crop: 3, drop: 4 }[plan.kind]
}

/** Small frames at the given seconds, as JPEG. */
async function framesAt(path: string, times: readonly number[], prefix: string): Promise<Buffer[]> {
  const out: Buffer[] = []
  for (const at of times) {
    const png = await extractClipFrame(path, `${prefix}-${at.toFixed(2)}.png`, at).catch(() => null)
    if (png) out.push(await sharp(png).resize({ width: 360, withoutEnlargement: true }).jpeg({ quality: 70 }).toBuffer())
  }
  return out
}

async function compareFrames(params: FindCleanCopyParams, original: Buffer[], copy: Buffer[]): Promise<z.infer<typeof compareSchema> | null> {
  const images = [
    ...original.map((b, i) => ({ base64: b.toString('base64'), mimeType: 'image/jpeg', label: `Video A, frame ${i + 1}:` })),
    ...copy.map((b, i) => ({ base64: b.toString('base64'), mimeType: 'image/jpeg', label: `Video B, frame ${i + 1}:` })),
  ]
  try {
    const completion = await (params.compare ?? callOpenRouterVisionWithFinishReason)(
      [
        'You compare two social videos from their frames (taken at a quarter, half and three quarters of each).',
        'same_footage: true only if B shows the SAME recorded footage as A (the same camera shots of the same moment),',
        'possibly cropped, re-encoded or with different overlays — not merely the same topic or the same people elsewhere.',
        'copy_has_clutter: true if B has a burned-in caption bar or title, another outlet\'s logo or handle, score or news',
        'graphics, or a platform watermark. Subtitles of the spoken words do not count. A clean picture with nothing added is false.',
        'Reply with JSON only: {"same_footage": true, "copy_has_clutter": false, "clutter": "what it is, or empty"}',
      ].join('\n'),
      images,
      'Is B the same footage as A, and is B clean?',
      // `maxRetries` counts attempts: one call, no retry.
      { model: GEMINI_FLASH_MODEL, temperature: 0, maxTokens: 2_000, responseFormat: { type: 'json_object' }, timeout: 45_000, maxRetries: 1, tag: COPY_COMPARE_TAG },
    )
    const recorded = await recordOpenRouterCost(params.service, { workspaceId: params.workspaceId, actorUserId: params.actorUserId, operation: 'reel_clean_copy', completion, ...params.link })
    params.costRefs.push({ provider: 'openrouter', externalId: completion.requestId ?? null, costUsd: completion.costUsd ?? null, recorded: recorded.recorded })
    if (completion.finishReason !== 'stop') return null
    const parsed = compareSchema.safeParse(parseAIResponse(completion.content))
    return parsed.success ? parsed.data : null
  } catch {
    params.costRefs.push({ provider: 'openrouter', externalId: null, costUsd: null, recorded: false })
    return null
  }
}
