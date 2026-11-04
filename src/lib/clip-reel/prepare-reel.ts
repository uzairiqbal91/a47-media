/**
 * ENG-1032 — make ONE morning video, in its own server slot, before the card goes out.
 *
 * Andre (5 Oct, ENG-1030): a video posts only after a person watches the FINISHED video. So it is
 * made during morning prep — download, watch and trim, write the headline, brand it, pick the cover,
 * store it — and the card shows the finished reel. Phase 0 measured ~50 s typical, ~80 s worst for
 * one video, so each video gets its own 5-minute slot and there is no video worker.
 *
 * The rules this enforces, each settled on 5 Oct:
 *  - the per-client-per-day cap ($2.50), from RECORDED costs, checked before any spend;
 *  - a failed download is retried once; a failed watch call is retried once (in `watchReel`);
 *  - a clip with no sound is skipped; a source over 5 minutes (or under 8 s) is skipped;
 *  - credit in the caption only — the reel carries none;
 *  - every cost is named on the row (`cost_refs`) so the cap and the audit read the ledger.
 *
 * A video that cannot be made is `failed` or `skipped` with a plain-English reason the card shows;
 * it is never silently swapped for something else. The item stays pending: confirmation holds it
 * until a person approves the finished video (`decideConfirmation`, ENG-1030).
 */
import { knowledgeBriefExcerpt, loadKnowledgeBrief } from '@/lib/knowledge/brief-delivery'
import { reelBrandRules } from '@/lib/clip-reel/reel-brand-rules'
import {
  backgroundWorkGate,
  chargeBackgroundWork,
  refundWorkspaceCharge,
  type WorkspaceChargeResult,
} from '@/lib/usage/workspace-billing'
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { ledgerLinkColumns } from '@/lib/costs/record-vendor-cost'

import { loadBrandIdentity } from '@/lib/brand/brand-identity'
import { morningStyleSetId } from '@/lib/brand/style-choice'
import { MAX_SOURCE_VIDEO_BYTES } from '@/lib/agent/watch-video'
import { acquireSocialVideo, classifyReelSourceUrl } from '@/lib/ingest/social-post-media'

import type { KeepClearBand, ReelTemplateId } from './brand-reel-layout'
import { ComposeError, FFMPEG_TIMEOUT_MS, extractClipFrame, probeMedia } from './compose-seventy-thirty'
import { getCandidate, updateCandidate } from './candidate-store'
import { cropClip, planPatches, repostCreditedHandles, shiftBands, withoutPatched, type CleanPlan, type ClutterPatch } from './clean-copy'
import { createClipReelContentOutput, updateClipReelContentOutput } from './create-reel-output'
import { loadReelBranding } from './reel-brand'
import { BUILT_IN_NAMES, resolveReelStyle, type ResolvedReelStyle } from './reel-style-store'
import { claimChatReelForMake, refundChatReel, settleChatReelCharge } from './chat-reel-store'
import { writeReelCopy } from './reel-copy'
import { MONTAGE_MAX_SECONDS, MONTAGE_MIN_CLIP_SECONDS, joinMontage, montageCanvas, montageClutter, montageKeepClear, montageLogoCorners, planMontageCuts, type MontageClip } from './montage'
import { pickCoverFrame, type ChooseActionFrame } from './reel-cover'
import { COVER_CLEAN_ESTIMATE_USD, COVER_CLEAN_LEDGER_OPERATION, COVER_LOOK_MIN_MS, PASTED_COVER_CLEANED_NOTE, cleanCheckedCover, coverCleanMask, keepsPastedCover, stillToClip, type CoverMask } from './reel-cover-clean'
import { lookAtCover, pickActionFrame, type LookResult } from './cover-look'
import { recordOpenRouterCost } from '@/lib/ai/openrouter-cost-ledger'
import { addCostAttribution, withCostAttribution } from '@/lib/ai/cost-attribution-context'
import { REEL_MAX_SOURCE_SECONDS, REEL_MAX_WINDOW_SECONDS, REEL_MIN_SECONDS, REEL_MIN_SOURCE_SECONDS, burnedInWordRows, hasOwnSubtitles, ownTextShowing, showsBurnedInWords, watchReel, type ClutterItem, type ReelCostRef, type ReelWatchResult, type TimedRows } from './reel-watch'
import { cleanByStored, storedBreaksOf } from './clip-edges'
import { STORY_GONE_REASON, claimReel, costRefRows, reelEditParts, reelLedgerLink, updateReel, type EditorialReelRow, type MontageClipRecord, type ReelCreditPlatform, type ReelSourcePlatform } from './reel-store'
import { renderBrandReel } from './render-brand-reel'
import { withRenderSlot } from './render-gate'
import { KEPT_SOURCE_SAFE_BYTES, SHRINK_MAX_MS, planKeptCopy, rebaseOntoCut, shrinkForKeeping, shrinkLimitMs, shrinkNeedsMs, smallerCopyFrame, type KeepResult, type KeptCut, type KeptSource } from './keep-source'
import { deleteStoredReel, storeClipReel, type StoredReel } from './store-reel'
import { reportOpsAlert } from '@/lib/ops/report-ops-alert'
import { isApifyQuotaError, reportApifyQuotaExhausted } from '@/lib/ops/apify-quota'
import { deleteVideoFromStorage, uploadVideoToStorage, type StorageProvider } from '@/lib/storage/upload-video'
import { dispatchReelPrep } from './reel-dispatch'
import { TRANSIENT_VIDEO_BUCKET } from '@/lib/workspace/workspace-references'
import { parseUploadObjectPath } from '@/lib/agent/chat-video-upload'
import { handleFromPostUrl } from './reel-limits'
import { overVideoBudget, videoSpendForDay, VIDEO_DAILY_CAP_USD } from './video-budget'
import { renderKitVideoPage } from './kit-video-page'
import { cleanFromBands, morningKitFor, morningReelCents, morningVideoKitsEnabled, ownTextRows } from './morning-kit'
import { renderKitReelSequence } from './kit-reel-sequence'
import { shiftLayoutParts, storedLayoutParts, type ReelLayoutPart } from './reel-layout-parts'
import { isTemplateKit, reelPageForClip, videoKitSchema } from './video-kit'
import { presetIdOf } from './video-kit-presets'
import { resolveVideoKit, type ResolvedVideoKit } from './video-kit-store'
import { cachedSubtitleWords, joinedSubtitleSkipReason, ownSubtitleSpans, subtitleSkipReason, subtitleWordsCache, transcribeReelWindow, wordsOutside, type SpokenWord } from './reel-subtitles'

/** ENG-1173 — seconds kept either side of the window when a clip is cropped (room for a trim change). */
const CROP_PAD_SECONDS = 3
/** What a crop must leave for itself (up to a minute) and the copy writing after it (~60 s). */
const COPY_NEEDS_MS = 60_000
const CROP_AND_COPY_NEEDS_MS = 60_000 + COPY_NEEDS_MS
/** ENG-1176 — the least time a montage join is started with (it is then given what is left, up to 90 s). */
const MONTAGE_JOIN_NEEDS_MS = 30_000
const MONTAGE_JOIN_MAX_MS = 90_000
/** Vercel Fluid compute at 3009 MB, GB-seconds — the same rate the 70/30 compositor records. */
const COMPOSE_USD_PER_SECOND = 0.0000185 * 3
const GUIDELINES_MAX_CHARS = 3_000
/** Where `uploadVideoToStorage` keeps videos on the Supabase provider. */
const KEPT_SOURCE_BUCKET = 'ai_videos'

/**
 * A video made inside the per-minute sweep's slot, which does other work first; this leaves room to
 * record the outcome. A retry is only started while enough of the slot is left for it AND the steps
 * after it — a retry that the slot kills loses the costs it caused and leaves the video stuck
 * "making" (review of ENG-1032).
 */
export const PREPARE_BUDGET_MS = 280_000
/**
 * ENG-1463 — a video handed to a slot of its own (the hand-off POST, a chat make): the route runs up
 * to 450 s since ENG-1323, so it gets 420 s like a long video's planning slot, under the 8-minute
 * stale line. Staging, 20 Oct: a 50.8 s reel from a full-HD clip rendered in ~150 s and did not fit 280 s.
 */
export const OWN_SLOT_BUDGET_MS = 420_000
/**
 * A download retry starts only when the first attempt failed fast (Phase 0's "fetch failed" came back
 * in seconds): 200 s left covers a second attempt that also fails fast plus watch, copy and compose.
 * A first attempt that hung for its full 75 s actor wait + 90 s download is not retried.
 */
const DOWNLOAD_RETRY_NEEDS_MS = 200_000
/** What has to fit AFTER the watch: one copy attempt (60 s), the compose (~60 s), cover + store (~30 s). */
const AFTER_WATCH_MS = 150_000
/** ENG-1317 — the most the clean-edges step after a watch may take (a transcript and a scene look). */
const CLEAN_EDGES_MAX_MS = 45_000
/** What the clean-edges step leaves for the late keep of a too-large file (review of #1704). */
const LATE_KEEP_RESERVE_MS = 60_000
/** A watch retry starts only with at least this long for itself on top of what follows it. */
const WATCH_RETRY_MIN_MS = 60_000
/** A copy retry starts only with room for itself (60 s) and the compose, cover and store after it. */
const COPY_RETRY_NEEDS_MS = 150_000
/**
 * ENG-1154 — the slot a render needs, sized to a REAL render (~35 s alone, measured on production
 * 7–8 Oct), not to ffmpeg's worst case: a render, or its one retry, starts only with this much left,
 * and a queued render stops waiting in time to keep it. Each render's own ffmpeg limit is what is
 * left minus the cover and the store, capped at `FFMPEG_TIMEOUT_MS`, so the slot never kills it.
 */
const AFTER_RENDER_MS = 40_000
const RENDER_NEEDS_MS = 35_000 + AFTER_RENDER_MS
/**
 * A render's ffmpeg limit grows with the reel, still inside the slot: a 60 s chat reel timed out at
 * 120 s (10 Oct). ENG-1463 — a full-HD clip renders at ~3 s per second of reel (staging, 20 Oct: 50.8 s
 * in ~150 s, and 161 s timed out once), so a long reel gets 4 s a second.
 * ENG-1698 — production renders slower: a wide full-HD clip took 118 s for a 25.8 s reel (22 Oct,
 * ~4.6 s a second), and a 33 s reel from one ran out of its 133 s twice (26 Oct). 6 s a second.
 */
const RENDER_MS_PER_REEL_SECOND = 6_000
export function renderLimitMs(reelSeconds: number, timeLeftMs: number): number {
  return Math.min(Math.max(FFMPEG_TIMEOUT_MS, Math.ceil(reelSeconds * RENDER_MS_PER_REEL_SECOND)), timeLeftMs - AFTER_RENDER_MS)
}
/**
 * ENG-1698 review — the most a slot of its own can give a render: its budget less a download and
 * watch (~100 s, 10 s spare) and the cover and store. A long reel's full limit (360 s for 60 s) is
 * more than that, so being made again in a fresh slot would only cut it short the same way.
 */
const OWN_SLOT_RENDER_MS = OWN_SLOT_BUDGET_MS - 110_000 - AFTER_RENDER_MS
/** ENG-1460 — the slot, not the reel, set this render's limit: it was cut below what the reel is given, and a slot of its own would give it more. PURE. */
export function renderSqueezed(reelSeconds: number, timeLeftMs: number): boolean {
  const full = Math.max(FFMPEG_TIMEOUT_MS, Math.ceil(reelSeconds * RENDER_MS_PER_REEL_SECOND))
  return renderLimitMs(reelSeconds, timeLeftMs) < Math.min(full, OWN_SLOT_RENDER_MS)
}
/** ENG-1460 / ENG-1463 — the pace a full-HD clip renders at (~3 s a second of reel); `RENDER_MS_PER_REEL_SECOND` is the limit's. */
const RENDER_PACE_MS_PER_REEL_SECOND = 3_000
/** ENG-1463 — what a render of this reel needs: its pace, never less than `RENDER_NEEDS_MS`, and the cover and store after it. PURE. */
export function renderNeedsMs(reelSeconds: number): number {
  return Math.max(RENDER_NEEDS_MS, Math.ceil(reelSeconds * RENDER_PACE_MS_PER_REEL_SECOND) + AFTER_RENDER_MS)
}
/**
 * ENG-1460 — what must be left after the watch for a reel of this length: the copy, the subtitles'
 * transcript (ENG-1463), its render at the full-HD pace, the cover and the store. A long reel needs
 * more than `AFTER_WATCH_MS` (prod, 20 Oct: the late keep of an 86 s full-HD clip took the slot down
 * to 150 s, the copy took ~45 s, and the render was given 63 s). PURE.
 */
export function afterWatchNeedsMs(reelSeconds: number): number {
  return Math.max(AFTER_WATCH_MS, COPY_NEEDS_MS + SUBTITLES_NEED_MS + renderNeedsMs(reelSeconds))
}
/**
 * ENG-1468 — a clip too large to keep before the render (a long full-HD one, whose copy cannot finish
 * in time) is kept once the reel is made, whole and with its shorter side at 720 px (`smallerCopyFrame`):
 * a cheaper copy on the same timeline, so a later headline, trim or style change can re-render the reel.
 * What that copy leaves of the slot: its upload and the row's update.
 */
const AFTER_REEL_KEEP_RESERVE_MS = 25_000
/**
 * ENG-1460 — a morning reel that runs out of time is queued again and handed to a fresh slot to be
 * made from the start (the sweep takes it if that hand-off is lost) — once. A second run out of time
 * fails it.
 */
const MORNING_REEL_MAX_ATTEMPTS = 2
/** ENG-1180 — the transcription's own share: cut, upload, Whisper, delete. */
const SUBTITLES_NEED_MS = 30_000
/** What must be left once the join is done: keeping the joined file, the copy and the render. */
const MONTAGE_AFTER_JOIN_MS = RENDER_NEEDS_MS + COPY_NEEDS_MS + 20_000
/** ENG-1177 — the cover clean-up starts only with room for the edit, the cover's own render and the store. */
const COVER_EDIT_MIN_MS = 45_000
const COVER_EDIT_MAX_MS = 90_000
const COVER_STILL_RENDER_MS = 30_000
const COVER_SLACK_MS = 15_000
// ENG-1177 — and a look before the clean-up and one after it.
const COVER_CLEAN_NEEDS_MS = COVER_EDIT_MIN_MS + 2 * COVER_LOOK_MIN_MS + COVER_STILL_RENDER_MS + AFTER_RENDER_MS + COVER_SLACK_MS
/** The look that picks the main-action frame, when the watch's moment is not in the reel. */
const COVER_PICK_MS = 20_000
/** What that look is assumed to cost before it runs (Gemini Flash, eight small frames: well under a cent). */
const COVER_PICK_ESTIMATE_USD = 0.01
const isRenderTimeout = (error: unknown) => error instanceof ComposeError && /timed out/i.test(error.message)
/** ENG-1873 — an ffmpeg step `execFile` stopped at its `timeout` (it is killed, and the error says so). PURE. */
export const killedByItsLimit = (error: unknown): boolean =>
  Boolean(error && typeof error === 'object' && (error as { killed?: unknown }).killed === true)

/**
 * ENG-1288 (V12 M2) — a morning reel drawn in a video style: the style's reel page over the window,
 * cropped clear of the bands the watch saw, with the words heard as the style's subtitles. Shaped
 * like the reel renderer's result for the steps after it (no layout: the style places everything).
 */
