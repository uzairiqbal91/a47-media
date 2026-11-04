import type { SupabaseClient } from '@supabase/supabase-js'

import { resolvePublisherDisplayName } from '@/lib/clients/publisher-display-name'
import { listWorkspaceFeeds } from '@/lib/feed/workspace-feeds'
import { BUILT_IN_NAMES } from '@/lib/clip-reel/reel-style-store'
import { VIDEO_PRESET_NAMES, presetIdOf } from '@/lib/clip-reel/video-kit-presets'
import { signAiVideoUrls, signedOr } from '@/lib/storage/sign-ai-video-urls'
import { WATCHED_CLIP_STATUSES, clipPickProblem } from '@/lib/clip-reel/candidate-store'
import { VIDEO_CAROUSEL_MAX_SLIDES } from '@/lib/clip-reel/video-carousel-source'
import { reelEditParts, type ReelEdit } from '@/lib/clip-reel/reel-store'
import { storedLayoutParts, type ReelLayoutPart } from '@/lib/clip-reel/reel-layout-parts'
import type {
  DailyPlanEventRow,
  DailyPlanItemRow,
  DailyPlanRow,
  EditorialRoutineRow,
} from '@/types/database'

import {
  decideConfirmation,
  getPlanWithItems,
  getTodayPlanForWorkspace,
  listPlansForRoutine,
  rejectedPieceIds,
  type PlanWithItems,
} from './plan-store'
import { readThinReason } from './morning-pack'
import { piecesOutOnInstagram } from './scheduled-slot'
import { getRoutineForWorkspace } from './routine-store'
import { resolveDeadlineSilenceAction, type DeadlineSilenceAction } from './types'
import { isDismissedNow, listStoryDismissals, type StoryDismissal } from './watched-story-dismissals'

/**
 * ENG-533 (ENG-529 U3) — everything the Today page shows, assembled once on the server.
 *
 * ─── Why the card does not assemble this itself ───
 *
 * The page needs eight things that have to agree with each other: the routine, the day's plan, its
 * items, its audit trail, what silence at the deadline would do, whether Instagram is connected,
 * whether the feeds could be read at all, and the last seven days. A browser making eight calls
 * gets eight snapshots, and the one that matters — "3 go out, 1 is held" beside a Confirm button —
 * would be computed by different code from the code that will later do it.
 *
 * So {@link decideConfirmation} is CALLED here, the pure function the 11:00 sweep will run. D5 —
 * silence confirms — is only defensible if the client can see in advance exactly what silence will
 * do, and a preview computed by a second implementation is a promise nothing keeps.
 *
 * ─── Three empties, never one ───
 *
 * "Nothing worth posting today", "your feeds could not be read" and "you have no routine yet" are
 * three different facts about the world and the card renders three different screens for them. This
 * is `ScanTrendingResult`'s lesson applied to a whole page: collapsing a read failure into "nothing
 * found" asserts something about the world that nobody established. {@link TodayView.feedHealth}
 * exists so the card can tell the second from the first, and a `null` routine is the third.
 *
 * ─── Reads only ───
 *
 * Nothing in this file writes. The routine's own tables are `REVOKE ALL … FROM authenticated`, so
 * every read here is on the SERVICE client and the caller has already authorised the human through
 * `resolveWorkspaceActor`.
 */

/** One passed-over, backup or parked line, and the picks — the card renders each list differently. */
export interface TodayViewPlan {
  plan: DailyPlanRow
  items: DailyPlanItemRow[]
  events: DailyPlanEventRow[]
  /** ENG-1039 — each video item's finished reel, by item id. Absent on a day with no videos. */
  reels?: Record<string, TodayReel>
  /** ENG-1171 — the morning's video search: still watching, or what was chosen and passed over. */
  videoHunt?: TodayVideoHunt
  /** ENG-1356 — items still on the schedule whose piece a person rejected: their slot drops them. */
  rejectedItemIds?: string[]
  /** ENG-1862 — who took a story's approval back, by user id, for "Approval taken back by …". */
  takenBackByNames?: Record<string, string>
}

/** ENG-1171 — the card's line about the morning's videos while, and after, they are watched. */
export interface TodayVideoHunt {
  done: boolean
  /** Videos still being watched against the brand. */
  watching: number
  chosen: number
  /** "No video fit the brand today…" when none was chosen. */
  note: string | null
  passed: Array<{ account: string; postUrl: string; reason: string }>
  /** ENG-1197 — the carousel stories offered a photo slideshow (plan item ids). */
  slideshowOffers?: string[]
  /** ENG-1198 — the carousel stories offered a video carousel, with whose clip. ENG-1373 — and the reels offered one of their own clip (`slides` set). */
  videoCarouselOffers?: Array<{ itemId: string; account: string; postUrl: string; slides?: number; candidateId?: string }>
  /**
   * ENG-1503 — every Instagram and TikTok clip this day's hunt watched, for "use a different video":
   * the ones that fit the brand first (best first), then the ones that did not, each with its reason.
   */
  clips?: TodayClip[]
}