async function renderKitReel(kit: ResolvedVideoKit, params: {
  clipPath: string
  workDir: string
  outPath: string
  sourceWidth: number
  sourceHeight: number
  startSeconds: number
  durationSeconds: number
  branding: Awaited<ReturnType<typeof loadReelBranding>>
  headline: string
  /** ENG-1625 — the line of context, drawn under the headline inside the style's headline space when it has room. */
  contextLine?: string | null
  keepClear?: KeepClearBand[]
  spokenWords: SpokenWord[] | null
  clutter: readonly ClutterItem[]
  brandName: string
  timeoutMs: () => number
  /** ENG-1337 — the clip shows its own subtitles in the window; where (fractions of the height), when known. */
  ownSubtitles?: { rows: Array<{ top: number; bottom: number }> | null }
  /** ENG-1338 — the reel is one clip (not a montage): its keep-clear rows are that clip's own. */
  oneClip?: boolean
  /** ENG-1442 — the drawn file shows its own subtitles at rows not known (a montage): kept whole in view. */
  wordsUnplaced?: boolean
  /** ENG-1338 — that clip's own words showing in the window (`ownTextShowing`: fractions of the height, this file's seconds). */
  ownText?: TimedRows
  /** ENG-1856 — whose cost a template's subject look is (the reel's owner). */
  publisherId?: string
  /** ENG-1856 review — a template's subject looks, kept across a timed-out render's retry. */
  trackCache?: Map<string, Promise<Array<{ t: number; x: number; y: number }> | null>>
  /** ENG-1858 — parts of the reel in another of the template's layouts. */
  partLayouts?: readonly ReelLayoutPart[]
}) {
  const words = params.spokenWords
  const end = params.startSeconds + params.durationSeconds
  // Only what shows inside the window is cropped around (an end-screen banner elsewhere is not).
  const bands = params.clutter.filter((c) => (c.from_seconds == null || c.from_seconds < end) && (c.to_seconds == null || c.to_seconds > params.startSeconds))
  const subtitled = Boolean(kit.kit.subtitles.show && words?.length)
  const clip = {
    path: params.clipPath,
    startSeconds: params.startSeconds,
    endSeconds: params.startSeconds + params.durationSeconds,
    hasAudio: true,
    ...(params.ownSubtitles ? { ownSubtitles: true, ...(params.ownSubtitles.rows ? { ownSubtitleRows: params.ownSubtitles.rows.map((r) => ({ top: r.top * params.sourceHeight, bottom: r.bottom * params.sourceHeight })) } : {}) } : {}),
    // ENG-1442 — its captions and own subtitles are never framed out of the box.
    ...cleanFromBands(params.sourceWidth, params.sourceHeight, bands, params.keepClear ?? [], params.wordsUnplaced ? null : params.ownSubtitles ? params.ownSubtitles.rows : undefined),
    // ENG-1338 — the clip's own words (a headline card, a name banner): our subtitles stay above them.
    // Not on a montage: its keep-clear is every clip's, and one clip's banner would move them all.
    ...(params.oneClip ? ownTextRows(params.sourceHeight, params.keepClear ?? [], params.ownText) : {}),
  }
  const colours = { accent: params.branding.colors.accentHex, ground: params.branding.colors.groundHex, ink: params.branding.colors.inkHex }
  // ENG-1856 — a reel template: its title, main page and end card in sequence, its landscape fit.
  if (isTemplateKit(kit.kit)) {
    const made = await renderKitReelSequence({
      kit: kit.kit,
      format: 'reel',
      colours,
      text: { brandName: params.brandName, headline: params.headline, page: { index: 1, total: 1 }, ...(params.contextLine ? { context: params.contextLine } : {}) },
      logo: params.branding.logo?.png ?? null,
      brandHeadingFont: params.branding.fontFamily,
      still: null,
      clips: [clip],
      clipShape: { width: params.sourceWidth, height: params.sourceHeight },
      words: subtitled && words ? words : null,
      subtitleColours: params.branding.colors,
      outPath: params.outPath,
      workDir: params.workDir,
      timeoutMs: params.timeoutMs,
      headlineOffClipWords: true,
      ...(params.publisherId ? { publisherId: params.publisherId } : {}),
      ...(params.trackCache ? { trackCache: params.trackCache } : {}),
      ...(params.partLayouts?.length ? { partLayouts: params.partLayouts } : {}),
    })
    return {
      path: params.outPath,
      durationSeconds: made.seconds,
      // Review — a title card that drew the headline counts, though the main page left it off.
      headlineLeftOut: !made.headlineShown && made.warnings.some((w) => w.includes('The headline is not drawn')) ? 'own_words' as const : null,
      headlineOverflow: made.warnings.some((w) => w.includes('The headline is longer than its space')),
      contextShown: made.contextShown,
      subtitles: subtitled && words ? { cues: words.length, spans: wordSpans(words) } : null,
      layout: null,
    }
  }
  const { seconds, warnings, drawn } = await renderKitVideoPage({
    // ENG-1548 — wide footage takes the style's wide page when it has one.
    page: reelPageForClip(kit.kit, { width: params.sourceWidth, height: params.sourceHeight }),
    format: 'reel',
    colours,
    text: { brandName: params.brandName, headline: params.headline, page: { index: 1, total: 1 }, ...(params.contextLine ? { context: params.contextLine } : {}) },
    logo: params.branding.logo?.png ?? null,
    brandHeadingFont: params.branding.fontFamily,
    // The style's top picture needs a checked story photo; a morning reel has none, so the clip fills the page.
    still: null,
    clips: [clip],
    subtitles: subtitled && words ? { kit: kit.kit.subtitles, colours: params.branding.colors, wordsFor: async () => words } : null,
    outPath: params.outPath,
    workDir: params.workDir,
    timeoutMs: params.timeoutMs,
    label: 'reel page',
    // ENG-1633 — our headline never sits on the clip's own words (a name banner, a title card, its own
    // subtitles): moved clear inside its space, or left off when none is left (as chat reels, ENG-1602).
    headlineOffClipWords: true,
  })
  return {
    path: params.outPath,
    durationSeconds: seconds,
    headlineLeftOut: warnings.some((w) => w.startsWith('The headline is not drawn')) ? 'own_words' as const : null,
    headlineOverflow: warnings.some((w) => w.startsWith('The headline is longer than its space')),
    contextShown: drawn.contextDrawn,
    // When words are on screen, so the cover is picked between them.
    subtitles: subtitled && words ? { cues: words.length, spans: wordSpans(words) } : null,
    layout: null,
  }
}

/**
 * ENG-1337 — a subtitle band's rows moved into a top/bottom crop's frame, kept even when the crop took
 * them all (then empty: top = bottom). PURE.
 */
export function cropRows(band: { top: number; bottom: number }, crop: { top: number; bottom: number }): { top: number; bottom: number } {
  const keep = 1 - crop.top - crop.bottom
  if (!(keep > 0)) return { top: band.top, bottom: band.bottom }
  const top = Math.min(1, Math.max(0, (band.top - crop.top) / keep))
  return { top, bottom: Math.max(top, Math.min(1, Math.max(0, (band.bottom - crop.top) / keep))) }
}

/** The stretches of the reel with words on screen (words less than a second apart run together). PURE. */
export function wordSpans(words: readonly SpokenWord[], gapSeconds = 1): Array<{ from: number; to: number }> {
  const spans: Array<{ from: number; to: number }> = []
  for (const w of [...words].sort((a, b) => a.start - b.start)) {
    const last = spans.at(-1)
    if (last && w.start - last.to < gapSeconds) last.to = Math.max(last.to, w.end)
    else spans.push({ from: w.start, to: w.end })
  }
  return spans
}

/** ENG-1288 review — the bands a kept reel was drawn around (its own frame), or none. */
function readRenderClutter(analysis: unknown): ClutterItem[] {
  const value = (analysis as { render_clutter?: unknown } | null)?.render_clutter
  return Array.isArray(value) ? value.filter((c): c is ClutterItem => typeof c?.top === 'number' && typeof c?.bottom === 'number') : []
}

export type PrepareReelOutcome =
  | { status: 'ready'; reelId: string; contentOutputId: string }
  | { status: 'skipped' | 'failed'; reelId: string; reason: string }
  /** ENG-1460 — out of time on its first attempt: queued again and handed to a fresh slot, nothing failed. */
  | { status: 'requeued'; reelId: string; reason: string }
  | { status: 'not_claimed'; reelId: string }

interface ItemContext {
  ownerUserId: string
  brandName: string
  template: ReelTemplateId
  /** ENG-1175 — the style this video is made in (the brand's default, or the reviewer's switch). */
  style: ResolvedReelStyle
  /**
   * ENG-1288 — the video style (kit) a morning reel is drawn in, with MORNING_VIDEO_KITS_ENABLED on;
   * null = the reel look above (a chat reel, the switch off, or a reel made before the switch).
   */
  kit: ResolvedVideoKit | null
  /** The story was dropped, or the day paused or cancelled: the video is not worth paying for. */
  storyGone: boolean
  /** The story is still to come (pending, queued or held), so its video may still change. */
  storyOpen: boolean
}

/**
 * ENG-1856 — the reel template a chat reel follows. A style the operator named wins: a template of
 * that name is used, and any other named style (a learned or built-in look) keeps the reel look, never
 * overridden by the brand's default template (review). With no style named, or a name that matches
 * nothing, the brand's default is used when it is a template.
 */
async function chatTemplateKit(service: SupabaseClient, workspaceId: string, named: string | null, namedLook: string | null): Promise<ResolvedVideoKit | null> {
  if (!morningVideoKitsEnabled()) return null
  try {
    const wanted = named ? await templateIdByName(service, workspaceId, named) : null
    if (wanted) {
      const resolved = await resolveVideoKit(service, workspaceId, 'reel', wanted)
      if (!resolved.wantedMissing && resolved.ref === wanted && isTemplateKit(resolved.kit)) return resolved
    }
    if (namedLook) return null
    const resolved = await resolveVideoKit(service, workspaceId, 'reel', null)
    return isTemplateKit(resolved.kit) ? resolved : null
  } catch {
    return null
  }
}

/**
 * ENG-1856 review — the brand's reel TEMPLATE (a confirmed reel video style with a sequence or a
 * landscape fit) a chat request names: an exact name first, then the longest name that matches, so a
 * template "News" never takes "breaking news style" from a "Breaking News" one. Other kits never match.
 */
async function templateIdByName(service: SupabaseClient, workspaceId: string, name: string): Promise<string | null> {
  const wanted = name.trim().toLowerCase().replace(/\s+(style|template)$/, '')
  if (!wanted) return null
  const { data } = await service.from('brand_reel_styles').select('id, name, kit').eq('client_workspace_id', workspaceId).eq('status', 'confirmed').not('kit', 'is', null)
  return pickTemplateByName((data ?? []) as Array<{ id: string; name: string | null; kit: unknown }>, wanted)
}

/** The row a wanted name picks among a brand's styles: reel templates only, exact name first, then the longest match. PURE. */
export function pickTemplateByName(rows: ReadonlyArray<{ id: string; name: string | null; kit: unknown }>, wanted: string): string | null {
  const templates = rows.flatMap((row) => {
    const kit = videoKitSchema.safeParse(row.kit)
    const label = (row.name ?? '').trim().toLowerCase().replace(/\s+(style|template)$/, '')
    return kit.success && kit.data.format === 'reel' && isTemplateKit(kit.data) && label ? [{ id: row.id, label }] : []
  })
  const exact = templates.find((t) => t.label === wanted)
  if (exact) return exact.id
  const partial = templates.filter((t) => t.label.includes(wanted) || wanted.includes(t.label)).sort((a, b) => b.label.length - a.label.length)
  return partial[0]?.id ?? null
}

async function loadItemContext(service: SupabaseClient, reel: EditorialReelRow): Promise<ItemContext> {
  // ENG-1182 — a chat reel: the person who asked, the style they named (else the brand's default),
  // and no story card to be dropped or posted from under it.
  if (reel.origin === 'chat') {
    const { data: workspace } = await service.from('client_workspaces').select('name, brand_kit_id').eq('id', reel.client_workspace_id).maybeSingle()
    if (!reel.requested_by) throw new Error('the person who asked for this video could not be read')
    const named = typeof reel.chat_request?.style === 'string' ? reel.chat_request.style : null
    const wanted = named ? await styleRefByName(service, reel.client_workspace_id, named) : null
    const style = await resolveReelStyle(service, reel.client_workspace_id, (workspace as { brand_kit_id?: string | null } | null)?.brand_kit_id ?? null, wanted)
    return {
      ownerUserId: reel.requested_by,
      brandName: (workspace as { name?: string } | null)?.name ?? 'this brand',
      template: style.template,
      style,
      // ENG-1856 — a chat reel follows the brand's reel TEMPLATE when it has one (a template named in
      // chat, else its default unless another look was named); other brands keep the reel look above.
      kit: await chatTemplateKit(service, reel.client_workspace_id, named, wanted),
      storyGone: false,
      storyOpen: true,
    }
  }
  const [{ data: routine }, { data: workspace }, { data: item, error: itemError }] = await Promise.all([
    service.from('daily_plans').select('routine_id, editorial_routines(owner_user_id)').eq('id', reel.plan_id).maybeSingle(),
    service.from('client_workspaces').select('name, brand_kit_id').eq('id', reel.client_workspace_id).maybeSingle(),
    service.from('daily_plan_items').select('execution_status, decision').eq('id', reel.plan_item_id).maybeSingle(),
  ])
  const owner = (routine as { editorial_routines?: { owner_user_id?: string } | null } | null)?.editorial_routines?.owner_user_id
  if (!owner) throw new Error('the routine behind this video could not be read')
  // A failed read is an error (the video fails honestly and can be retried), never "the story was dropped".
  if (itemError) throw new Error(`the story behind this video could not be read: ${itemError.message}`)
  const story = item as { execution_status?: string; decision?: string | null } | null
  // ENG-1036 — the brand's chosen reel style, read by the workspace's own kit id
  // (`client_workspaces.brand_kit_id`, the key Brand Setup writes by). Template 1 when none is chosen.
  // ENG-1175 — the style: a reviewer's switch, else the style this reel was already made in (an edit
  // keeps its look), else the brand's default (a learned style or the built-in template).
  const edit = reel.content_output_id ? reel.edit : null
  // ENG-1547 — a first make can take the style set whose tags match the story. An edit keeps its look.
  let matchedSetId: string | null = null
  if (!edit && morningVideoKitsEnabled()) {
    try {
      matchedSetId = await morningStyleSetId(service, reel.client_workspace_id, [reel.headline, reel.source_caption].filter(Boolean).join('\n'))
    } catch {
      matchedSetId = null
    }
  }
  const kit = await morningKitFor(service, reel, edit, matchedSetId)
  // ENG-1846 — a style switch may come with other changes in one edit.
  const styleRef = reelEditParts(edit).style
  const wanted = kit ? null : styleRef !== undefined
    ? styleRef
    : edit ? reel.style_id ?? (reel.template ? `builtin:${reel.template}` : null) : null
  const resolved = await resolveReelStyle(service, reel.client_workspace_id, (workspace as { brand_kit_id?: string | null } | null)?.brand_kit_id ?? null, wanted)
  // ENG-1288 review — a switch to a ready-made video style with the video styles off is refused, never
  // quietly made in the old look.
  const style = !kit && styleRef !== undefined && presetIdOf(styleRef) ? { ...resolved, wantedMissing: true } : resolved
  const template = style.template
  return {
    ownerUserId: owner,
    brandName: (workspace as { name?: string } | null)?.name ?? 'this brand',
    template,
    style,
    kit,
    // `swap` = a backup is standing in for this story, so its video is not wanted either.
    storyGone: !story || story.execution_status === 'cancelled' || story.decision === 'drop' || story.decision === 'swap',
    storyOpen: Boolean(story && ['pending', 'queued', 'held'].includes(story.execution_status ?? '')),
  }
}

// ENG-1609 — every vendor call making this reel (the watch, the words, the checks) is recorded
// against its workspace, owner, plan item or chat task once the reel row is claimed.
export async function prepareReel(
  ...args: Parameters<typeof prepareReelInScope>
): ReturnType<typeof prepareReelInScope> {
  return withCostAttribution(null, () => prepareReelInScope(...args), args[1])
}

async function prepareReelInScope(
  service: SupabaseClient,
  reelId: string,
  now = new Date(),
  options: { deadlineMs?: number; chat?: boolean } = {},
): Promise<PrepareReelOutcome> {
  // ENG-1463 — no deadline given: the video has this slot to itself.
  const deadline = options.deadlineMs ?? Date.now() + OWN_SLOT_BUDGET_MS
  const timeLeft = () => deadline - Date.now()
  // ENG-1182 — a chat reel's make step: the same maker, its clip already found and watched (B1).
  const reel = options.chat ? await claimChatReelForMake(service, reelId, now) : await claimReel(service, reelId, now)
  if (!reel) return { status: 'not_claimed', reelId }
  const chat = reel.origin === 'chat'
  /** The key a reel's recorded costs are named by: its plan item, or (chat) the reel itself. */
  const costKey = reel.plan_item_id ?? reel.id

  // ENG-1039 — a reviewer's change to a FINISHED video. Its failure keeps the previous video.
  const edit = reel.content_output_id ? reel.edit : null
  /**
   * ENG-1148 — a swap asked for on a video that FAILED (nothing was ever finished, so it is not an
   * edit): made like a first video — charged, refunded if it fails, failing as `failed` — but from the
   * clip the reviewer gave (an uploaded file, or another link), never the post that failed.
   */
  const rescue = !reel.content_output_id && reel.edit?.kind === 'swap' ? reel.edit : null
  const swap = edit?.kind === 'swap' ? edit : rescue
  /** ENG-1846 — what the reviewer changed (one part, or several made in this one render). */
  const asked = reelEditParts(edit)
  /**
   * ENG-1503 — the watched candidate this make reuses: the reel's own on a first make, or the day's clip
   * a reviewer picked (`swap.candidate_id`), whose kept file, window and clutter plan the hunt already
   * made (no second download or watch, and its crop and blur kept).
   */
  const watchedCandidateId = swap ? swap.candidate_id ?? null : reel.candidate_id
  // A rescue keeps the failed attempt's recorded costs: they count toward the day's cap and the audit.
  // ENG-1460 — so does a morning reel's second attempt after the first ran out of time.
  const costRefs: ReelCostRef[] = [...(edit || rescue || (!chat && (reel.attempts ?? 1) > 1) ? readCostRefs(reel.cost_refs) : [])]
  let stored: StoredReel | null = null
  let ownerUserId: string | null = null
  /** ENG-1144 — this attempt's charge, given back (same ref) if no reel comes of it. */
  let reelCharge: WorkspaceChargeResult | null = null
  /** ENG-1289 — the charge is on the row (`chat_charge`), so its refund is marked there first (once). */
  let chargeOnRow = false
  /** ENG-1176 — the clips this reel cut together (null for one clip). */
  let montage: Montage | null = null
  /** ENG-1182 — the piece exists (the chat offers it): a later failure never refunds a chat reel. */
  let pieceMade = false
  const finish = async (status: 'skipped' | 'failed', reason: string): Promise<PrepareReelOutcome> => {
    if (stored) await removeStored(service, reel.id, stored)
    if (reelCharge && reelCharge.status === 'ok' && !reelCharge.alreadyCharged) {
      if (chargeOnRow) await refundChatReel(service, { id: reel.id, chat_charge: reelCharge }, status, 'Morning video reel')
      else await refundWorkspaceCharge(service, reelCharge, `Morning video reel refund — ${status}`)
      reelCharge = null
    }
    if (edit) {
      await updateReel(service, reel.id, { status: 'ready', edit: null, edit_error: reason, cost_refs: costRefRows(costRefs) })
      return { status: 'failed', reelId: reel.id, reason }
    }
    await updateReel(service, reel.id, { status, error: reason, cost_refs: costRefRows(costRefs), ...(rescue ? { edit: null, edit_error: null } : {}) })
    // ENG-1182 — a chat reel's usage was charged when the operator asked: given back — unless its piece
    // was already made (the chat offers it; a failure after that is bookkeeping, not a lost reel). Its
    // kept clip is no one's once no reel will come of it.
    if (chat && !pieceMade) {
      await refundChatReel(service, reel as never, reason)
      if (reel.source_storage_path && reel.source_storage_provider) {
        await deleteVideoFromStorage(reel.source_storage_path, reel.source_storage_provider as StorageProvider, service).catch(() => undefined)
      }
    }
    // ENG-1176 — the montage's other clips were kept only for this reel.
    await freeMontageClips(service, reel)
    return { status, reelId: reel.id, reason }
  }
  /** ENG-1460 — a clip this attempt kept itself (never a watched candidate's, which it only borrows). */
  let ownKept: KeptSource | null = null
  /** ENG-1460 — this attempt freed the watched candidate's (and its montage's) files: no other attempt can reuse them. */
  let usedUpWatchedClips = false
  /** ENG-1460 — the last render started with less time than the reel is given (the slot ran short). */
  let renderWasSqueezed = false
  /**
   * ENG-1460 — a morning reel out of time on its first attempt is queued again, not failed (prod,
   * 20 Oct: A47 News lost its morning reel to a 63 s render on a slow morning), and handed to a slot
   * of its own to be made from the start. This attempt's charge is given back (the next is charged
   * under its own key), its costs stay on the row, and only a clip it kept itself is deleted: a
   * watched candidate's clip, cleaned and trimmed, stays for the next attempt. Once this attempt has
   * freed those clips (its own cropped or joined copy replaced them), the next could only start from
   * the raw post, so it fails as before.
   */
  const outOfTime = async (reason: string): Promise<PrepareReelOutcome> => {
    if (chat || edit || rescue || usedUpWatchedClips || (reel.attempts ?? 1) >= MORNING_REEL_MAX_ATTEMPTS) return finish('failed', reason)
    console.warn('[prepare-reel] out of time; queued to be made again', { reelId: reel.id, attempt: reel.attempts, reason })
    if (stored) await removeStored(service, reel.id, stored)
    if (reelCharge && reelCharge.status === 'ok' && !reelCharge.alreadyCharged) {
      if (chargeOnRow) await refundChatReel(service, { id: reel.id, chat_charge: reelCharge }, 'requeued', 'Morning video reel')
      else await refundWorkspaceCharge(service, reelCharge, 'Morning video reel refund — requeued')
      reelCharge = null
    }
    if (ownKept) await deleteVideoFromStorage(ownKept.source_storage_path, ownKept.source_storage_provider as StorageProvider, service).catch(() => undefined)
    await updateReel(service, reel.id, {
      status: 'queued',
      claimed_at: null,
      cost_refs: costRefRows(costRefs),
      source_storage_path: null,
      source_storage_provider: null,
      source_video_url: null,
    })
    // A fresh slot now; if the hand-off is lost, the sweep takes the row once its grace has passed.
    await dispatchReelPrep([reel.id]).catch(() => undefined)
    return { status: 'requeued', reelId: reel.id, reason }
  }
  // Written after every paid step, so a slot that dies part-way leaves the costs it caused on the row
  // for the cap and the audit — never an empty list that reads as $0.
  const saveCosts = () => updateReel(service, reel.id, { cost_refs: costRefRows(costRefs) }).catch(() => undefined)

  let workDir: string | null = null
  try {
    // The cap, from what is already recorded today, BEFORE any spend. A chat reel is outside the
    // morning's cap, and its usage was charged when the operator asked (ENG-1182).
    const spend = chat ? null : await videoSpendForDay(service, reel.client_workspace_id, reel.plan_date as string)
    if (spend && overVideoBudget(spend)) {
      return finish('skipped', `Today's video budget ($${VIDEO_DAILY_CAP_USD.toFixed(2)}) for this client is used up.`)
    }
    // ENG-1144 — the client account pays for the reel (ENG-1289: 55¢ with the video styles on, else
    // 4¢). Out of usage: this reel is skipped
    // with the reason on its card; tomorrow's reels run again once the week resets or extra usage
    // is added.
    const usageGate = chat ? null : await backgroundWorkGate(service, { workspaceId: reel.client_workspace_id, cents: morningReelCents(), action: 'the morning video' })
    if (usageGate && !usageGate.run) return finish('skipped', usageGate.message)
    // Keyed per attempt: a retry after a refunded failure is charged again. A reviewer's edit of a
    // finished reel is the same reel and is not charged.
    if (!edit && usageGate) {
      reelCharge = await chargeBackgroundWork(service, {
        workspaceId: reel.client_workspace_id,
        billing: usageGate.billing,
        kind: 'reel',
        cents: morningReelCents(),
        dedupeKey: `reel:${reel.id}:${reel.attempts ?? 1}`,
        description: 'Morning video reel',
      })
      // ENG-1289 — kept on the row, so a slot that dies mid-make is refunded by the sweep.
      if (reelCharge.status === 'ok' && !reelCharge.alreadyCharged && reelCharge.cents > 0) {
        await updateReel(service, reel.id, { chat_charge: reelCharge as unknown as Record<string, unknown> })
        chargeOnRow = true
      }
    }
    workDir = await mkdtemp(join(tmpdir(), `reel-${reel.id.slice(0, 8)}-`))

    const context = await loadItemContext(service, reel)
    ownerUserId = context.ownerUserId
    // ENG-1175 — a switch to a style that is gone since it was asked for is refused, not made in another look.
    if (asked.style !== undefined && (context.kit ?? context.style).wantedMissing) return finish('failed', 'That style is no longer available. The previous video is kept.')
    // ENG-1858 — parts drawn in another of the template's layouts: the reviewer's, else the ones the
    // video already has (or a chat request's, on its first make). A new clip starts without them, and
    // only a reel template draws them.
    const inTemplate = Boolean(context.kit && isTemplateKit(context.kit.kit))
    if (asked.layout?.length && !inTemplate) return finish('failed', 'Only a video in a reel template can change layout part way. The previous video is kept.')
    // Review — a new trim without new parts moves the kept parts with the footage under them.
    const keptParts = swap ? [] : storedLayoutParts(reel.layout_parts ?? reel.chat_request?.layout_parts)
    const partLayouts = !inTemplate ? [] : asked.layout ?? (asked.trim
      ? shiftLayoutParts(keptParts, (reel.window_start ?? 0) - asked.trim.start, asked.trim.end - asked.trim.start)
      : keptParts)
    if (context.storyGone) return finish('skipped', STORY_GONE_REASON)
    // A change to a story already made or posted would swap the video under a piece on its way out.
    if ((edit || rescue) && !context.storyOpen) return finish('failed', 'This video has already gone out, so it can no longer be changed.')
    // ENG-1141 — the reel's paid reads and its watch and words are charged to its plan item (a chat
    // reel: the agent task that asked).
    const link = reelLedgerLink(reel)
    const sink = { service, workspaceId: reel.client_workspace_id, actorUserId: context.ownerUserId, ...link }
    addCostAttribution(reelId, { workspaceId: reel.client_workspace_id, publisherId: context.ownerUserId, ...link })

    // ── The source, the window and the words ──
    let source: { path: string; bytes: number; caption: string | null; seedTranscript: string | null; account: string; platform: ReelCreditPlatform; postUrl: string }
    let window: { startSeconds: number; endSeconds: number; reason: string; trimChecked: boolean; adjustments: string[] }
    let analysis: ReelWatchResult['analysis']
    /** ENG-1180 — the clip's burned-in captions as they stand after any crop (a cropped-off one is gone). */
    let captionsLeft: ClutterItem[] | null = null
    let headline: string | null
    /** ENG-1625 — the line of context under the headline (written with it; kept, or set, on a change). */
    let contextLine: string | null = null
    let caption: string
    let headlineError: string | undefined
    let prewatched: Prewatched | null = null
    /** ENG-1600 — why a chat clip too large to keep in the find step could not be downloaded again. */
    let chatClipLost: string | null = null
    /** ENG-1173 — the source was cropped here, so the reel keeps its own copy (not the candidate's). */
    let keepOwnSource = false
    /**
     * ENG-1177 — where reel time 0 sits in the WATCH's timeline (the times `analysis` speaks in), and
     * the crop applied since; null = the same as the window (no crop, no montage).
     */
    let coverTimeline: { start: number; end: number; crop: { top: number; bottom: number } | null } | null = null

    if (edit && edit.kind !== 'swap') {
      // A new headline or a new trim: the kept source, re-rendered. No download, no model.
      if (!reel.source_video_url) return finish('failed', 'The original clip was not kept, so this change cannot be made. Swap in the clip again instead.')
      const kept = await fetchKeptSource(service, reel, join(workDir, 'source.mp4'))
      if (!kept) return finish('failed', 'The original clip could not be read back. Try again, or swap in the clip again.')
      source = { path: kept.path, bytes: kept.bytes, caption: reel.source_caption, seedTranscript: null, account: reel.account, platform: reel.platform, postUrl: reel.source_post_url }
      analysis = reel.analysis as ReelWatchResult['analysis']
      const start = asked.trim ? asked.trim.start : reel.window_start ?? 0
      const end = asked.trim ? asked.trim.end : reel.window_end ?? Math.min(reel.source_seconds ?? 30, 30)
      window = { startSeconds: start, endSeconds: end, reason: asked.trim ? 'Set by the reviewer.' : reel.window_reason ?? '', trimChecked: true, adjustments: asked.trim ? ['set by the reviewer'] : reel.trim_adjustments ?? [] }
      headline = asked.headline !== undefined ? asked.headline : reel.headline
      contextLine = asked.context !== undefined ? asked.context.trim() || null : reel.context_line ?? null
      caption = reel.caption ?? ''
    } else if (swap?.storage_path) {
      // ENG-569 — a file the reviewer uploaded (a post Instagram would not let us download). No paid
      // download; read from the video bucket with the service client. The link is still the
      // provenance, and the credit is the handle they named or the one the link carries.
      const target = classifyReelSourceUrl(swap.url)
      if (!target.ok || !isReelSourcePlatform(target.platform)) {
        return finish('failed', 'That post link could not be read as an Instagram, TikTok or X video.')
      }
      // The link's own handle wins; a typed one only fills in for a link that names nobody.
      const account = handleFromUrl(swap.url) ?? swap.account
      if (!account) return finish('failed', 'Say whose video it is (their @handle), so it can be credited.')
      const uploaded = await readUploadedSource(service, swap.storage_path, reel.client_workspace_id, join(workDir, 'source.mp4'))
      if (!uploaded) return finish('failed', 'The uploaded video could not be read. Try uploading it again.')
      source = { path: uploaded.path, bytes: uploaded.bytes, caption: null, seedTranscript: null, account, platform: target.platform as ReelSourcePlatform, postUrl: swap.url }
      window = { startSeconds: 0, endSeconds: 0, reason: '', trimChecked: false, adjustments: [] }
      analysis = null
      headline = null
      caption = ''
    } else if ((!swap || watchedCandidateId) && (prewatched = chat && !swap
      ? await chatPrewatched(service, reel, join(workDir, 'source.mp4'), async () => {
        // ENG-1600 — a clip too large to keep in the find step: downloaded again (its paid run counted,
        // a plain vendor failure retried once), and used only at the length the find step watched.
        // ENG-1617 — a clean copy replaced the clip: that copy is fetched (the row's link is whom it credits);
        // a YouTube clip too (chat reels search YouTube).
        const copyUrl = cleanCopyUrlOf(reel.analysis)
        const target = classifyReelSourceUrl(copyUrl ?? reel.source_post_url)
        if (!target.ok || !(isReelSourcePlatform(target.platform) || target.platform === 'youtube')) return null
        const download = async () => {
          const result = await acquireSocialVideo(target, { destDir: workDir!, maxBytes: MAX_SOURCE_VIDEO_BYTES, sink, ...(target.platform === 'youtube' ? { allowYouTube: true, youtubeWaitMs: Math.min(200_000, timeLeft() - 200_000) } : {}) })
            .catch((error: unknown) => ({ ok: false as const, code: 'indeterminate' as const, reason: error instanceof Error ? error.message : String(error) }))
          if (target.platform !== 'x') costRefs.push(apifyRef(result))
          await saveCosts()
          return result
        }
        let again = await download()
        if (!again.ok && again.code === 'vendor_error' && timeLeft() > DOWNLOAD_RETRY_NEEDS_MS) again = await download()
        if (!again.ok) {
          chatClipLost = downloadFailureSentence(again.code, again.reason)
          return null
        }
        const length = (await probeMedia(again.path).catch(() => null))?.durationSeconds
        if (length == null || reel.source_seconds == null || Math.abs(length - Number(reel.source_seconds)) > 1) {
          chatClipLost = 'The video downloaded again is not the one that was checked, so it is not used. Ask for the reel again.'
          return null
        }
        return { path: again.path, bytes: again.bytes }
      })
      : watchedCandidateId ? await loadPrewatched(service, watchedCandidateId, join(workDir, 'source.mp4')) : null)) {
      // ENG-1171 — chosen after it was watched: its kept download, its caption and its creator.
      // The watch is reused below; nothing is downloaded or watched twice.
      source = prewatched.source
      window = prewatched.window
      analysis = prewatched.analysis
      headline = null
      caption = ''
      // ENG-1173 — clutter that no clean copy could replace is cropped off before anything is drawn;
      // the bands the layout avoids are moved into the cropped frame.
      // Only the window (and a few seconds either side) is encoded, one render at a time, and its
      // compute is recorded like a render's. The cropped file becomes the reel's own kept source, so
      // a reviewer's later headline or trim change re-renders it clean (review of ENG-1173).
      // ENG-1176 — a montage: the other watched clips of this story are joined after this one (each
      // cropped as its own clean-copy check said) into one file, drawn on below like one clip.
      // Clips that cannot be read back are left out; with none left it is a one-clip reel.
      // A lead with clutter to crop keeps room for that crop if the join falls back to it.
      const afterJoin = MONTAGE_AFTER_JOIN_MS + (prewatched.crop || prewatched.patches.length ? CROP_AND_COPY_NEEDS_MS - COPY_NEEDS_MS : 0)
      // A swapped-in clip is one clip: the old video's montage is not joined to it.
      if (!swap && (reel.montage_candidate_ids ?? []).length > 0 && timeLeft() > afterJoin + MONTAGE_JOIN_NEEDS_MS) {
        montage = await buildMontage(service, reel, prewatched, context, workDir, timeLeft, afterJoin, async (seconds) => {
          costRefs.push(await recordComposeCost(service, {
            workspaceId: reel.client_workspace_id,
            ownerUserId: context.ownerUserId,
            externalId: `${costKey}:reel-montage:${reel.version}:${reel.attempts}`,
            seconds,
            planItemId: reel.plan_item_id,
          }))
          await saveCosts()
        })
      }
      if (montage) {
        // The cover is cleaned only inside the lead's own cut (its watch is the one we hold).
        coverTimeline = { start: montage.clips[0].start, end: montage.clips[0].end, crop: prewatched.crop }
        source = { ...source, path: montage.path, bytes: montage.bytes }
        window = { startSeconds: 0, endSeconds: montage.seconds, reason: `Cut from ${montage.clips.length} clips of the same story.`, trimChecked: true, adjustments: [] }
        // The lead's breaks are in its own time, not the joined file's (ENG-1317).
        if (analysis) analysis = { ...analysis, keepClear: montage.keepClear, ownLogoCorners: montage.ownLogoCorners, sentence_end_seconds: [], breaks: undefined }
        keepOwnSource = true
      } else if (prewatched.crop || prewatched.patches.length) {
        // ENG-1322 — a plan with only blurred pieces crops nothing.
        const crop = prewatched.crop ?? { top: 0, bottom: 0 }
        const patches = prewatched.patches
        const spanStart = Math.max(0, window.startSeconds - CROP_PAD_SECONDS)
        const spanSeconds = window.endSeconds + CROP_PAD_SECONDS - spanStart
        const cropped = join(workDir, 'cropped.mp4')
        let startedAt = Date.now()
        let cropLimitMs = 60_000
        let cropTimedOut = false
        try {
          // The wait leaves room for the crop itself, the copy writing and the render after it.
          await withRenderSlot(timeLeft() - RENDER_NEEDS_MS - CROP_AND_COPY_NEEDS_MS, () => {
            startedAt = Date.now()
            cropLimitMs = Math.min(60_000, Math.max(10_000, timeLeft() - RENDER_NEEDS_MS - COPY_NEEDS_MS))
            return cropClip(source.path, cropped, crop, cropLimitMs, { startSeconds: spanStart, durationSeconds: spanSeconds }, patches)
          })
        } catch (error) {
          // ENG-1873 — a crop stopped by its limit is out of time, not broken (prod, 4 Nov: berita ks's
          // morning reel failed for good when ffmpeg ran at 0.43× on a busy instance).
          if (!killedByItsLimit(error)) throw error
          cropTimedOut = true
        } finally {
          costRefs.push(await recordComposeCost(service, {
            workspaceId: reel.client_workspace_id,
            ownerUserId: context.ownerUserId,
            externalId: `${costKey}:reel-crop:${reel.version}:${reel.attempts}`,
            seconds: (Date.now() - startedAt) / 1000,
            planItemId: reel.plan_item_id,
          }))
          await saveCosts()
        }
        if (cropTimedOut) {
          if (edit) return finish('failed', 'The change could not be made. The previous video is kept.')
          return outOfTime(`The clip's clean-up timed out after ${Math.round(cropLimitMs / 1000)} s and was stopped.`)
        }
        source = { ...source, path: cropped, bytes: (await stat(cropped)).size }
        coverTimeline = { start: window.startSeconds, end: window.endSeconds, crop }
        window = { ...window, startSeconds: window.startSeconds - spanStart, endSeconds: window.endSeconds - spanStart }
        // The bands move into the cropped frame and the sentence ends into the cropped file's time
        // (the style's length cut reads them against the shifted window).
        if (analysis) {
          analysis = {
            ...analysis,
            keepClear: shiftBands(analysis.keepClear, crop),
            sentence_end_seconds: (analysis.sentence_end_seconds ?? []).map((t) => t - spanStart).filter((t) => t > 0),
            // ENG-1317 — the breaks stay in the source's time: dropped on the cropped file's timeline.
            breaks: undefined,
            // ENG-1294 — the clip's own subtitles move into the cropped file's time with the window;
            // ENG-1337 — and their rows into its frame (a row the crop took off stays, empty: still
            // their subtitles for ours to stay off, but nothing left to show).
            ...(analysis.subtitles ? { subtitles: analysis.subtitles.map((band) => ({ ...band, ...cropRows(band, crop), from_seconds: band.from_seconds == null ? null : band.from_seconds - spanStart, to_seconds: band.to_seconds == null ? null : band.to_seconds - spanStart })) } : {}),
            // ENG-1338 — and the clip's own headline cards and banners, the same way.
            ...(analysis.ownText ? { ownText: analysis.ownText.map((band) => ({ ...band, ...cropRows(band, crop), from_seconds: band.from_seconds == null ? null : band.from_seconds - spanStart, to_seconds: band.to_seconds == null ? null : band.to_seconds - spanStart })) } : {}),
          }
          captionsLeft = shiftBands(withoutPatched(analysis.clutter ?? [], patches), crop).map((item) => ({
            ...item,
            from_seconds: item.from_seconds == null ? null : item.from_seconds - spanStart,
            to_seconds: item.to_seconds == null ? null : item.to_seconds - spanStart,
          }))
        }
        keepOwnSource = true
      }
    } else {
      // ENG-1600 — never watched afresh: that would drop the find step's checks (its crop, a pasted clip's rules).
      if (chatClipLost) return finish('failed', chatClipLost)
      // 1 — the clip (a swap reads the reviewer's link). A plain vendor failure is retried once
      //     (Phase 0: an Instagram read that failed and then worked). An `indeterminate` run may
      //     still be running and charging, and an `unavailable` post is private or gone: neither
      //     is retried.
      const postUrl = swap ? swap.url : reel.source_post_url
      // ENG-1617 (review) — a clean copy replaced the clip: that copy is fetched, and the row's link and
      // platform stay whom it credits.
      const copyUrl = swap ? null : cleanCopyUrlOf(reel.analysis)
      const target = classifyReelSourceUrl(copyUrl ?? postUrl)
      // A chat reel's own clip may be a YouTube one (ENG-1617); a swapped-in link may not.
      if (!target.ok || !(isReelSourcePlatform(target.platform) || (!swap && target.platform === 'youtube'))) {
        return finish('failed', 'That post link could not be read as an Instagram, TikTok or X video.')
      }
      // A fetch that THROWS (a dataset read after a paid run) still cost a run: counted as unknown.
      const download = async () => {
        const result = await acquireSocialVideo(target, { destDir: workDir!, maxBytes: MAX_SOURCE_VIDEO_BYTES, sink, ...(target.platform === 'youtube' ? { allowYouTube: true, youtubeWaitMs: Math.min(200_000, timeLeft() - 200_000) } : {}) })
          .catch((error: unknown) => ({ ok: false as const, code: 'indeterminate' as const, reason: error instanceof Error ? error.message : String(error) }))
        // ENG-1170 — an X download is free (no vendor run): nothing to count, and never an unknown.
        if (target.platform !== 'x') costRefs.push(apifyRef(result))
        await saveCosts()
        return result
      }
      let acquired = await download()
      if (!acquired.ok && acquired.code === 'vendor_error' && timeLeft() > DOWNLOAD_RETRY_NEEDS_MS) acquired = await download()
      if (!acquired.ok) {
        console.warn('[prepare-reel] download failed', { reelId: reel.id, code: acquired.code, reason: acquired.reason })
        if (isApifyQuotaError(acquired.reason)) await reportApifyQuotaExhausted(service, acquired.reason)
        return finish('failed', downloadFailureSentence(acquired.code, acquired.reason))
      }
      const platform: ReelCreditPlatform = copyUrl || target.platform === 'youtube' ? reel.platform : target.platform as ReelSourcePlatform
      // A swapped clip is credited to ITS creator, not the first one's.
      // The creator the platform reports wins; a typed handle only fills in when nothing else names them.
      const swapAccount = swap ? (acquired.authorHandle ?? handleFromUrl(postUrl) ?? swap.account ?? null) : null
      // A swapped clip whose creator cannot be named is not used: crediting the previous one would be false.
      if (swap && !swapAccount) return finish('failed', 'We could not tell who posted that video, so it cannot be credited. Try another link.')
      const account = swapAccount ?? reel.account
      source = { path: acquired.path, bytes: acquired.bytes, caption: acquired.caption ?? (swap ? null : reel.source_caption), seedTranscript: acquired.seedTranscript ?? null, account, platform, postUrl }
      window = { startSeconds: 0, endSeconds: 0, reason: '', trimChecked: false, adjustments: [] }
      analysis = null
      headline = null
      caption = ''
    }

    // 2 — what the file really is.
    const probed = await probeMedia(source.path)
    if (probed.durationSeconds == null || probed.width == null || probed.height == null) {
      return finish('failed', 'The downloaded file could not be read as a video.')
    }
    if (!probed.hasAudio) return finish('skipped', 'This clip has no sound, so it is not used.')
    if (probed.durationSeconds > REEL_MAX_SOURCE_SECONDS) return finish('skipped', 'This video is over 5 minutes long, so it is not used.')
    if (probed.durationSeconds < REEL_MIN_SOURCE_SECONDS) return finish('skipped', 'This video is too short to make a reel from.')

    let kept: KeptSource | null = null
    /** ENG-1230 — a download too large to keep whole is kept once the watch has chosen its window. */
    let keepAfterWatch = false
    /** ENG-1468 — the clip was not kept because it was too large: it is kept, smaller, once the reel is made. */
    let keptTooLarge = false
    /** The kept copy's length when it was cut: the reel's source is then that copy. */
    let cutSeconds: number | null = null
    const keepName = () => `reel-src-${reel.id}-${randomUUID()}`
    /** The watched candidate's uncropped file (and a montage's other clips): no one's once the reel keeps its own copy. */
    const freeWatchedClips = async (watched: Prewatched) => {
      if (watchedCandidateId) await updateCandidate(service, watchedCandidateId, { source_storage_path: null, source_storage_provider: null, source_video_url: null }).catch(() => false)
      if (watched.kept) await deleteVideoFromStorage(watched.kept.source_storage_path, watched.kept.source_storage_provider as StorageProvider, service).catch(() => undefined)
      // ENG-1176 — the montage's other clips live on only inside the joined file.
      for (const member of montage?.members ?? []) {
        await updateCandidate(service, member.candidateId, { source_storage_path: null, source_storage_provider: null, source_video_url: null }).catch(() => false)
        if (member.kept) await deleteVideoFromStorage(member.kept.source_storage_path, member.kept.source_storage_provider as StorageProvider, service).catch(() => undefined)
      }
    }
    const recordKeep = async (seconds: number) => {
      costRefs.push(await recordComposeCost(service, {
        workspaceId: reel.client_workspace_id,
        ownerUserId: context.ownerUserId,
        externalId: `${costKey}:reel-keep:${reel.version}:${reel.attempts}`,
        seconds,
        planItemId: reel.plan_item_id,
      }))
      await saveCosts()
    }
    if (!edit || edit.kind === 'swap') {
      // Kept so a later headline or trim change re-renders without paying for a second download.
      // A fresh name each time: a public URL is never reused for a different clip (CDN caches).
      if (prewatched && !keepOwnSource) {
        kept = prewatched.kept
        // ENG-1600 — a chat clip too large to keep before the reel is kept, smaller, once it is made.
        keptTooLarge = !kept
      } else {
        // The candidate's cut (ENG-1230) does not describe the reel's own cropped or joined file.
        if (keepOwnSource && analysis && 'kept_cut' in analysis) {
          analysis = { ...analysis }
          delete (analysis as Record<string, unknown>).kept_cut
        }
        // A cropped or joined file is already short: a large one is re-encoded whole (its times stay).
        // ENG-1463 — the copy is optional; it stops in time for THIS reel's copy step and render.
        const afterOwnKeep = keepOwnSource ? afterWatchNeedsMs(Math.min(window.endSeconds, probed.durationSeconds) - window.startSeconds) : 0
        const keeping = await keepSource(service, context.ownerUserId, keepName(), source.path, keepOwnSource
          ? { durationSeconds: probed.durationSeconds, pixels: (probed.width ?? 0) * (probed.height ?? 0) || null, window: null, budgetMs: () => timeLeft() - afterOwnKeep, onCompute: recordKeep }
          : undefined)
        kept = keeping.kept
        ownKept = keeping.kept
        keepAfterWatch = !keeping.kept && keeping.why === 'too_large' && !prewatched
        keptTooLarge = !keeping.kept && keeping.why === 'too_large'
      }
      // The candidate's uncropped file is no longer anyone's once the reel keeps its own cropped one.
      if (prewatched && keepOwnSource && kept && (watchedCandidateId || chat)) {
        usedUpWatchedClips = true
        await freeWatchedClips(prewatched)
      }
      if (!edit) {
        await updateReel(service, reel.id, {
          source_seconds: probed.durationSeconds,
          source_width: probed.width,
          source_height: probed.height,
          source_caption: source.caption,
          ...(kept ?? {}),
        })
      }

      // 3 — watch and trim (already done for a watched candidate). Each attempt's timeout is sized
      //     from what is left of the slot, so the steps after it still fit; with no room for even one
      //     honest attempt, the video is stopped here rather than killed mid-step by the platform.
      if (!prewatched) {
        if (timeLeft() < AFTER_WATCH_MS + WATCH_RETRY_MIN_MS) return outOfTime('Making this video took too long, so it was stopped.')
        const watched = await watchReel({
          service,
          workspaceId: reel.client_workspace_id,
          actorUserId: context.ownerUserId,
          link,
          videoPath: source.path,
          durationSeconds: probed.durationSeconds,
          bytes: source.bytes,
          account: source.account,
          platform: source.platform,
          caption: source.caption,
          seedTranscript: source.seedTranscript,
          mayRetry: () => timeLeft() > AFTER_WATCH_MS + WATCH_RETRY_MIN_MS,
          attemptTimeoutMs: () => Math.min(120_000, timeLeft() - AFTER_WATCH_MS),
          // A file too large to keep whole is kept after the watch: its copy's time comes first.
          cleanEdgesBudgetMs: () => Math.min(CLEAN_EDGES_MAX_MS, timeLeft() - AFTER_WATCH_MS - (keepAfterWatch ? LATE_KEEP_RESERVE_MS : 0)),
        })
        costRefs.push(...watched.costRefs)
        await saveCosts()
        // ENG-1229 — the watch's times ran past the clip's end even after a re-ask: never made from a
        // guessed window (the clamp once posted a clip's last 15 s instead of its six).
        if (watched.held) return finish('skipped', watched.held)
        window = watched.window
        // ENG-1617 (review) — a clip made from its clean copy again keeps that copy's record (the line on
        // the card, and the link a later remake fetches).
        const cleanCopy = !swap && cleanCopyUrlOf(reel.analysis) ? (reel.analysis as { clean_copy?: unknown }).clean_copy : undefined
        analysis = watched.analysis && cleanCopy ? { ...watched.analysis, clean_copy: cleanCopy } as ReelWatchResult['analysis'] : watched.analysis
        if (keepAfterWatch) {
          // ENG-1230 — kept cut to the chosen window (plus a margin), and the reel is made from that
          // copy, so the row's times and its kept file share one timeline for every later change.
          // ENG-1460 — the copy is optional; it stops in time for THIS reel's render, a long one's too.
          const afterKeep = afterWatchNeedsMs(Math.min(window.endSeconds, probed.durationSeconds) - window.startSeconds)
          const late = await keepSource(service, context.ownerUserId, keepName(), source.path, {
            durationSeconds: probed.durationSeconds,
            pixels: (probed.width ?? 0) * (probed.height ?? 0) || null,
            window,
            budgetMs: () => timeLeft() - afterKeep,
            onCompute: recordKeep,
          })
          keptTooLarge = !late.kept && late.why === 'too_large'
          if (late.kept) {
            kept = late.kept
            ownKept = late.kept
            if (late.cut) {
              ({ window, analysis } = rebaseOntoCut(window, analysis, late.cut))
              source = { ...source, path: late.path, bytes: (await stat(late.path)).size }
              cutSeconds = late.cut.seconds
            }
            if (!edit) await updateReel(service, reel.id, { source_seconds: cutSeconds ?? probed.durationSeconds, ...kept })
          }
        }
      }

      // 4 — headline and caption, in the brand's voice, credited in the caption.
      const identity = await loadBrandIdentity(reel.client_workspace_id, service).catch(() => null)
      const brief = await loadKnowledgeBrief(service, reel.client_workspace_id)
      const copy = await writeReelCopy({
        service,
        workspaceId: reel.client_workspace_id,
        actorUserId: context.ownerUserId,
        link,
        brand: {
          brandName: context.brandName,
          voiceBrief: identity?.lensVoiceBrief ?? null,
          // ENG-1527 — the Rules' strict lines; the legacy free-text field only when there are no Rules.
          guidelines: (reelBrandRules(identity?.editorialGuideline) ?? identity?.guidelines ?? null)?.slice(0, GUIDELINES_MAX_CHARS) ?? null,
          knowledge: brief.ok && brief.body ? knowledgeBriefExcerpt(brief.body, 1_000) : null,
        },
        facts: {
          account: source.account.replace(/^@+/, ''),
          platform: source.platform,
          // ENG-1176 — a montage's words come from every clip in it, and every creator is credited.
          postCaption: [source.caption ?? '', ...(montage?.members ?? []).map((m) => m.source.caption ?? '')].filter(Boolean).join('\n---\n'),
          spokenWords: [analysis?.spoken_words ?? '', ...(montage?.members ?? []).map((m) => m.analysis?.spoken_words ?? '')].filter(Boolean).join('\n---\n'),
          onScreenText: [analysis?.on_screen_text ?? '', ...(montage?.members ?? []).map((m) => m.analysis?.on_screen_text ?? '')].filter(Boolean).join('\n---\n'),
          englishTranslation: [analysis?.english_translation ?? '', ...(montage?.members ?? []).map((m) => m.analysis?.english_translation ?? '')].filter(Boolean).join('\n---\n'),
          ...(montage ? { alsoBy: montage.members.map((m) => ({ account: m.source.account.replace(/^@+/, ''), platform: m.source.platform })) } : {}),
          // ENG-1794 — a repost used as the morning's fallback also credits the creator its caption names.
          creditedBy: [{ analysis, platform: source.platform }, ...(montage?.members ?? []).map((m) => ({ analysis: m.analysis, platform: m.source.platform }))]
            .flatMap((clip) => repostCreditedHandles(clip.analysis).map((handle) => ({ account: handle.replace(/^@+/, ''), platform: clip.platform }))),
          storyPoint: analysis?.story_point ?? '',
          language: analysis?.language ?? 'unknown',
          hasOwnHeadline: analysis?.has_own_headline ?? false,
          // ENG-1504 — only a clip's own TITLE keeps a second headline off it.
          showsTitle: analysis?.shows_title === true,
        },
        mayRetry: () => timeLeft() > COPY_RETRY_NEEDS_MS,
      })
      costRefs.push(...copy.costRefs)
      await saveCosts()
      headline = copy.headline
      contextLine = copy.context ?? null
      caption = copy.caption
      headlineError = copy.error
    } else if (window.endSeconds > probed.durationSeconds + 0.5 || window.startSeconds < 0 || window.endSeconds <= window.startSeconds) {
      return finish('failed', 'That trim is outside the clip.')
    } else if (asked.trim && montageClipsLeftOut(reel.montage_clips, window) > 0) {
      // ENG-1176 — every creator in the caption must still be in the video.
      return finish('failed', 'That trim cuts out a whole clip whose creator is credited. Trim less, or use a different video. The previous video is kept.')
    }

    // ENG-1317 (Andre, 14 Oct) — a style's length never cuts a reel: its length is the story's (the
    // watched window, 15–60 s, its edges on clean breaks). Only a window past 60 s (an old row) is held
    // to it, at its last clean break. A reviewer's own trim and a montage are made as they are.
    const montaged = Boolean(montage) || (!swap && (reel.montage_clips ?? []).length > 1)
    if (!montaged && !asked.trim && window.endSeconds - window.startSeconds > REEL_MAX_WINDOW_SECONDS) {
      const limit = window.startSeconds + REEL_MAX_WINDOW_SECONDS
      const sentenceEnds = (analysis?.sentence_end_seconds ?? []).filter((t) => t > window.startSeconds + REEL_MIN_SECONDS && t <= limit)
      const breaks = storedBreaksOf(analysis)
      const end = breaks && window.startSeconds >= breaks.from && limit <= breaks.to
        ? cleanByStored({ startSeconds: window.startSeconds, endSeconds: limit }, breaks, { duration: probed.durationSeconds, min: REEL_MIN_SECONDS, max: REEL_MAX_WINDOW_SECONDS, floor: window.startSeconds }).endSeconds
        : sentenceEnds.length > 0 ? Math.max(...sentenceEnds) : limit
      window = { ...window, endSeconds: end, adjustments: [...window.adjustments, 'cut to 60 s'] }
    }

    // 5 — the branded reel.
    const branding = await loadReelBranding(service, reel.client_workspace_id)
    const outPath = join(workDir, 'reel.mp4')
    const renderSeconds = Math.min(window.endSeconds, probed.durationSeconds) - window.startSeconds
    // ENG-1180 — subtitles of what people say, when the style shows them, never over captions already
    // burned in. ENG-1199 — a montage is one joined file: its speech is transcribed from that file,
    // and every clip is checked for captions it still shows.
    let spokenWords: SpokenWord[] | null = null
    /** ENG-1468 — the words a kept file's cache would hold (a montage's "none" too), for a copy kept after the reel. */
    let wordsToCache: SpokenWord[] | null = null
    const showSubtitles = context.kit ? context.kit.kit.subtitles.show : context.style.recipe?.subtitles?.show
    if (showSubtitles) {
      // A change to a finished montage re-renders the kept joined file with only the lead's watch on the
      // row: it never decides afresh — it uses what the first make kept (words, or none), else none.
      const montageEdit = !montage && (reel.montage_clips ?? []).length > 1
      const skip = montage && prewatched
        // Each clip judged over the part the montage used (review, 9 Oct), not its whole watched window.
        // ENG-1322 — a blurred reposter caption no longer counts as the clip's own captions.
        ? joinedSubtitleSkipReason([prewatched, ...montage.members].map((clip, i) => ({ analysis: clip.analysis && { ...clip.analysis, clutter: withoutPatched(clip.analysis.clutter ?? [], clip.patches) }, crop: clip.crop, window: { startSeconds: montage?.clips[i]?.start ?? clip.window.startSeconds, endSeconds: montage?.clips[i]?.end ?? clip.window.endSeconds } })))
        : montageEdit ? null : subtitleSkipReason(analysis ? { ...analysis, clutter: captionsLeft ?? analysis.clutter } : analysis, window)
      // ENG-1202 — the words kept from an earlier make of this same clip, when they cover the window.
      const keptPath = !edit || edit.kind === 'swap' ? kept?.source_storage_path ?? null : reel.source_storage_path ?? null
      const cached = skip ? null : cachedSubtitleWords(reel.subtitle_words, keptPath, window.startSeconds, renderSeconds)
      if (montageEdit) {
        spokenWords = cached
      } else if (skip) {
        console.info('[prepare-reel] no subtitles', { reelId: reel.id, why: skip })
        // A montage's "none" is kept too, so a later change of it never subtitles over a clip's captions.
        if (montage) wordsToCache = []
        if (montage && keptPath) await updateReel(service, reel.id, { subtitle_words: subtitleWordsCache(keptPath, window.startSeconds, renderSeconds, []) }).catch(() => undefined)
      } else if (cached) {
        spokenWords = cached
      } else if (timeLeft() <= renderNeedsMs(renderSeconds) + SUBTITLES_NEED_MS) {
        // ENG-1463 — the transcript leaves THIS reel its render (staging, 20 Oct: it left a 60 s reel
        // 91 s); kept words above cost no time and are always used.
        console.warn('[prepare-reel] no subtitles: no time left for the transcript', { reelId: reel.id, timeLeftMs: timeLeft(), renderSeconds })
      } else {
        try {
          const heard = await transcribeReelWindow(service, {
            clipPath: source.path,
            startSeconds: window.startSeconds,
            durationSeconds: renderSeconds,
            workDir,
            workspaceId: reel.client_workspace_id,
            ownerUserId: context.ownerUserId,
            planItemId: reel.plan_item_id,
            externalId: `${costKey}:reel-subtitles:${reel.version}:${reel.attempts}`,
            language: analysis?.language ?? null,
            forSubtitles: true,
            // The render must still fit: whatever the transcription does not use is the render's.
            budgetMs: timeLeft() - renderNeedsMs(renderSeconds) - 5_000,
          })
          if (heard.costs.length) {
            costRefs.push(...heard.costs)
            await saveCosts()
          }
          // Subtitles are an extra: a failed transcription makes the reel without them, never fails it.
          if (heard.ok) {
            // ENG-1294 — a montage's clips with their own subtitles keep them: ours are left off there
            // (kept that way, so a later change of the joined file never draws over them either).
            spokenWords = montage && prewatched
              ? wordsOutside(heard.words, ownSubtitleSpans([prewatched, ...montage.members].map((clip, i) => {
                const span = { startSeconds: montage?.clips[i]?.start ?? clip.window.startSeconds, endSeconds: montage?.clips[i]?.end ?? clip.window.endSeconds }
                // ENG-1504 — a clip whose words are sung (a song's lyrics) is left without ours too.
                return { seconds: span.endSeconds - span.startSeconds, ownSubtitles: hasOwnSubtitles(clip.analysis, span) || clip.analysis?.sung === true }
              })))
              : heard.words
            // Kept for later changes to this clip (a failed write only means paying again then).
            wordsToCache = spokenWords
            if (keptPath) await updateReel(service, reel.id, { subtitle_words: subtitleWordsCache(keptPath, window.startSeconds, renderSeconds, spokenWords) }).catch(() => undefined)
          } else console.warn('[prepare-reel] subtitles left out', { reelId: reel.id, reason: heard.reason })
        } catch (error) {
          console.warn('[prepare-reel] subtitles left out', { reelId: reel.id, error: (error as Error).message })
        }
      }
    }
    const renderParams = {
      clipPath: source.path,
      workDir,
      outPath,
      sourceWidth: probed.width,
      sourceHeight: probed.height,
      startSeconds: window.startSeconds,
      durationSeconds: renderSeconds,
      template: context.template,
      recipe: context.style.recipe,
      branding,
      headline: headline ?? '',
      contextLine,
      keepClear: analysis?.keepClear,
      ownLogoCorners: analysis?.ownLogoCorners,
      spokenWords,
      sentenceEnds: (analysis?.sentence_end_seconds ?? []).map((t) => t - window.startSeconds).filter((t) => t > 0),
    }
    // ENG-1288 review — the bands on the frame this reel is drawn from (a crop's or a montage's own), kept
    // on the analysis for later changes: the saved `clutter` stays in the watch's frame (the cover reads
    // it there). A change to a reel kept before this has none (the old look already cropped or dropped
    // clutter), so nothing more is cropped.
    const renderClutter: ClutterItem[] = montage
      ? montage.clutter
      : captionsLeft ?? (!edit || edit.kind === 'swap' ? analysis?.clutter ?? [] : readRenderClutter(analysis))
    // ENG-1442 — the clip's words burned in as they stand in the file drawn from (a crop's frame and clock).
    // (`renderClutter`: on a change to a kept cropped file, its saved bands are that file's, not the watch's.)
    // A reel saved without them (made before ENG-1288, or first drawn without a style) reads the watch's.
    const savedBands = (analysis as { render_clutter?: unknown } | null)?.render_clutter !== undefined
    const drawnWords = analysis ? { ...analysis, clutter: captionsLeft ?? (!edit || edit.kind === 'swap' || savedBands ? renderClutter : analysis.clutter) } : analysis
    // ENG-1442 — a montage clip showing its own subtitles: the joined file's rows for them are not
    // known, so the whole canvas is what matters (never framed out of the box).
    // Kept on the row (`words_unplaced`), so a later change of the joined file keeps them in view too.
    const montageSubtitled = montage && prewatched
      ? [prewatched, ...montage.members].some((clip, i) =>
        hasOwnSubtitles(clip.analysis, { startSeconds: montage?.clips[i]?.start ?? clip.window.startSeconds, endSeconds: montage?.clips[i]?.end ?? clip.window.endSeconds }))
      : !montage && (reel.montage_clips ?? []).length > 1 && (analysis as { words_unplaced?: unknown } | null)?.words_unplaced === true
    if (timeLeft() < RENDER_NEEDS_MS) return outOfTime('Making this video took too long, so it was stopped.')
    // ENG-1154 — one render at a time on this instance; every attempt's compute is recorded, a timed-
    // out one included (the cost of a killed render used to be lost with its throw).
    const composeKey = `${costKey}:reel-compose:${reel.version}:${reel.attempts}`
    const trackCache = new Map<string, Promise<Array<{ t: number; x: number; y: number }> | null>>()
    const renderOnce = async (keySuffix: string) => {
      const startedAt = Date.now()
      // ENG-1463 review — judged on the FIRST render: one that had its full limit and still timed out
      // is broken or too slow, and its shorter retry is no reason to make the reel again.
      if (keySuffix === '') renderWasSqueezed = renderSqueezed(renderSeconds, timeLeft())
      try {
        return context.kit
          ? await renderKitReel(context.kit, {
            ...renderParams, timeoutMs: () => renderLimitMs(renderSeconds, timeLeft()), brandName: context.brandName, clutter: renderClutter,
            oneClip: !montage && (reel.montage_clips ?? []).length <= 1,
            ...(montageSubtitled ? { wordsUnplaced: true } : {}),
            publisherId: context.ownerUserId,
            trackCache,
            partLayouts,
            ownText: ownTextShowing(analysis, { startSeconds: window.startSeconds, endSeconds: window.startSeconds + renderSeconds }),
            // ENG-1337 — one clip's own subtitles (a joined montage's times are not its watch's) stay clear of the page's fade.
            // ENG-1442 — its captions burned in too (no longer cropped off), in the drawn file's frame and time.
            ...(!montage && (reel.montage_clips ?? []).length <= 1 && showsBurnedInWords(drawnWords, window)
              ? { ownSubtitles: { rows: burnedInWordRows(drawnWords, window) } } : {}),
          })
          : await renderBrandReel({ ...renderParams, timeoutMs: renderLimitMs(renderSeconds, timeLeft()) })
      } finally {
        costRefs.push(await recordComposeCost(service, {
          workspaceId: reel.client_workspace_id,
          ownerUserId: context.ownerUserId,
          externalId: `${composeKey}${keySuffix}`,
          seconds: (Date.now() - startedAt) / 1000,
          planItemId: reel.plan_item_id,
        }))
        await saveCosts()
      }
    }
    const rendered = await withRenderSlot(timeLeft() - RENDER_NEEDS_MS, async () => {
      try {
        return await renderOnce('')
      } catch (error) {
        if (!isRenderTimeout(error) || timeLeft() < RENDER_NEEDS_MS) throw error
        console.warn('[prepare-reel] render timed out; trying once more', { reelId: reel.id })
        return await renderOnce(':retry')
      }
    })
    // A reviewer's headline that cannot be placed is refused, not silently left out.
    // A reviewer's headline (or a style switch that loses it) that cannot be placed is refused.
    // ENG-1633 review — a switch to a video style that keeps the headline off the clip's own words goes
    // through with the note, as a first make in that style would; a reviewer's own headline is refused.
    if ((asked.headline !== undefined || (asked.style !== undefined && rendered.headlineLeftOut !== 'own_words')) && rendered.headlineLeftOut) {
      return finish('failed', `${headlineNote(rendered.headlineLeftOut)} The previous video is kept.`)
    }
    // ENG-1625 — the line went on the video: under a template's headline, or in a video style's headline space.
    const contextShown = 'contextShown' in rendered ? rendered.contextShown === true : Boolean(rendered.headlineFit?.context)
    // A reviewer's context line that does not go on the video is refused, never silently dropped.
    if (asked.context !== undefined && contextLine && !contextShown) {
      // ENG-1633 review — no headline went on (the clip's own words): a shorter line would not help.
      if (rendered.headlineLeftOut) return finish('failed', `${headlineNote(rendered.headlineLeftOut)} The line goes under it, so it is not added. The previous video is kept.`)
      return finish('failed', context.kit
        ? 'That line does not fit under the headline in this video\'s style. Try a shorter one. The previous video is kept.'
        : 'That line does not fit under the headline on this video. Try a shorter one. The previous video is kept.')
    }
    // ENG-1288 review — a style draws a too-long headline whole, over its space: a reviewer's is refused.
    if ((asked.headline !== undefined || asked.style !== undefined) && 'headlineOverflow' in rendered && rendered.headlineOverflow) {
      return finish('failed', 'That headline is too long for this style\'s headline space. Try a shorter one. The previous video is kept.')
    }

    // 6 — the cover: the sharpest frame of the finished reel (ENG-1040).
    // The cover comes from the clip itself, while the headline is on it — never the end card.
    const coverSpan = Math.min(
      window.endSeconds - window.startSeconds,
      !context.kit && context.style.recipe?.headline.timing === 'first_seconds' ? context.style.recipe.headline.seconds : Infinity,
    )
    // ENG-1177 — the cover: at the moment the watch named as the main action, cleaned of what was
    // added on top of the video and of board advertising, then checked (a look must find nothing
    // left); the brand layer is drawn on the cleaned frame as on the video.
    // Only a fresh watch (a first make, a swapped clip) speaks this window's timeline: a reviewer's
    // later change re-brands the cleaned frame kept at the first make (no second clean-up), and a
    // montage is not cleaned (its clips' text would need mapping onto the montage canvas).
    const freshWatch = !edit || edit.kind === 'swap'
    const timeline = coverTimeline ?? { start: window.startSeconds, end: window.endSeconds, crop: null }
    const keptSeconds = reel.cover_source_seconds == null ? null : Number(reel.cover_source_seconds)
    // ENG-1288 — a reel in a video style takes its cover from the composed video, drawn in the style.
    const keptCover = !context.kit && !freshWatch && reel.cover_source_path && keptSeconds !== null && keptSeconds >= window.startSeconds && keptSeconds <= window.endSeconds
      ? { path: reel.cover_source_path, seconds: keptSeconds, cleared: readCleared(reel.cover_cleared) }
      : null
    const mainAction = keptCover
      ? keptCover.seconds - window.startSeconds
      : freshWatch && typeof analysis?.main_action_seconds === 'number' ? analysis.main_action_seconds - timeline.start : null
    const subtitleSpansOn = rendered.subtitles && 'spans' in rendered.subtitles ? rendered.subtitles.spans : []
    // ENG-1177 — every cover look is paid for like the clean-up itself (so it counts toward the daily cap).
    const recordCoverLook = async (looked: LookResult<unknown>) => {
      if (!looked.called) return
      const completion = looked.completion
      const recorded = completion
        ? await recordOpenRouterCost(service, {
          workspaceId: reel.client_workspace_id,
          actorUserId: context.ownerUserId,
          operation: COVER_CLEAN_LEDGER_OPERATION,
          completion,
          planItemId: reel.plan_item_id,
        }).catch(() => ({ recorded: false as const }))
        : { recorded: false as const }
      costRefs.push({ provider: 'openrouter', externalId: completion?.requestId ?? null, costUsd: completion?.costUsd ?? null, recorded: recorded.recorded })
      await saveCosts()
    }
    // ENG-1177 — when the watch's moment is not in this reel (on 4cca57f0 it named 350 s of a 285 s
    // clip), a look picks the frame that shows the main action; sharpness alone chose a player resting.
    // The day's video spend, read once for the cover's paid looks and clean-up (a chat reel has no cap).
    const coverSpend = freshWatch
      ? (chat ? { totalUsd: 0 } : await videoSpendForDay(service, reel.client_workspace_id, reel.plan_date as string).catch(() => null))
      : null
    const chooseAction: ChooseActionFrame | undefined = coverSpend && !overVideoBudget({ totalUsd: coverSpend.totalUsd + COVER_PICK_ESTIMATE_USD })
      && timeLeft() >= COVER_PICK_MS + COVER_STILL_RENDER_MS + AFTER_RENDER_MS
      ? async (frames) => {
        const picked = await pickActionFrame(frames, analysis?.story_point || headline || '', { timeoutMs: COVER_PICK_MS })
        await recordCoverLook(picked)
        return picked.value
      }
      : undefined
    const cover = await pickCoverFrame(outPath, Math.max(1, Math.min(rendered.durationSeconds, coverSpan)), workDir, mainAction, subtitleSpansOn, chooseAction)
    let coverPng = cover?.png ?? null
    let coverCleaned = false
    // The cover's place in the reel (sent with the image, and alone where a platform takes no image).
    let coverAt: number | null = cover?.seconds ?? null
    let coverNote: string | null = null
    let cleanedFrame: { png: Buffer; cleared: CoverMask; sourceSeconds: number } | null = null
    // ENG-1442 — a pasted chat clip keeps its own captions and graphics on the cover too.
    const keepOwnWords = keepsPastedCover(reel, analysis as { pasted?: unknown } | null)
    if (keptCover) {
      const png = await readCoverSource(service, keptCover.path)
      if (png) cleanedFrame = { png, cleared: keptCover.cleared, sourceSeconds: keptCover.seconds }
      else coverNote = 'The cleaned cover could not be read back, so the plain frame is used.'
    } else if (context.kit) {
      // No clean-up: the cover is a frame of the finished video, drawn in its style.
    } else if (!freshWatch && reel.cover_cleaned) {
      coverNote = reel.cover_source_path
        ? 'The cleaned cover is outside the new trim, so the plain frame is used.'
        : 'The cleaned cover was not kept, so the plain frame is used.'
    } else if (freshWatch && cover) {
      // ENG-1200 — a montage's cover is cleaned too: its frame is the joined file's, so its clutter is
      // every clip's, placed on the canvas and the joined timeline (`montage.clutter`).
      const watchSeconds = montage ? cover.seconds : timeline.start + cover.seconds
      const cropAware = montage
        ? { clutter: montage.clutter, keepClear: montage.keepClear, ownLogoCorners: montage.ownLogoCorners }
        : analysis && timeline.crop
          ? { ...analysis, clutter: shiftBands(analysis.clutter ?? [], timeline.crop) }
          : analysis
      const mask = watchSeconds <= (montage ? montage.seconds : timeline.end) ? coverCleanMask(cropAware, watchSeconds, { keepOwnWords }) : null
      // ENG-1177 — the frame is looked at even when the watch saw nothing on it: the watch missed the
      // creator's "to be continued……" and the LED boards on 4cca57f0 (10 Oct).
      const affordable = coverSpend !== null && !overVideoBudget({ totalUsd: coverSpend.totalUsd + COVER_PICK_ESTIMATE_USD + COVER_CLEAN_ESTIMATE_USD })
      const frame = timeLeft() >= COVER_CLEAN_NEEDS_MS && affordable
        ? await extractClipFrame(source.path, join(workDir, 'cover-source.png'), window.startSeconds + cover.seconds)
        : null
      if (!affordable) {
        if (mask) coverNote = "Today's video budget is nearly used, so the cover was not cleaned."
      } else if (!frame) {
        if (mask) coverNote = 'There was no time to clean the cover, so the plain frame is used.'
      } else {
        const cleaned = await cleanCheckedCover({
          frame,
          watchMask: mask,
          // ENG-1322 (Andre, 15 Oct) — the poster's own logo stays on the cover.
          ownCorners: cropAware?.ownLogoCorners ?? [],
          keepOwnWords,
          faces: analysis?.keepClear ?? [],
          look: async (png, timeoutMs) => {
            const looked = await lookAtCover(png, { timeoutMs })
            await recordCoverLook(looked)
            return looked.value
          },
          // The clean-up only runs with room for the cover's render and the store after it.
          editMsLeft: () => timeLeft() - COVER_STILL_RENDER_MS - AFTER_RENDER_MS - COVER_SLACK_MS,
          minEditMs: COVER_EDIT_MIN_MS,
          maxEditMs: COVER_EDIT_MAX_MS,
          workspaceId: reel.client_workspace_id,
          planItemId: reel.plan_item_id,
        })
        // One cost row per image edit (the second try has its own key), so a known cost is never lost
        // to an unknown one beside it.
        for (const [n, costUsd] of cleaned.attemptCosts.entries()) {
          const coverKey = `${costKey}:reel-cover:${reel.version}:${reel.attempts}${n > 0 ? `:retry${n}` : ''}`
          const recorded = costUsd !== null
            ? await recordOpenRouterCost(service, {
              workspaceId: reel.client_workspace_id,
              actorUserId: context.ownerUserId,
              operation: COVER_CLEAN_LEDGER_OPERATION,
              completion: { costUsd, requestId: coverKey },
              planItemId: reel.plan_item_id,
            }).catch(() => ({ recorded: false as const }))
            : { recorded: false as const }
          costRefs.push({ provider: 'openrouter', externalId: recorded.recorded ? coverKey : null, costUsd, recorded: recorded.recorded })
        }
        if (cleaned.attemptCosts.length > 0) await saveCosts()
        coverNote = cleaned.note
        if (cleaned.png) cleanedFrame = { png: cleaned.png, cleared: cleaned.cleared ?? { bands: [], corners: [] }, sourceSeconds: window.startSeconds + cover.seconds }
      }
    }
    if (cleanedFrame) {
      const cleared = cleanedFrame.cleared
      const branded = timeLeft() > COVER_STILL_RENDER_MS + AFTER_RENDER_MS
        ? await brandCoverStill(cleanedFrame.png, {
          ...renderParams,
          // ENG-1625 review — the cover's line only when the video has it (its cleared bands can make room the video lacked).
          contextLine: contextShown ? contextLine : null,
          // Only what was really cleared may be used by the headline and logo.
          keepClear: (renderParams.keepClear ?? []).filter((band) => !(band.kind === 'text' && cleared.bands.some((c) => c.top === band.top && c.bottom === band.bottom))),
          ownLogoCorners: (renderParams.ownLogoCorners ?? []).filter((corner) => !cleared.corners.includes(corner)),
          recipe: renderParams.recipe
            ? { ...renderParams.recipe, headline: { ...renderParams.recipe.headline, timing: 'whole' }, endCard: { ...renderParams.recipe.endCard, show: false } }
            : renderParams.recipe,
        }, workDir, timeLeft, async (seconds) => {
          costRefs.push(await recordComposeCost(service, {
            workspaceId: reel.client_workspace_id,
            ownerUserId: context.ownerUserId,
            externalId: `${costKey}:reel-cover-render:${reel.version}:${reel.attempts}`,
            seconds,
            planItemId: reel.plan_item_id,
          }))
          await saveCosts()
        })
        : null
      if (branded) {
        coverPng = branded
        coverCleaned = true
        coverNote = keepOwnWords ? PASTED_COVER_CLEANED_NOTE : 'Cover cleaned of text and logos.'
        coverAt = cleanedFrame.sourceSeconds - window.startSeconds
      } else {
        coverNote = 'The cleaned cover could not be finished, so the plain frame is used.'
      }
    }
    // The cleaned frame is kept for later changes (once; a swap keeps the new clip's).
    let coverSource: { cover_source_path: string | null; cover_source_seconds: number | null; cover_cleared: CoverMask | null } | null = null
    if (freshWatch) {
      const path = coverCleaned && cleanedFrame ? await keepCoverSource(service, context.ownerUserId, reel.id, cleanedFrame.png) : null
      coverSource = { cover_source_path: path, cover_source_seconds: path && cleanedFrame ? cleanedFrame.sourceSeconds : null, cover_cleared: path && cleanedFrame ? cleanedFrame.cleared : null }
    }

    // 7 — store and record. An edit updates the SAME piece in place; a first make creates it.
    stored = await storeClipReel({
      serviceClient: service,
      ownerUserId: context.ownerUserId,
      reelId: randomUUID(),
      videoPath: rendered.path,
      stillBytes: coverPng,
    })
    // A cover image that could not be stored is no cleaned cover.
    if (coverCleaned && !stored.thumbnailUrl) {
      coverCleaned = false
      coverNote = 'The cleaned cover could not be saved, so the frame time is used.'
    }
    const pieceParams = {
      headline: headline ?? source.caption?.slice(0, 120) ?? 'Video',
      caption,
      videoUrl: stored.videoUrl,
      thumbnailUrl: stored.thumbnailUrl,
      durationSeconds: rendered.durationSeconds,
      // Credit is in the caption only (Andre, 5 Oct): nothing is burned into the video.
      credit: '',
      footage: { source_post_url: source.postUrl, owner_handle: source.account, licence_note: null },
      planItemId: reel.plan_item_id,
      ...(coverAt !== null ? { coverSeconds: coverAt } : {}),
      coverCleaned,
      platform: source.platform,
    }
    let contentOutputId: string
    if (reel.content_output_id) {
      const updated = await updateClipReelContentOutput(service, reel.content_output_id, pieceParams)
      if (!updated.ok) return finish('failed', 'The changed video could not be saved.')
      contentOutputId = reel.content_output_id
    } else {
      const created = await createClipReelContentOutput(service, {
        ...pieceParams,
        workspaceId: reel.client_workspace_id,
        ownerUserId: context.ownerUserId,
        // No news sources: a reposted video needs none (no 2-source rule), and the creator is credited
        // in the caption. Its class is therefore `creative`, never a social-only `factual_unverified`.
        sources: [],
        language: 'en',
        // ENG-1182 — a chat reel's piece belongs to its conversation (the chat shows "Open piece").
        ...(chat ? { conversationId: reel.conversation_id } : {}),
      })
      if (!created.ok) return finish('failed', 'The finished video could not be saved.')
      contentOutputId = created.contentOutputId
      pieceMade = true
      // ENG-1182 — a chat reel's piece exists: linked to it and its charge settled in one write, so
      // no later failure (this slot's or the sweep's) can refund a reel the chat already offers.
      if (chat) await settleChatReelCharge(service, reel.id, contentOutputId)
    }
    // The saved piece now points at the files, so no later failure may delete them.
    const finished = stored
    stored = null

    if (edit) {
      // Whatever approval the item carries was for the previous video — cleared before the new one
      // is offered, so a fresh approval of the new video is never the one wiped.
      const { error: clearError } = await service.from('daily_plan_items').update({ video_approved_at: null, video_approved_by: null }).eq('id', reel.plan_item_id)
      if (clearError) throw new Error(`approval clear failed: ${clearError.message}`)
    }
    // The reel is marked ready FIRST and the story linked LAST: a story that points at a video is
    // then always a ready one. A link that fails turns the reel back to failed.
    await updateReel(service, reel.id, {
      status: 'ready',
      error: null,
      edit: null,
      edit_error: null,
      version: reel.version + (edit ? 1 : 0),
      ...(swap ? { source_post_url: source.postUrl, account: source.account, platform: source.platform, source_caption: source.caption, source_seconds: cutSeconds ?? probed.durationSeconds, source_width: probed.width, source_height: probed.height, ...(kept ?? { source_video_url: null, source_storage_path: null, source_storage_provider: null }) } : {}),
      // ENG-1173 — the card names and links whom the caption credits (a clean copy's ORIGINAL creator).
      ...(prewatched ? { source_post_url: source.postUrl, account: source.account, platform: source.platform } : {}),
      // ENG-1176 — what the montage used (the card lists every creator); a swapped-in clip is one clip.
      ...(montage ? { montage_clips: montage.clips } : {}),
      ...(swap ? { montage_clips: null, montage_candidate_ids: [] } : {}),
      // ENG-1503 — a swap to one of the day's watched clips points the reel at it; any other swap leaves
      // the reel pointing at no candidate (the old one is not the video any more).
      ...(swap ? { candidate_id: swap.candidate_id ?? null } : {}),
      window_start: window.startSeconds,
      window_end: Math.min(window.endSeconds, probed.durationSeconds),
      window_reason: window.reason,
      trim_checked: window.trimChecked,
      trim_adjustments: window.adjustments,
      analysis: (context.kit && analysis ? { ...analysis, render_clutter: renderClutter, ...(montageSubtitled ? { words_unplaced: true } : {}) } : analysis) as unknown as Record<string, unknown> | null,
      headline,
      context_line: contextLine,
      caption,
      headline_note: headline
        ? (rendered.headlineLeftOut ? headlineNote(rendered.headlineLeftOut) : null)
        : (headlineError ?? null),
      // A learned style's planner template is not its name: `template` names a BUILT-IN only.
      // ENG-1288 — a reel in a video style names its kit; the reel-look columns are left empty.
      // ENG-1856 — a chat reel drawn in a reel template records it, as a morning reel does.
      ...(chat && !context.kit ? {} : { kit_ref: context.kit?.ref ?? null }),
      // ENG-1858 — the parts drawn in another layout, kept so a later change draws them again.
      layout_parts: partLayouts,
      template: context.kit || context.style.styleId ? null : context.template,
      style_id: !context.kit && context.style.styleId && await styleStillExists(service, context.style.styleId) ? context.style.styleId : null,
      layout: rendered.layout
        ? { mode: rendered.layout.mode, shape: rendered.layout.shape, position: rendered.layout.headline?.position ?? null, logo: Boolean(rendered.layout.logo), coversClipText: Boolean(rendered.layout.headline?.coversClipText), contextShown }
        : { mode: 'kit', shape: null, position: null, logo: Boolean(branding.logo), coversClipText: false, contextShown },
      content_output_id: contentOutputId,
      video_url: finished.videoUrl,
      cover_url: finished.thumbnailUrl,
      cover_seconds: coverAt,
      cover_cleaned: coverCleaned,
      cover_note: coverNote,
      ...(coverSource ?? {}),
      cost_refs: costRefRows(costRefs),
      made_at: new Date().toISOString(),
    })
    // ENG-1503 — the picked clip is this day's video now: chosen, so the spare sweep never deletes the
    // file the reel may still point at, and the day's repeat check sees it as used.
    if (swap?.candidate_id) await updateCandidate(service, swap.candidate_id, { status: 'chosen' }).catch(() => false)
    if (!edit && !chat) {
      const { error: itemError } = await service
        .from('daily_plan_items')
        .update({ content_output_id: contentOutputId })
        .eq('id', reel.plan_item_id)
      if (itemError) {
        // The saved video stays (its content row points at it); the reel is failed so nothing offers
        // it for approval — and (ENG-1289) its charge is given back, as no reel came of it.
        if (chargeOnRow && reelCharge) await refundChatReel(service, { id: reel.id, chat_charge: reelCharge }, 'failed', 'Morning video reel', { linked: true })
        reelCharge = null
        return finish('failed', 'The finished video could not be attached to its story.')
      }
    }
    // ENG-1289 — the reel is made and on its story: its charge is kept, and no later failure or sweep
    // gives it back. (A slot that dies before this leaves the row `ready`, which no sweep refunds.)
    if (chargeOnRow && reelCharge) {
      await service.from('editorial_reels').update({ chat_charge: { ...reelCharge, status: 'settled' } }).eq('id', reel.id).eq('chat_charge->>status', 'ok')
    }
    // ENG-1468 — the reel is made and on its story; with the time left in its own slot (never the
    // shared sweep's), the clip too large to keep before the render is kept now, smaller. Never at the
    // reel's cost: a failure only logs. (A full-HD clip over ~86 s cannot be copied inside ffmpeg's limit even
    // at 720 px; it is still not kept, and says so.) ENG-1600 — a chat reel's clip too.
    if (!edit && !kept && keptTooLarge && options.deadlineMs === undefined) {
      const after = await keepSource(service, context.ownerUserId, keepName(), source.path, {
        durationSeconds: probed.durationSeconds,
        ...smallerCopyFrame(probed.width, probed.height),
        window: null,
        budgetMs: () => timeLeft() - AFTER_REEL_KEEP_RESERVE_MS,
        onCompute: async (seconds) => {
          costRefs.push(await recordComposeCost(service, {
            workspaceId: reel.client_workspace_id,
            ownerUserId: context.ownerUserId,
            externalId: `${costKey}:reel-keep-after:${reel.version}:${reel.attempts}`,
            seconds,
            planItemId: reel.plan_item_id,
          }))
          await saveCosts()
        },
      })
      if (after.kept) {
        const savedKept = after.kept
        // Only onto this version of the reel, and only while it still keeps nothing: a clip swapped in
        // meanwhile keeps its own, never this one.
        const { data: recorded, error: recordError } = await service
          .from('editorial_reels')
          .update({
            ...savedKept,
            ...(wordsToCache ? { subtitle_words: subtitleWordsCache(savedKept.source_storage_path, window.startSeconds, renderSeconds, wordsToCache) } : {}),
            updated_at: new Date().toISOString(),
          })
          .eq('id', reel.id)
          .eq('version', reel.version)
          .is('source_storage_path', null)
          .select('id')
          .maybeSingle()
        if (recorded && !recordError) {
          if (prewatched && keepOwnSource && watchedCandidateId) await freeWatchedClips(prewatched)
        } else {
          console.warn('[prepare-reel] the clip kept after the reel was not recorded', { reelId: reel.id, error: recordError?.message ?? 'the reel changed meanwhile' })
          await deleteVideoFromStorage(savedKept.source_storage_path, savedKept.source_storage_provider as StorageProvider, service).catch(() => undefined)
        }
      }
    }
    // ENG-1176 — a montage that fell back to its lead clip: the other clips' files are no one's now
    // (a no-op for a montage, whose clips were freed once the joined file was kept).
    if (!edit) await freeMontageClips(service, reel)
    return { status: 'ready', reelId: reel.id, contentOutputId }
  } catch (error) {
    console.error('[prepare-reel] failed', { reelId: reel.id, owner: ownerUserId, error: error instanceof Error ? error.message : String(error) })
    // ENG-1460 — a render stopped by its limit when the slot had cut that limit short is out of time,
    // not broken. One that timed out with all the time a reel is given would only fail again.
    // ENG-1698 — a timed-out render says so ("timed out after 133 s"), not just "could not be made".
    const why = isRenderTimeout(error) ? (error as Error).message : 'The video could not be made.'
    if (!edit && renderWasSqueezed && isRenderTimeout(error)) return outOfTime(why)
    return finish('failed', edit ? 'The change could not be made. The previous video is kept.' : why)
  } finally {
    if (workDir) await rm(workDir, { recursive: true, force: true }).catch(() => undefined)
  }
}