/** ENG-1503 — one watched clip of the day, as the card's picker shows it. */
export interface TodayClip {
  candidateId: string
  account: string
  platform: 'instagram' | 'tiktok'
  postUrl: string
  seconds: number | null
  /** A still from the clip, signed for an hour; null when none was made. */
  thumbnailUrl: string | null
  fits: boolean
  /** Why it fit or did not, in the hunt's words. */
  reason: string | null
}

/** ENG-1503 — the day's watched clips, fitting ones first. A failed read shows none. */
export async function loadTodayClips(client: SupabaseClient, planId: string): Promise<TodayClip[]> {
  const { data, error } = await client
    .from('editorial_video_candidates')
    .select('id, status, platform, post_url, account, duration_seconds, source_seconds, thumbnail_url, fit, reason, source_storage_path, clean_plan_kind:analysis->clean_plan->>kind')
    .eq('plan_id', planId)
    .in('status', [...WATCHED_CLIP_STATUSES])
    .in('platform', ['instagram', 'tiktok'])
  if (error) {
    console.error('[today-view] editorial_video_candidates read failed', { error: error.message })
    return []
  }
  // Only clips that can be made into the video as the hunt planned them (`clipPickProblem`).
  const rows = ((data ?? []) as Array<{ id: string; status: string; platform: 'instagram' | 'tiktok'; post_url: string; account: string; duration_seconds: number | null; source_seconds: number | null; thumbnail_url: string | null; fit: { fits?: boolean; score?: number; reason?: string } | null; reason: string | null; source_storage_path: string | null; clean_plan_kind: string | null }>)
    .filter((row) => clipPickProblem(row) === null)
  const signed = await signAiVideoUrls(client, rows.map((row) => row.thumbnail_url))
  return rows
    .map((row) => ({
      candidateId: row.id,
      account: row.account,
      platform: row.platform,
      postUrl: row.post_url,
      seconds: row.source_seconds ?? row.duration_seconds,
      thumbnailUrl: row.thumbnail_url ? signedOr(signed, row.thumbnail_url) : null,
      fits: row.status !== 'unfit' && row.fit?.fits !== false,
      reason: row.fit?.reason ?? row.reason,
      score: row.fit?.score ?? 0,
    }))
    .sort((a, b) => Number(b.fits) - Number(a.fits) || b.score - a.score)
    .map(({ score: _score, ...clip }) => clip)
}

async function loadTodayVideoHunt(client: SupabaseClient, planId: string, items: ReadonlyArray<{ id: string; content_output_id: string | null }> = []): Promise<TodayVideoHunt | undefined> {
  const { data: hunt, error } = await client
    .from('editorial_video_hunts')
    .select('stage, outcome')
    .eq('plan_id', planId)
    .maybeSingle()
  if (error) {
    console.error('[today-view] editorial_video_hunts read failed', { error: error.message })
    return undefined
  }
  if (!hunt) return undefined
  const row = hunt as { stage: string; outcome: { chosen?: number; note?: string | null; passed?: Array<{ account: string; post_url: string; reason: string }>; slideshow_offers?: Array<{ item_id: string }>; video_carousel_offers?: Array<{ item_id: string; account: string; post_url: string; slides?: number; candidate_id?: string; credit_account?: string; credit_url?: string }> } | null }
  let watching = 0
  if (row.stage !== 'done') {
    const { count } = await client
      .from('editorial_video_candidates')
      .select('id', { count: 'exact', head: true })
      .eq('plan_id', planId)
      .in('status', ['queued', 'watching'])
    watching = count ?? 0
  }
  return {
    done: row.stage === 'done',
    watching,
    chosen: row.outcome?.chosen ?? 0,
    note: row.outcome?.note ?? null,
    passed: (row.outcome?.passed ?? []).map((p) => ({ account: p.account, postUrl: p.post_url, reason: p.reason })),
    slideshowOffers: (row.outcome?.slideshow_offers ?? []).map((offer) => offer.item_id),
    videoCarouselOffers: (await offersStillOpen(client, row.outcome?.video_carousel_offers ?? [], items)).map(todayVideoCarouselOffer),
    ...(row.stage === 'done' ? { clips: await loadTodayClips(client, planId) } : {}),
  }
}

/**
 * ENG-1666 — a reel story's video carousel offer is left off once the story's own reel is out (or
 * going out) on Instagram: it could never take the slot. A failed read leaves those offers off too.
 * ENG-1699 — a carousel story's offer (no `slides`) is left off once its carousel was made with more
 * slides than a video carousel can hold: it could never be taken. A failed read keeps it (accepting
 * checks again).
 */