/** ENG-1177 — what a kept cover cleared, read defensively (a malformed value clears nothing). */
function readCleared(value: unknown): CoverMask {
  const v = value && typeof value === 'object' ? value as { bands?: unknown; corners?: unknown } : {}
  return {
    bands: Array.isArray(v.bands) ? v.bands.filter((b): b is { top: number; bottom: number } => typeof b?.top === 'number' && typeof b?.bottom === 'number') : [],
    corners: Array.isArray(v.corners) ? v.corners.filter((c): c is CoverMask['corners'][number] => ['top_left', 'top_right', 'bottom_left', 'bottom_right'].includes(c)) : [],
  }
}

/** ENG-1177 — the cleaned cover frame, kept (private bucket) so later changes re-brand it. Null on failure. */
async function keepCoverSource(service: SupabaseClient, ownerUserId: string, reelId: string, png: Buffer): Promise<string | null> {
  const path = `${ownerUserId}/reel-cover-src-${reelId}-${randomUUID()}.png`
  const { error } = await service.storage.from(KEPT_SOURCE_BUCKET).upload(path, png, { contentType: 'image/png', upsert: false })
  if (error) {
    console.warn('[prepare-reel] the cleaned cover frame could not be kept', { reelId, error: error.message })
    return null
  }
  return path
}

async function readCoverSource(service: SupabaseClient, path: string): Promise<Buffer | null> {
  try {
    const { data, error } = await service.storage.from(KEPT_SOURCE_BUCKET).download(path)
    return error || !data ? null : Buffer.from(await data.arrayBuffer())
  } catch {
    return null
  }
}

/**
 * ENG-1177 — the brand layer drawn on the cleaned cover frame, exactly as on the video: an 8 s clip
 * of the still goes through the same renderer and one frame is taken. Null on any failure.
 */
async function brandCoverStill(
  png: Buffer,
  params: Parameters<typeof renderBrandReel>[0],
  workDir: string,
  timeLeft: () => number,
  recordRender: (seconds: number) => Promise<void>,
): Promise<Buffer | null> {
  const stillPng = join(workDir, 'cover-clean.png')
  const stillClip = join(workDir, 'cover-still.mp4')
  const out = join(workDir, 'cover-reel.mp4')
  let startedAt: number | null = null
  try {
    await writeFile(stillPng, png)
    await stillToClip(stillPng, stillClip, 8.5, Math.max(5_000, Math.min(30_000, timeLeft() - COVER_STILL_RENDER_MS - AFTER_RENDER_MS / 2)))
    const still = await probeMedia(stillClip)
    const rendered = await withRenderSlot(timeLeft() - COVER_STILL_RENDER_MS - AFTER_RENDER_MS, () => {
      startedAt = Date.now()
      return renderBrandReel({
        ...params,
        clipPath: stillClip,
        outPath: out,
        sourceWidth: still.width ?? params.sourceWidth,
        sourceHeight: still.height ?? params.sourceHeight,
        startSeconds: 0,
        durationSeconds: 8,
        // The cover is a still: no one speaks in it.
        spokenWords: null,
        timeoutMs: Math.max(5_000, Math.min(COVER_STILL_RENDER_MS, timeLeft() - AFTER_RENDER_MS)),
      })
    })
    return await extractClipFrame(rendered.path, join(workDir, 'cover-branded.png'), 1)
  } catch (error) {
    console.warn('[prepare-reel] the cleaned cover could not be branded; the plain frame is kept', { error: (error as Error).message })
    return null
  } finally {
    if (startedAt !== null) await recordRender((Date.now() - startedAt) / 1000)
  }
}