/**
 * A stored video carousel offer as the Today card shows it. ENG-1726 — named for the creator the
 * carousel credits (a clean copy's original one) when the hunt recorded one, not the repost. PURE.
 */
export function todayVideoCarouselOffer(offer: { item_id: string; account: string; post_url: string; slides?: number; candidate_id?: string; credit_account?: string; credit_url?: string }): NonNullable<TodayVideoHunt['videoCarouselOffers']>[number] {
  return {
    itemId: offer.item_id,
    account: offer.credit_account || offer.account,
    postUrl: offer.credit_url || offer.post_url,
    ...(typeof offer.slides === 'number' ? { slides: offer.slides } : {}),
    ...(offer.candidate_id ? { candidateId: offer.candidate_id } : {}),
  }
}

export async function offersStillOpen<T extends { item_id: string; slides?: number }>(client: SupabaseClient, offers: T[], items: ReadonlyArray<{ id: string; content_output_id: string | null }>): Promise<T[]> {
  const pieceOf = new Map(items.map((item) => [item.id, item.content_output_id]))
  const piecesOf = (reel: boolean) => offers
    .flatMap((offer) => ((typeof offer.slides === 'number') === reel ? [pieceOf.get(offer.item_id)] : []))
    .filter((id): id is string => typeof id === 'string')
  const reelPieces = piecesOf(true)
  const carouselPieces = piecesOf(false)
  if (reelPieces.length === 0 && carouselPieces.length === 0) return offers
  const [out, full] = await Promise.all([
    reelPieces.length > 0 ? piecesOutOnInstagram(client, reelPieces) : Promise.resolve(new Set<string>()),
    carouselPieces.length > 0 ? carouselsTooFullForVideo(client, carouselPieces) : Promise.resolve(new Set<string>()),
  ])
  return offers.filter((offer) => {
    const piece = pieceOf.get(offer.item_id)
    if (typeof offer.slides !== 'number') return !piece || !full.has(piece)
    return !piece || (out !== null && !out.has(piece))
  })
}

/** ENG-1699 — the made carousels with more slides than a video carousel can hold. A failed read: none. */
async function carouselsTooFullForVideo(client: SupabaseClient, pieceIds: string[]): Promise<Set<string>> {
  const { data, error } = await client.from('content_outputs').select('id, generated_image_urls').in('id', pieceIds)
  if (error || !Array.isArray(data)) return new Set()
  return new Set((data as Array<{ id: string; generated_image_urls: unknown }>)
    .filter((row) => Array.isArray(row.generated_image_urls) && row.generated_image_urls.length > VIDEO_CAROUSEL_MAX_SLIDES)
    .map((row) => row.id))
}

/** ENG-1039 — what the card shows and lets a person do with one morning video. */
export interface TodayReel {
  id: string
  status: 'queued' | 'making' | 'ready' | 'failed' | 'skipped'
  error: string | null
  videoUrl: string | null
  coverUrl: string | null
  headline: string | null
  caption: string | null
  headlineNote: string | null
  /** True when the headline is burned into the video; false when it was left off (the note says why). */
  headlineOnVideo: boolean
  /** ENG-1625 — the line of context under the headline (null = none), and whether it went on the video. */
  contextLine?: string | null
  contextOnVideo?: boolean
  account: string
  platform: 'instagram' | 'tiktok' | 'x' | 'youtube'
  sourcePostUrl: string
  sourceSeconds: number | null
  windowStart: number | null
  windowEnd: number | null
  /** A change is waiting or being made; the video shown is the previous one. */
  changing: 'headline' | 'context' | 'trim' | 'swap' | 'style' | 'changes' | 'layout' | null
  /** ENG-1846 — with `changing: 'changes'`, which parts are being made together. */
  changingParts?: Array<'headline' | 'context' | 'trim' | 'style' | 'layout'>
  /** ENG-1858 — parts of the video drawn in another of its template's layouts (seconds of the video). */
  layoutParts?: ReelLayoutPart[]
  changeError: string | null
  version: number
  /** ENG-1175 — the style it was made in (`builtin:<template>` or a learned style's id) and its name. */
  /** `kit` = a video style (ENG-1288): its "Change style" lists the brand's video styles. */
  style: { ref: string; name: string; kit?: boolean; /** ENG-1858 — a reel template: its layout can change part way. */ template?: boolean } | null
  /** ENG-1176 — a montage's OTHER clips (the lead is `account`), each credited in the caption. Empty for one clip. */
  alsoFrom?: Array<{ account: string; platform: 'instagram' | 'tiktok' | 'x' | 'youtube'; postUrl: string }>
  /** ENG-1177 — about the cover: cleaned of text and logos, or why the plain frame was kept. */
  coverNote?: string | null
  /** ENG-1617 — where the clip came from when a clean copy replaced a cluttered one. */
  sourceNote?: string | null
  /** ENG-1373 — the video carousel of this reel's clip a person chose instead: where it is, and its piece once planned. */
  videoCarousel?: TodayReelCarousel
  /** ENG-1503 — the day's watched clip the video is made from; null for a pasted or uploaded one. */
  candidateId?: string | null
}