/** ENG-1176 — the montage's other clips' kept files, freed when no montage was made of them. Best effort. */
export async function freeMontageClips(service: SupabaseClient, reel: Pick<EditorialReelRow, 'candidate_id' | 'montage_candidate_ids'>): Promise<void> {
  for (const id of reel.montage_candidate_ids ?? []) {
    if (id === reel.candidate_id) continue
    const c = await getCandidate(service, id).catch(() => null)
    if (!c?.source_storage_path || !c.source_storage_provider) continue
    await updateCandidate(service, id, { source_storage_path: null, source_storage_provider: null, source_video_url: null }).catch(() => false)
    await deleteVideoFromStorage(c.source_storage_path, c.source_storage_provider as StorageProvider, service).catch(() => undefined)
  }
}

/** ENG-1176 — how many of a montage's clips a window of the JOINED file would leave out entirely. PURE. */
export function montageClipsLeftOut(clips: EditorialReelRow['montage_clips'], window: { startSeconds: number; endSeconds: number }): number {
  let offset = 0
  let leftOut = 0
  for (const clip of clips ?? []) {
    const from = offset
    offset += clip.end - clip.start
    // At least a second of each clip stays in.
    if (Math.min(offset, window.endSeconds) - Math.max(from, window.startSeconds) < 1) leftOut += 1
  }
  return leftOut
}