/** ENG-1373 — how far the chosen video carousel has got. */
export interface TodayReelCarousel {
  stage: 'planning' | 'plan_ready' | 'making' | 'made' | 'failed'
  /** The piece in the library its plan (then the finished video) is checked and approved on. */
  pieceId: string | null
  error: string | null
}

/** ENG-1373 — the stage of a chosen video carousel, from its request row. PURE. */
export function reelCarouselStage(row: { status: string; chat_stage: string | null; error: string | null; styled: unknown }): TodayReelCarousel {
  const pieceId = (row.styled as { draftPieceId?: unknown } | null)?.draftPieceId
  const stage: TodayReelCarousel['stage'] = row.status === 'failed' ? 'failed'
    : row.status === 'ready' ? 'made'
    : row.chat_stage === 'plan_ready' ? 'plan_ready'
    : row.chat_stage === 'making' ? 'making'
    : 'planning'
  return { stage, pieceId: typeof pieceId === 'string' ? pieceId : null, error: stage === 'failed' ? row.error ?? null : null }
}

/** ENG-1373 — the chosen video carousels of these reel stories, by item id. A failed read shows none. */
async function loadReelCarousels(client: SupabaseClient, items: readonly DailyPlanItemRow[]): Promise<Map<string, TodayReelCarousel>> {
  const byRequest = new Map<string, string>()
  for (const item of items) {
    const requestId = (item.material as { video_carousel?: { styled_reel_id?: unknown } } | null)?.video_carousel?.styled_reel_id
    if (item.format === 'clip_reel' && typeof requestId === 'string') byRequest.set(requestId, item.id)
  }
  const out = new Map<string, TodayReelCarousel>()
  if (byRequest.size === 0) return out
  const { data, error } = await client.from('editorial_reels').select('id, status, chat_stage, error, styled').in('id', [...byRequest.keys()])
  if (error) return out
  for (const row of (data ?? []) as Array<{ id: string; status: string; chat_stage: string | null; error: string | null; styled: unknown }>) {
    const itemId = byRequest.get(row.id)
    if (itemId) out.set(itemId, reelCarouselStage(row))
  }
  return out
}

/**
 * ENG-1356 — the items whose piece was rejected but whose slot has not dropped them yet. Without
 * this the card said "Made — going out at 17:00" for a piece the client had just said no to. A
 * failed read shows the ordinary sentence: the slot still drops the piece.
 */
async function loadRejectedItemIds(client: SupabaseClient, items: readonly DailyPlanItemRow[]): Promise<string[] | undefined> {
  // Only `made` is dropped at the slot, so only `made` is said to be.
  const scheduled = items.filter((item) => item.content_output_id && item.execution_status === 'made')
  if (scheduled.length === 0) return undefined
  let rejected: Set<string>
  try {
    rejected = await rejectedPieceIds(client, scheduled.map((item) => item.content_output_id as string))
  } catch (error) {
    console.error('[today-view] rejected pieces read failed', { error: error instanceof Error ? error.message : 'unknown error' })
    return undefined
  }
  const ids = scheduled.filter((item) => rejected.has(item.content_output_id as string)).map((item) => item.id)
  return ids.length > 0 ? ids : undefined
}