interface Montage {
  path: string
  bytes: number
  seconds: number
  clips: MontageClipRecord[]
  keepClear: NonNullable<ReelWatchResult['analysis']>['keepClear']
  ownLogoCorners: NonNullable<NonNullable<ReelWatchResult['analysis']>['ownLogoCorners']>
  /** ENG-1200 — every clip's clutter on the canvas and the joined timeline (for the cover clean-up). */
  clutter: ClutterItem[]
  /** The other clips (not the lead), as read back. */
  members: Array<Prewatched & { candidateId: string }>
}

/**
 * ENG-1176 — the lead and its other clips joined into one file. Null (a one-clip reel then) when no
 * other clip can be used or the join fails; every clip's own costs are already on its candidate row.
 */
async function buildMontage(
  service: SupabaseClient,
  reel: EditorialReelRow,
  lead: Prewatched,
  context: ItemContext,
  workDir: string,
  timeLeft: () => number,
  afterJoin: number,
  recordJoin: (seconds: number) => Promise<void>,
): Promise<Montage | null> {
  const ids = (reel.montage_candidate_ids ?? []).filter((id) => id !== reel.candidate_id)
  // One at a time: each file can be large, and other reels share this instance's memory.
  const loaded: Array<(Prewatched & { candidateId: string }) | null> = []
  for (const [i, id] of ids.entries()) {
    if (timeLeft() < afterJoin + MONTAGE_JOIN_NEEDS_MS) break
    const member = await loadPrewatched(service, id, join(workDir, `montage-${i}.mp4`)).catch(() => null)
    loaded.push(member ? { ...member, candidateId: id } : null)
  }
  const probe = async (clip: Prewatched) => {
    const probed = await probeMedia(clip.source.path).catch(() => null)
    if (!probed?.width || !probed.height || !probed.hasAudio || probed.durationSeconds == null) return null
    const end = Math.min(clip.window.endSeconds, probed.durationSeconds)
    return end - clip.window.startSeconds >= MONTAGE_MIN_CLIP_SECONDS ? { width: probed.width, height: probed.height, end } : null
  }
  const leadProbe = await probe(lead)
  if (!leadProbe) return null
  const members: Array<{ clip: Prewatched & { candidateId: string }; probed: { width: number; height: number; end: number } }> = []
  for (const member of loaded) {
    // The same footage (a re-post, or a clean copy of the lead) is never cut in twice.
    if (!member || [lead, ...members.map((m) => m.clip)].some((c) => c.source.postUrl === member.source.postUrl)) continue
    const probed = await probe(member)
    if (probed) members.push({ clip: member, probed })
  }
  if (members.length === 0) return null

  const all = [{ clip: lead as Prewatched, probed: leadProbe }, ...members]
  const clips: MontageClip[] = all.map(({ clip, probed }) => ({
    path: clip.source.path,
    width: probed.width,
    height: probed.height,
    window: { startSeconds: clip.window.startSeconds, endSeconds: probed.end },
    crop: clip.crop,
    ...(clip.patches.length ? { patches: clip.patches } : {}),
    sentenceEnds: clip.analysis?.sentence_end_seconds ?? [],
    keepClear: clip.analysis?.keepClear ?? [],
    ownLogoCorners: clip.analysis?.ownLogoCorners ?? [],
  }))
  // At most 60 s: the style's length never cuts a reel (ENG-1317).
  const cuts = planMontageCuts(clips, MONTAGE_MAX_SECONDS)
  // Never shorter than a one-clip reel may be (the lead alone would have made one).
  if (cuts.reduce((sum, cut) => sum + (cut.end - cut.start), 0) < REEL_MIN_SOURCE_SECONDS + 0.5) return null
  const canvas = montageCanvas(clips)
  const outPath = join(workDir, 'montage.mp4')
  let startedAt = Date.now()
  try {
    // The wait leaves room for the join itself; a slot reached too late joins nothing.
    const joined = await withRenderSlot(timeLeft() - afterJoin - MONTAGE_JOIN_NEEDS_MS, async () => {
      startedAt = Date.now()
      const room = timeLeft() - afterJoin
      if (room < MONTAGE_JOIN_NEEDS_MS) return false
      await joinMontage(clips, cuts, canvas, outPath, Math.min(MONTAGE_JOIN_MAX_MS, room))
      return true
    })
    if (!joined) return null
  } catch (error) {
    console.warn('[prepare-reel] the montage join failed; the lead clip is used alone', { reelId: reel.id, error: (error as Error).message })
    return null
  } finally {
    await recordJoin((Date.now() - startedAt) / 1000)
  }
  const bytes = (await stat(outPath)).size
  return {
    path: outPath,
    bytes,
    seconds: cuts.reduce((sum, cut) => sum + (cut.end - cut.start), 0),
    clips: all.map(({ clip }, i) => ({ account: clip.source.account, platform: clip.source.platform, post_url: clip.source.postUrl, start: cuts[i].start, end: cuts[i].end })),
    clutter: montageClutter(clips.map((c, i) => ({ ...c, clutter: all[i].clip.analysis?.clutter ?? [] })), cuts, canvas),
    keepClear: montageKeepClear(clips, canvas),
    ownLogoCorners: montageLogoCorners(clips, canvas),
    members: members.map((m) => m.clip),
  }
}

/** ENG-1182 — a style the operator named in chat: a confirmed learned style, or a built-in, by name. */
async function styleRefByName(service: SupabaseClient, workspaceId: string, name: string): Promise<string | null> {
  const wanted = name.trim().toLowerCase().replace(/\s+style$/, '')
  if (!wanted) return null
  const { data } = await service.from('brand_reel_styles').select('id, name').eq('client_workspace_id', workspaceId).eq('status', 'confirmed').is('kit', null)
  const learned = ((data ?? []) as Array<{ id: string; name: string }>).find((s) => s.name.trim().toLowerCase().includes(wanted) || wanted.includes(s.name.trim().toLowerCase()))
  if (learned) return learned.id
  const builtIn = Object.entries(BUILT_IN_NAMES).find(([, label]) => label.toLowerCase().includes(wanted) || wanted.includes(label.toLowerCase()))
  return builtIn ? `builtin:${builtIn[0]}` : null
}