async function loadTodayReels(client: SupabaseClient, items: readonly DailyPlanItemRow[]): Promise<Record<string, TodayReel> | undefined> {
  const ids = items.filter((item) => item.format === 'clip_reel').map((item) => item.id)
  if (ids.length === 0) return undefined
  const { data, error } = await client
    .from('editorial_reels')
    .select('id, plan_item_id, client_workspace_id, status, error, video_url, cover_url, headline, context_line, layout, caption, headline_note, account, platform, source_post_url, source_seconds, window_start, window_end, edit, edit_error, version, template, style_id, kit_ref, layout_parts, montage_clips, cover_note, candidate_id, source_note:analysis->clean_copy->>note, repost_note:analysis->repost->>note')
    .in('plan_item_id', ids)
  if (error) {
    console.error('[today-view] editorial_reels read failed', { error: error.message })
    return undefined
  }
  // ENG-1175 — the learned styles' names (a built-in is named from code).
  const rows = (data ?? []) as Array<Record<string, unknown>>
  const styleIds = [...new Set(rows.flatMap((row) => [row.style_id, row.kit_ref]).filter((id): id is string => typeof id === 'string' && !id.startsWith('preset:')))]
  const styleNames = new Map<string, string>()
  const templateIds = new Set<string>()
  if (styleIds.length > 0) {
    const { data: styles } = await client.from('brand_reel_styles').select('id, name, sequence:kit->sequence, wide_fit:kit->>wideFit').in('id', styleIds)
    for (const style of (styles ?? []) as Array<{ id: string; name: string; sequence?: unknown; wide_fit?: unknown }>) {
      styleNames.set(style.id, style.name)
      // ENG-1858 — as `isTemplateKit`: a reel style with a sequence or a landscape fit.
      if (style.sequence != null || style.wide_fit != null) templateIds.add(style.id)
    }
  }
  const carousels = await loadReelCarousels(client, items)
  const reels: Record<string, TodayReel> = {}
  for (const row of rows) {
    const edit = row.edit as { kind?: TodayReel['changing'] } | null
    const changingParts = edit?.kind === 'changes' ? (Object.keys(reelEditParts(row.edit as ReelEdit)) as NonNullable<TodayReel['changingParts']>) : undefined
    reels[row.plan_item_id as string] = {
      id: row.id as string,
      status: row.status as TodayReel['status'],
      error: (row.error as string | null) ?? null,
      videoUrl: (row.video_url as string | null) ?? null,
      coverUrl: (row.cover_url as string | null) ?? null,
      headline: (row.headline as string | null) ?? null,
      caption: (row.caption as string | null) ?? null,
      headlineNote: (row.headline_note as string | null) ?? null,
      // `prepareReel` writes a note exactly when the headline did not go on the video.
      headlineOnVideo: Boolean(row.headline) && !row.headline_note,
      contextLine: (row.context_line as string | null) ?? null,
      contextOnVideo: (row.layout as { contextShown?: unknown } | null)?.contextShown === true,
      account: row.account as string,
      platform: row.platform as TodayReel['platform'],
      sourcePostUrl: row.source_post_url as string,
      sourceSeconds: (row.source_seconds as number | null) ?? null,
      windowStart: (row.window_start as number | null) ?? null,
      windowEnd: (row.window_end as number | null) ?? null,
      changing: edit?.kind ?? null,
      ...(changingParts ? { changingParts } : {}),
      layoutParts: storedLayoutParts(row.layout_parts),
      changeError: (row.edit_error as string | null) ?? null,
      version: (row.version as number | null) ?? 1,
      style: typeof row.kit_ref === 'string'
        ? { ref: row.kit_ref, name: kitName(row.kit_ref, styleNames), kit: true, ...(templateIds.has(row.kit_ref) ? { template: true } : {}) }
        : typeof row.style_id === 'string'
        ? { ref: row.style_id, name: styleNames.get(row.style_id) ?? 'A learned style' }
        : typeof row.template === 'string' && row.template in BUILT_IN_NAMES
          ? { ref: `builtin:${row.template}`, name: BUILT_IN_NAMES[row.template as keyof typeof BUILT_IN_NAMES] }
          : null,
      coverNote: (row.cover_note as string | null) ?? null,
      // ENG-1794 — or why a repost was used (nothing else fit that morning).
      sourceNote: (row.source_note as string | null) ?? (row.repost_note as string | null) ?? null,
      candidateId: (row.candidate_id as string | null) ?? null,
      alsoFrom: Array.isArray(row.montage_clips)
        ? (row.montage_clips as Array<{ account: string; platform: 'instagram' | 'tiktok' | 'x' | 'youtube'; post_url: string }>).slice(1).map((c) => ({ account: c.account, platform: c.platform, postUrl: c.post_url }))
        : [],
      ...(carousels.has(row.plan_item_id as string) ? { videoCarousel: carousels.get(row.plan_item_id as string) } : {}),
    }
  }
  await signReelMedia(client, reels)
  return reels
}

/**
 * ENG-1149 — the card's video and cover are signed for an hour here, after the workspace check
 * (the stored public link opened as a black box once ENG-691 made `ai_videos` private, 8 Oct).
 */
export async function signReelMedia(client: SupabaseClient, reels: Record<string, TodayReel>): Promise<void> {
  const all = Object.values(reels)
  const signed = await signAiVideoUrls(client, all.flatMap((reel) => [reel.videoUrl, reel.coverUrl]))
  for (const reel of all) {
    reel.videoUrl = signedOr(signed, reel.videoUrl)
    reel.coverUrl = signedOr(signed, reel.coverUrl)
  }
}

/** What silence at the deadline would do, from `decideConfirmation` and nowhere else. */
export interface SilencePreview {
  willPublish: number
  willHold: number
  /** The ids that would be held, so the card can mark those cards rather than only counting them. */
  heldItemIds: string[]
}