/**
 * ENG-1182 — a chat reel's clip, found and watched in its find step and kept on the row: read back
 * like a morning candidate's, so the maker does not download or watch it twice.
 *
 * ENG-1600 — a clip too large to keep in the find step (`keep_after_reel`) is downloaded again
 * instead (`downloadAgain`: null when it cannot be, or is not the clip the find step watched); it is
 * kept, smaller, once the reel is made.
 */
async function chatPrewatched(
  service: SupabaseClient,
  reel: EditorialReelRow,
  dest: string,
  downloadAgain: () => Promise<{ path: string; bytes: number } | null>,
): Promise<Prewatched | null> {
  if (!reel.analysis) return null
  if (reel.window_start == null || reel.window_end == null) return null
  const { keep_after_reel: keepAfterReel, ...analysis } = reel.analysis as Record<string, unknown>
  const stored = reel.source_storage_path && reel.source_storage_provider && reel.source_video_url
    ? { source_storage_path: reel.source_storage_path, source_storage_provider: reel.source_storage_provider, source_video_url: reel.source_video_url }
    : null
  if (!stored && keepAfterReel !== true) return null
  const file = stored ? await fetchKeptSource(service, reel, dest) : await downloadAgain()
  if (!file) return null
  const plan = (analysis as { clean_plan?: CleanPlan }).clean_plan
  return {
    source: { path: file.path, bytes: file.bytes, caption: reel.source_caption, seedTranscript: null, account: reel.account, platform: reel.platform, postUrl: reel.source_post_url },
    crop: plan?.kind === 'crop' ? { top: plan.top, bottom: plan.bottom } : null,
    patches: planPatches(plan),
    window: {
      startSeconds: Number(reel.window_start),
      endSeconds: Number(reel.window_end),
      reason: reel.window_reason ?? '',
      trimChecked: reel.trim_checked ?? false,
      adjustments: reel.trim_adjustments ?? [],
    },
    analysis: analysis as unknown as ReelWatchResult['analysis'],
    kept: stored,
  }
}

interface Prewatched {
  source: { path: string; bytes: number; caption: string | null; seedTranscript: null; account: string; platform: ReelCreditPlatform; postUrl: string }
  /** ENG-1173 — clutter bands to crop off before drawing. */
  crop: { top: number; bottom: number } | null
  /** ENG-1322 — clutter blurred where it sits, before drawing. */
  patches: ClutterPatch[]
  window: { startSeconds: number; endSeconds: number; reason: string; trimChecked: boolean; adjustments: string[] }
  analysis: ReelWatchResult['analysis']
  /** ENG-1600 — null for a chat clip too large to keep before the reel (downloaded again). */
  kept: KeptSource | null
}

/**
 * ENG-1171 — a chosen candidate's kept download and watch, read back. Null (the reel then downloads
 * and watches as before) when the candidate was not watched to the end or its file cannot be read.
 */
async function loadPrewatched(service: SupabaseClient, candidateId: string, dest: string): Promise<Prewatched | null> {
  const candidate = await getCandidate(service, candidateId).catch(() => null)
  if (!candidate?.analysis || !candidate.source_storage_path || !candidate.source_storage_provider || !candidate.source_video_url) return null
  if (candidate.window_start == null || candidate.window_end == null) return null
  const file = await fetchKeptSource(service, candidate, dest)
  if (!file) return null
  // ENG-1173 — a clean copy is credited to the ORIGINAL creator, and the original post is the link.
  const credit = candidate.analysis.credit as { account?: unknown; post_url?: unknown; platform?: unknown } | undefined
  const creditAccount = typeof credit?.account === 'string' ? credit.account : candidate.account
  const creditUrl = typeof credit?.post_url === 'string' ? credit.post_url : candidate.post_url
  const creditPlatform = credit?.platform === 'instagram' || credit?.platform === 'tiktok' || credit?.platform === 'x' || credit?.platform === 'youtube' ? credit.platform : candidate.platform
  const plan = candidate.analysis.clean_plan as CleanPlan | undefined
  return {
    source: { path: file.path, bytes: file.bytes, caption: candidate.source_caption ?? candidate.caption, seedTranscript: null, account: creditAccount, platform: creditPlatform, postUrl: creditUrl },
    crop: plan?.kind === 'crop' ? { top: plan.top, bottom: plan.bottom } : null,
    patches: planPatches(plan),
    window: {
      startSeconds: Number(candidate.window_start),
      endSeconds: Number(candidate.window_end),
      reason: candidate.window_reason ?? '',
      trimChecked: candidate.trim_checked ?? false,
      adjustments: candidate.trim_adjustments ?? [],
    },
    analysis: candidate.analysis as unknown as ReelWatchResult['analysis'],
    kept: { source_storage_path: candidate.source_storage_path, source_storage_provider: candidate.source_storage_provider, source_video_url: candidate.source_video_url },
  }
}

/** A style deleted while this video was made is not recorded (the column would refuse it). */
async function styleStillExists(service: SupabaseClient, styleId: string): Promise<boolean> {
  const { data } = await service.from('brand_reel_styles').select('id').eq('id', styleId).maybeSingle()
  return Boolean(data)
}

/** The kept source's cost refs, carried so an edit adds to them rather than replacing them. */
function readCostRefs(rows: EditorialReelRow['cost_refs']): ReelCostRef[] {
  return (rows ?? []).map((row) => ({
    provider: row.provider as ReelCostRef['provider'],
    externalId: row.external_id,
    costUsd: row.cost_usd,
    recorded: row.recorded,
  }))
}

/** ENG-1617 — the clean copy a reel's clip is made from, when one replaced it (the row's link is whom it credits). */
function cleanCopyUrlOf(analysis: unknown): string | null {
  const url = (analysis as { clean_copy?: { post_url?: unknown } } | null)?.clean_copy?.post_url
  return typeof url === 'string' && url ? url : null
}

function isReelSourcePlatform(platform: string): platform is ReelSourcePlatform {
  return platform === 'instagram' || platform === 'tiktok' || platform === 'x'
}

/** `@handle` from an Instagram or TikTok post link, when the link names one. */
const handleFromUrl = handleFromPostUrl

/**
 * ENG-1039 — keep the downloaded source in storage; a failure only means a later edit re-downloads.
 *
 * ENG-1230 — a file over the bucket's limit is kept as a smaller copy (`keep-source.ts`): cut to
 * `fit.window` plus a margin and re-encoded to fit, one ffmpeg at a time (`withRenderSlot`) inside
 * `fit.budgetMs`. A cut is returned so the caller moves its times onto the copy (`rebaseOntoCut`).
 * Without `fit` (the window is not known yet) a large file is not kept: `too_large`, so the caller
 * keeps it once the watch has chosen the window.
 */
export async function keepSource(
  service: SupabaseClient,
  ownerUserId: string,
  rowId: string,
  path: string,
  fit?: {
    durationSeconds: number
    /** ENG-1463 — the frame's pixels: a full-HD copy is costed at a server's pace. Unknown: the old estimate. */
    pixels?: number | null
    /** ENG-1468 — scale the copy so its shorter side is this (the copy kept after the reel is made). */
    shortSide?: number
    window: { startSeconds: number; endSeconds: number } | null
    /** How long the copy may take, its wait for the render slot included. */
    budgetMs: () => number
    /** The copy's compute, recorded like a render's. */
    onCompute?: (seconds: number) => Promise<void>
  },
): Promise<KeepResult> {
  try {
    let keepPath = path
    let cut: KeptCut | null = null
    const bytes = (await stat(path)).size
    if (bytes > KEPT_SOURCE_SAFE_BYTES) {
      const planned = fit ? planKeptCopy({ bytes, durationSeconds: fit.durationSeconds }, fit.window) : null
      const plan = planned && fit?.shortSide ? { ...planned, shortSide: fit.shortSide } : planned
      if (!fit || !plan) return { kept: null, why: 'too_large' }
      const copyPath = `${path}.kept.mp4`
      const needs = shrinkNeedsMs(plan, fit.pixels)
      // ENG-1463 review — a copy that no slot could finish is never started (staging, 20 Oct: an
      // 85.7 s full-HD copy ran 168 s and 120 s, and both failed). One that this slot cannot finish
      // waits below for want of time.
      if (needs > SHRINK_MAX_MS) {
        console.warn('[prepare-reel] a smaller copy of this clip could not finish in time; not kept', { bytes, seconds: plan.seconds, needsMs: needs })
        return { kept: null, why: 'too_large' }
      }
      let startedAt: number | null = null
      let room = 0
      try {
        const made = await withRenderSlot(fit.budgetMs() - needs, async () => {
          room = fit.budgetMs()
          if (room < needs) return false
          startedAt = Date.now()
          await shrinkForKeeping(path, copyPath, plan, shrinkLimitMs(needs, room))
          return true
        })
        if (!made) {
          console.warn('[prepare-reel] no time to make a smaller copy of a large clip', { bytes })
          return { kept: null, why: 'too_large', noTime: true }
        }
      } catch (error) {
        console.warn('[prepare-reel] a smaller copy of a large clip could not be made', { bytes, error: (error as Error).message })
        // ENG-1600 — stopped at the slot's room (prod, 24 Oct: killed at 120 s with more estimated room
        // than that): a longer slot might finish it. Stopped at its own limit, or failed for another
        // reason, it would fail again.
        const forRoom = (error as { killed?: boolean }).killed && shrinkLimitMs(needs, room) === room
        return forRoom ? { kept: null, why: 'too_large', noTime: true } : { kept: null, why: 'too_large' }
      } finally {
        if (startedAt !== null) await fit.onCompute?.((Date.now() - startedAt) / 1000).catch(() => undefined)
      }
      const copyBytes = (await stat(copyPath)).size
      if (copyBytes > KEPT_SOURCE_SAFE_BYTES) {
        console.warn('[prepare-reel] the smaller copy is still over the limit', { bytes, copyBytes })
        return { kept: null, why: 'too_large' }
      }
      const probed = await probeMedia(copyPath).catch(() => null)
      cut = {
        fromSeconds: plan.fromSeconds,
        seconds: probed?.durationSeconds ?? plan.seconds,
        originalSeconds: fit.durationSeconds,
        ...(probed?.width && probed.height ? { width: probed.width, height: probed.height } : {}),
      }
      keepPath = copyPath
    }
    const uploaded = await uploadVideoToStorage(await readFile(keepPath), ownerUserId, rowId, service, true)
    const kept: KeptSource = { source_storage_path: uploaded.storagePath, source_storage_provider: uploaded.storageProvider, source_video_url: uploaded.videoUrl }
    return { kept, cut, path: keepPath }
  } catch (error) {
    console.warn('[prepare-reel] could not keep the source clip; edits will need a swap', { error: (error as Error).message })
    return { kept: null, why: 'failed' }
  }
}

/**
 * Read the kept source back to disk, bounded. Null when it cannot be read.
 *
 * Through the storage API with the service client, not the public link: a bucket's public setting is
 * not this code's to assume (staging's video bucket was found private on 6 Oct, and every edit there
 * failed reading its own clip back). The public link is only the fallback for other providers.
 */
export async function fetchKeptSource(
  service: SupabaseClient,
  reel: Pick<EditorialReelRow, 'source_storage_path' | 'source_storage_provider' | 'source_video_url'>,
  dest: string,
): Promise<{ path: string; bytes: number } | null> {
  try {
    let buffer: Buffer
    if (reel.source_storage_provider === 'supabase' && reel.source_storage_path) {
      const { data, error } = await service.storage.from(KEPT_SOURCE_BUCKET).download(reel.source_storage_path)
      if (error || !data) return null
      buffer = Buffer.from(await data.arrayBuffer())
    } else {
      if (!reel.source_video_url) return null
      const res = await fetch(reel.source_video_url, { signal: AbortSignal.timeout(60_000) })
      if (!res.ok) return null
      buffer = Buffer.from(await res.arrayBuffer())
    }
    if (buffer.length === 0 || buffer.length > MAX_SOURCE_VIDEO_BYTES) return null
    await writeFile(dest, buffer)
    return { path: dest, bytes: buffer.length }
  } catch {
    return null
  }
}

/** ENG-569 — a reviewer's uploaded clip (`agent-chat-video/<workspace>/<file>`), read to disk, bounded. */
async function readUploadedSource(service: SupabaseClient, storagePath: string, workspaceId: string, dest: string): Promise<{ path: string; bytes: number } | null> {
  const prefix = `${TRANSIENT_VIDEO_BUCKET}/`
  // The same check the route made: only this workspace's own upload, in the exact minted shape.
  const objectPath = storagePath.startsWith(prefix) ? parseUploadObjectPath(storagePath.slice(prefix.length), workspaceId) : null
  if (!objectPath) return null
  try {
    const { data, error } = await service.storage.from(TRANSIENT_VIDEO_BUCKET).download(objectPath)
    if (error || !data) return null
    const buffer = Buffer.from(await data.arrayBuffer())
    if (buffer.length === 0 || buffer.length > MAX_SOURCE_VIDEO_BYTES) return null
    await writeFile(dest, buffer)
    return { path: dest, bytes: buffer.length }
  } catch {
    return null
  }
}

/** What the card says when the clip could not be downloaded — the platform's reason, in plain words. */
export function downloadFailureSentence(code: string, reason: string): string {
  // ENG-1148 — our reader out of budget is not the post's fault, and the card must not say it is.
  if (isApifyQuotaError(reason)) {
    return 'The video could not be downloaded because our Instagram reader has used up its monthly budget. Nothing is wrong with this post; upload the video file instead, or try again once the budget is raised.'
  }
  if (/restricted|not available in your country|legal/i.test(reason)) {
    return 'Instagram would not let us download this post: it is restricted in some countries.'
  }
  if (code === 'unavailable') return 'The post could not be downloaded: it may be private, removed, or not a video.'
  if (code === 'too_large') return 'The video is too large to download.'
  if (code === 'unsupported_post') return 'This post is not a video we can use.'
  return 'The video could not be downloaded from the post.'
}

/** One download attempt's cost: its run when it started one, else UNKNOWN — never zero. */
export function apifyRef(acquired: object): ReelCostRef {
  const run = acquired as { runId?: string; costUsd?: number | null }
  return { provider: 'apify', externalId: run.runId ?? null, costUsd: run.costUsd ?? null, recorded: Boolean(run.runId) }
}

/** A stored video nothing will point at is deleted; a delete that fails is reported with its paths. */
async function removeStored(service: SupabaseClient, reelId: string, stored: StoredReel): Promise<void> {
  const removed = await deleteStoredReel(service, stored)
  if (removed.ok) return
  await reportOpsAlert(service, {
    kind: 'reel_storage_orphan',
    dedupeKey: reelId,
    message: 'A morning video failed after it was stored, and its files could not be deleted.',
    context: { reelId, paths: removed.paths, reason: removed.reason },
  })
}

function headlineNote(leftOut: 'no_clear_spot' | 'no_room' | 'too_long' | 'own_words'): string {
  if (leftOut === 'own_words') return 'No headline: the video shows its own words where this style puts it. A shorter headline may fit beside them.'
  if (leftOut === 'no_clear_spot') return 'No headline: faces or the video\'s own text fill every spot it could go.'
  if (leftOut === 'too_long') return 'No headline: it was too long to fit without cutting it.'
  return 'No headline: there was no room for it.'
}

export async function recordComposeCost(
  service: SupabaseClient,
  row: { workspaceId: string; ownerUserId: string; externalId: string; seconds: number; planItemId: string | null; runId?: string | null; taskId?: string | null; operation?: string },
): Promise<ReelCostRef> {
  const costUsd = Number((row.seconds * COMPOSE_USD_PER_SECOND).toFixed(6))
  const { error } = await service.from('workspace_cost_ledger').insert({
    client_workspace_id: row.workspaceId,
    actor_user_id: row.ownerUserId,
    provider: 'ffmpeg',
    operation: row.operation ?? 'reel_compose',
    cost_usd: costUsd,
    external_id: row.externalId,
    ...ledgerLinkColumns(row),
    basis: 'rate_table',
  })
  const recorded = !error || error.code === '23505'
  if (!recorded) console.warn('[prepare-reel] compose cost ledger write failed:', error?.message)
  return { provider: 'ffmpeg', externalId: row.externalId, costUsd, recorded }
}