/** One row of the seven-day strip. */
export interface TodayHistoryEntry {
  planDate: string
  status: DailyPlanRow['status']
  confirmationKind: DailyPlanRow['confirmation_kind']
  /** The display name of whoever confirmed it, or null for silence and for an unconfirmed day. */
  confirmedByName: string | null
  pieces: number
  thinDay: boolean
  /** ENG-611 — `context.thin_reason`, so the strip can tell a wait from a verdict. Null when unrecorded. */
  thinReason: ReturnType<typeof readThinReason>
}

/**
 * Whether the workspace's own feeds are readable.
 *
 * `unreadable` means EVERY enabled feed's last fetch failed — not "one of them did". A client with
 * five feeds and one dead one has a working newsroom, and telling them otherwise would send them to
 * fix something that is not broken.
 */
export interface FeedHealth {
  enabled: number
  failing: number
  unreadable: boolean
  /** The first failure's own message, so the screen can say what went wrong rather than that it did. */
  firstError: string | null
}

export interface TodayView {
  /** `null` is the "set up my newsroom" state, and ONLY that state. */
  routine: EditorialRoutineRow | null
  /** The date being shown — the routine's local today, or the `?date=` the caller asked for. */
  planDate: string | null
  /** True when the caller asked for a past date rather than the live card. */
  historical: boolean
  /** True when the live lookup missed and `getTodayPlanForWorkspace` fell back to the live plan. */
  fromFallback: boolean
  today: TodayViewPlan | null
  preview: SilencePreview | null
  confirmedByName: string | null
  instagramConnected: boolean
  feedHealth: FeedHealth | null
  history: TodayHistoryEntry[]
  /** ENG-1072 — the viewer is A47 staff, whose refreshes are not limited. Set by the route. */
  viewerIsStaff?: boolean
}

/** Days in the history strip. Seven is the brief's number and one screen's worth on a phone. */
export const TODAY_HISTORY_DAYS = 7

/** Audit rows carried to the card. Enough for one busy day; the store is the durable record. */
const MAX_EVENTS = 200

/**
 * ENG-606 (U10) — today's card minus the stories the client has already put aside.
 *
 * ⚠ A COPY. `daily_plans.context` is the record of what the morning saw, and a human decision made
 * at 09:40 is not part of what the run believed at 08:30. Nothing is written back; the row keeps
 * every story it recorded and only the view subtracts.
 *
 * ── Why the count is recomputed rather than left alone ──
 *
 * `unverified_social_count` is what the RUN found. Once one story is dismissed it is no longer what
 * the CLIENT is looking at, and a header reading 5 above a list of 4 is the shape of bug this
 * codebase keeps finding: the number you show must come from the thing that decides it. So the
 * count is rewritten alongside the array it counts, and both come from one filter.
 *
 * Matched on the exact permalink, not on the text: these are the very stories the plan recorded, so
 * the url the client dismissed IS the url here. `dismissedFilter`'s `sameStory` matching is for the
 * next morning, where the story returns under a different lead post.
 */
export function withoutDismissedStories(
  plan: PlanWithItems['plan'],
  dismissals: readonly StoryDismissal[],
): PlanWithItems['plan'] {
  if (dismissals.length === 0) return plan
  const context = plan.context
  if (!context || typeof context !== 'object' || Array.isArray(context)) return plan

  const stories = (context as Record<string, unknown>).unreported_social
  if (!Array.isArray(stories) || stories.length === 0) return plan

  const kept = stories.filter(
    (story) =>
      !(story && typeof story === 'object' && !Array.isArray(story))
      || !isDismissedNow({ postUrl: String((story as Record<string, unknown>).postUrl ?? '') }, dismissals),
  )
  if (kept.length === stories.length) return plan

  return {
    ...plan,
    context: {
      ...(context as Record<string, unknown>),
      unreported_social: kept,
      unverified_social_count: kept.length,
    } as PlanWithItems['plan']['context'],
  }
}

export async function loadTodayView(
  client: SupabaseClient,
  params: { workspaceId: string; date?: string | null; now?: Date },
): Promise<TodayView> {
  const { workspaceId } = params
  const requestedDate = params.date ?? null
  const now = params.now ?? new Date()

  const routine = await getRoutineForWorkspace(client, workspaceId)
  if (!routine) {
    // No routine is the ONE state that means "offer the setup interview". Everything below would
    // either throw without a routine id or answer a question nobody asked.
    return {
      routine: null,
      planDate: null,
      historical: false,
      fromFallback: false,
      today: null,
      preview: null,
      confirmedByName: null,
      instagramConnected: await isInstagramConnected(client, workspaceId),
      feedHealth: await readFeedHealth(client, workspaceId),
      history: [],
    }
  }

  let planWithItems: PlanWithItems | null
  let planDate: string
  let fromFallback = false

  if (requestedDate) {
    planWithItems = await getPlanWithItems(client, { routineId: routine.id, planDate: requestedDate })
    planDate = requestedDate
  } else {
    // `getTodayPlanForWorkspace` re-reads the routine, which is one extra query and worth it: it
    // owns the timezone fallback that keeps a live card visible when the zone moved across a date
    // boundary, and reimplementing that here is how the two disagree.
    const today = await getTodayPlanForWorkspace(client, workspaceId, now)
    planWithItems = today?.today ?? null
    planDate = today?.planDate ?? ''
    fromFallback = today?.fromFallback ?? false
  }

  const [events, instagramConnected, feedHealth, history, dismissals, reels, videoHunt, rejectedItemIds] = await Promise.all([
    planWithItems ? listPlanEvents(client, planWithItems.plan.id) : Promise.resolve([]),
    isInstagramConnected(client, workspaceId),
    readFeedHealth(client, workspaceId),
    loadHistory(client, routine.id),
    listStoryDismissals(client, workspaceId),
    planWithItems ? loadTodayReels(client, planWithItems.items) : Promise.resolve(undefined),
    planWithItems ? loadTodayVideoHunt(client, planWithItems.plan.id, planWithItems.items) : Promise.resolve(undefined),
    planWithItems ? loadRejectedItemIds(client, planWithItems.items) : Promise.resolve(undefined),
  ])

  const preview = planWithItems ? previewSilence(
        planWithItems,
        routine.silence_cap,
        resolveDeadlineSilenceAction(routine.deadline_silence_action),
      ) : null
  const confirmedByName = planWithItems?.plan.confirmed_by
    ? await resolvePublisherDisplayName(client, planWithItems.plan.confirmed_by)
    : null
  const takenBackByNames = planWithItems ? await loadTakenBackByNames(client, planWithItems.items) : undefined

  return {
    routine,
    planDate: planDate || null,
    historical: Boolean(requestedDate),
    fromFallback,
    today: planWithItems
      ? { ...planWithItems, plan: withoutDismissedStories(planWithItems.plan, dismissals), events, ...(reels ? { reels } : {}), ...(videoHunt ? { videoHunt } : {}), ...(rejectedItemIds ? { rejectedItemIds } : {}), ...(takenBackByNames ? { takenBackByNames } : {}) }
      : null,
    preview,
    confirmedByName,
    instagramConnected,
    feedHealth,
    history,
  }
}

/**
 * What the 11:00 sweep would do to this plan, right now.
 *
 * Calls `decideConfirmation` — the function the sweep itself calls — rather than counting the
 * items a second way. A plan that is no longer `proposed` returns null: the preview is a promise
 * about the future, and there is no future left to promise about once the decisions are locked.
 */
export function previewSilence(
  planWithItems: PlanWithItems,
  silenceCap: number,
  silenceAction: DeadlineSilenceAction,
): SilencePreview | null {
  if (planWithItems.plan.status !== 'proposed') return null
  const decisions = decideConfirmation(planWithItems.items, 'silence', silenceCap, silenceAction)
  const held = decisions.filter((decision) => decision.target === 'held')
  return {
    willPublish: decisions.filter((decision) => decision.target === 'queued').length,
    willHold: held.length,
    heldItemIds: held.map((decision) => decision.itemId),
  }
}

async function listPlanEvents(client: SupabaseClient, planId: string): Promise<DailyPlanEventRow[]> {
  const { data, error } = await client
    .from('daily_plan_events')
    .select('id, plan_id, item_id, client_workspace_id, event_type, actor_kind, actor_user_id, payload, created_at')
    .eq('plan_id', planId)
    .order('created_at', { ascending: true })
    .limit(MAX_EVENTS)

  if (error) {
    // The audit trail is context, never the state: the card's own statuses come from the rows. A
    // failed read here must not take the card down with it.
    console.error('[today-view] daily_plan_events read failed', { planId, error: error.message })
    return []
  }
  return (data ?? []) as unknown as DailyPlanEventRow[]
}

/**
 * Is this workspace's Instagram connected?
 *
 * `.maybeSingle()` is deliberately NOT used. Duplicate connection rows exist in this table's
 * history and `maybeSingle` raises PGRST116 on two rows — which would turn "connected twice" into
 * a 500 on a page whose whole job is to tell a client where their day stands. A list with a limit
 * answers the only question being asked.
 */
async function isInstagramConnected(client: SupabaseClient, workspaceId: string): Promise<boolean> {
  const { data, error } = await client
    .from('social_connections')
    .select('id')
    .eq('client_workspace_id', workspaceId)
    .eq('platform', 'instagram')
    .eq('connected', true)
    .limit(1)

  if (error) {
    console.error('[today-view] social_connections read failed', { workspaceId, error: error.message })
    // NOT `false`. A failed read is not a disconnected account, and a banner saying "connect
    // Instagram" to a client who already has would send them to disconnect and reconnect a working
    // integration. Absence of evidence is treated as connected so the card stays quiet.
    return true
  }
  return (data ?? []).length > 0
}

/**
 * Could the client's own feeds be read?
 *
 * `unreadable` requires EVERY enabled feed to have failed its last fetch. A workspace with no feeds
 * at all is NOT unreadable — it has nothing to read, which is the setup interview's problem and not
 * an error to alarm anyone with.
 */
async function readFeedHealth(client: SupabaseClient, workspaceId: string): Promise<FeedHealth | null> {
  try {
    const feeds = await listWorkspaceFeeds(client, workspaceId)
    const enabled = feeds.filter((feed) => feed.enabled)
    const failing = enabled.filter((feed) => feed.last_fetch_status === 'failed')
    return {
      enabled: enabled.length,
      failing: failing.length,
      unreadable: enabled.length > 0 && failing.length === enabled.length,
      firstError: failing[0]?.last_fetch_error ?? null,
    }
  } catch (err) {
    console.error('[today-view] feed health read failed', { workspaceId, err })
    return null
  }
}

async function loadHistory(client: SupabaseClient, routineId: string): Promise<TodayHistoryEntry[]> {
  const plans = await listPlansForRoutine(client, routineId, { limit: TODAY_HISTORY_DAYS })
  if (plans.length === 0) return []

  const counts = await countPiecesByPlan(client, plans.map((plan) => plan.id))
  const names = await resolveConfirmers(client, plans)

  return plans.map((plan) => ({
    planDate: plan.plan_date,
    status: plan.status,
    confirmationKind: plan.confirmation_kind,
    confirmedByName: plan.confirmed_by ? names.get(plan.confirmed_by) ?? null : null,
    pieces: counts.get(plan.id) ?? 0,
    thinDay: plan.thin_day,
    thinReason: readThinReason(plan.context),
  }))
}

/**
 * How many PICKS each of these plans carried.
 *
 * One query for all seven days, not one per day: the strip is rendered on a phone on a client's
 * mobile connection, and seven round trips to draw seven date chips is the kind of thing that makes
 * a page feel broken. Backups and rejections are excluded — the number under a date means "pieces
 * we were going to make", which is what a client remembers a day by.
 */
async function countPiecesByPlan(
  client: SupabaseClient,
  planIds: string[],
): Promise<Map<string, number>> {
  const counts = new Map<string, number>()
  if (planIds.length === 0) return counts

  const { data, error } = await client
    .from('daily_plan_items')
    .select('plan_id')
    .in('plan_id', planIds)
    .eq('kind', 'pick')

  if (error) {
    console.error('[today-view] history piece count failed', { error: error.message })
    return counts
  }
  for (const row of (data ?? []) as { plan_id: string }[]) {
    counts.set(row.plan_id, (counts.get(row.plan_id) ?? 0) + 1)
  }
  return counts
}

/** The display names behind the history strip's `confirmed_by` ids, deduplicated. */
async function resolveConfirmers(
  client: SupabaseClient,
  plans: DailyPlanRow[],
): Promise<Map<string, string>> {
  const ids = [...new Set(plans.map((plan) => plan.confirmed_by).filter((id): id is string => Boolean(id)))]
  const names = new Map<string, string>()
  if (ids.length === 0) return names

  const { data, error } = await client
    .from('publishers')
    .select('id, name, display_name')
    .in('id', ids)

  if (error) {
    console.error('[today-view] confirmer name read failed', { error: error.message })
    return names
  }
  for (const row of (data ?? []) as { id: string; name: string | null; display_name: string | null }[]) {
    const name = row.display_name || row.name
    if (name) names.set(row.id, name)
  }
  return names
}

/** ENG-1288 — a video style's name: a ready-made look's from code, the brand's own from its row. */
function kitName(ref: string, names: ReadonlyMap<string, string>): string {
  const preset = presetIdOf(ref)
  return preset ? VIDEO_PRESET_NAMES[preset] : names.get(ref) ?? 'A video style'
}

/** ENG-1862 — the names behind "Approval taken back by …". Usually none, at most a handful. */
async function loadTakenBackByNames(
  client: SupabaseClient,
  items: readonly Pick<DailyPlanItemRow, 'approval_taken_back_by'>[],
): Promise<Record<string, string> | undefined> {
  const ids = [...new Set(items.map((item) => item.approval_taken_back_by).filter((id): id is string => Boolean(id)))]
  if (ids.length === 0) return undefined
  const names: Record<string, string> = {}
  await Promise.all(ids.map(async (id) => {
    const name = await resolvePublisherDisplayName(client, id).catch(() => null)
    if (name) names[id] = name
  }))
  return names
}
