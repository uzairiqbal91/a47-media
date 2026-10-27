/**
 * ENG-1373 — the morning offers a video carousel for the clip it CHOSE for a reel.
 *
 * Production never offered a morning video carousel: the only route (a clip of the exact same story
 * as a carousel pick, ENG-1198) never fired. Andre, 18 Oct: when the hunt chooses a clip for a reel,
 * the card also offers "Make it a video carousel": 6–8 different moments of that same clip, made by
 * the one-video carousel maker (ENG-1297), at 55¢ per video page. The person chooses reel or video
 * carousel; nothing is made until they accept.
 *
 *  accept  — the hold is taken through the maker's own charge (`chargeAgentTool`, deduped on the
 *            request id, which is derived from the plan item: one request and one charge per story,
 *            ever). Its plan, a rejection, an expiry or a failure settle or refund it exactly as a
 *            chat request's (`settleChatReelCharge` / `refundChatReel`). The plan is checked and
 *            approved on its piece in the library; the finished video is approved there too.
 *  release — a PERSON approving the finished video carousel is the approval of the video that posts
 *            in this reel's slot: the item is stamped (`video_approved_at/by`) and released like an
 *            approved reel (`approveFinishedVideo`). The slot then posts the video carousel INSTEAD
 *            of the reel (`reelCarouselAtSlot`), never both.
 *
 * Every link is a server-written record: the request id on `material.video_carousel`, the plan item
 * on the request's `chat_request.morningItemId`, the request on the piece's `content.styled_reel_id`.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

import { dedupeUuidFromIdempotencyKey } from '@/lib/agent/durable/canonical-effect-args'
import { styledVideoEnabled } from '@/lib/agent/styled-video-flag'
import { insertChatReel } from '@/lib/clip-reel/chat-reel-store'
import { dispatchStyledVideo } from '@/lib/clip-reel/reel-dispatch'
import { STYLED_MOMENT_SLIDES, heldVideoPages, type StyledRequest } from '@/lib/clip-reel/styled-request'
import { isStyledVideoContent } from '@/lib/content/agent-media-kinds'
import { classifyReelSourceUrl } from '@/lib/ingest/social-post-media'
import { isYouTubeShortUrl, youtubeVideoId } from '@/lib/ingest/youtube-clips'
import { reportOpsAlert } from '@/lib/ops/report-ops-alert'
import { styledVideoCents } from '@/lib/usage/prices'
import { chargeAgentTool, refundWorkspaceCharge } from '@/lib/usage/workspace-billing'

import { readAcceptedVideoCarousel, type AcceptedVideoCarousel } from './morning-slideshow-state'
import { ownPieceAlreadyOut } from './scheduled-slot'
import { REOPENABLE_TODAY, isAnswerable } from './outlet-trust'
import { recordEvent, transitionItemExecution } from './plan-store'
import { HELD_REASONS } from './types'
import { approvedReelCarouselFor, reelCarouselRequestOf } from './video-carousel-swap'

/** A clip shorter than this has too little in it for six different moments (cover 2 s, slides 3 s and up). */
export const REEL_CAROUSEL_MIN_SECONDS = 30
/** The platforms the one-video maker cuts slides from (a morning clip is always one of them). */
const REEL_CAROUSEL_PLATFORMS = new Set(['instagram', 'tiktok', 'x'])
const OPEN_ITEM_STATUSES = ['pending', 'queued', 'held']
/** A story already on its way out, or stopped, can no longer change what posts in its slot. */
const TOO_LATE_STATUSES = new Set(['publishing', 'published', 'failed', 'cancelled'])

export interface ReelCarouselOffer {
  item_id: string
  candidate_id: string
  account: string
  post_url: string
  /** ENG-1373 — present only on a reel's offer: how many slides (each a different moment) it would have. */
  slides: number
  /**
   * ENG-1726 — whom the carousel credits when it is not whoever posted `post_url`: a clean copy's
   * original creator (ENG-1665), so the offer names the account the slides will. `account` and
   * `post_url` stay the candidate's own: the accept falls back to them when no clean copy was found.
   */
  credit_account?: string
  credit_url?: string
}

/** How many slides a clip of this length is offered as (6–8), or null when it is too short. PURE. */
export function reelCarouselSlides(seconds: number | null | undefined): number | null {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds < REEL_CAROUSEL_MIN_SECONDS) return null
  return Math.min(STYLED_MOMENT_SLIDES.max, 6 + Math.floor((seconds - REEL_CAROUSEL_MIN_SECONDS) / 15))
}

/** The request id of a reel story's video carousel: one per plan item, so a retry or a second tab finds the same one. PURE. */
export function reelCarouselRequestId(itemId: string): string {
  return dedupeUuidFromIdempotencyKey(`morning-reel-carousel:${itemId}`)
}

/** Whom a reel carousel's slides credit, when it is not whoever posted the clip they are cut from. */
export interface ReelCarouselSource {
  url: string
  account: string
  credit: { postUrl: string; account: string; platform: string } | null
}

/**
 * ENG-1665 — the post a reel story's video carousel is cut from. The morning hunt may have found a
 * CLEAN copy of the chosen clip (ENG-1617: no other outlet's logo, memes or burned-in captions) and the
 * reel uses it, credited to the original creator (prod, 25 Oct: the reel used @eusimonahapciuc's clean
 * Instagram copy; the video carousel was cut from @lovindubai's repost). The carousel does the same.
 * A clean copy on YouTube is passed as its Short link, which the maker fetches whole (the downloader
 * reads only the video id); a clean copy the maker cannot cut from at all is null: the repost is
 * never used in its place, so no carousel is offered or made. PURE.
 */
export function reelCarouselSource(offer: { post_url: string; account?: string | null }, analysis: unknown): ReelCarouselSource | null {
  const a = (analysis && typeof analysis === 'object' ? analysis : {}) as { clean_copy?: unknown; credit?: unknown }
  const clean = (a.clean_copy && typeof a.clean_copy === 'object' ? a.clean_copy : {}) as { post_url?: unknown; account?: unknown }
  const credit = (a.credit && typeof a.credit === 'object' ? a.credit : {}) as { post_url?: unknown; account?: unknown; platform?: unknown }
  if (typeof clean.post_url !== 'string' || !clean.post_url) return { url: offer.post_url, account: offer.account ?? '', credit: null }
  const account = typeof clean.account === 'string' ? clean.account : ''
  // The platform the LINK names (a stored copy may carry none: prod candidate 17b1ef1b, 23 Oct).
  const target = classifyReelSourceUrl(clean.post_url)
  if (!target.ok) return null
  let url = target.url
  if (target.platform === 'youtube') {
    const id = youtubeVideoId(target.url)
    // The maker names a Short's channel itself only from its link; a rewritten one keeps the copy's account.
    if (!id || !account) return null
    url = isYouTubeShortUrl(target.url) ? target.url : `https://www.youtube.com/shorts/${id}`
  } else if (!REEL_CAROUSEL_PLATFORMS.has(target.platform)) {
    return null
  }
  const credited = typeof credit.post_url === 'string' && credit.post_url && typeof credit.account === 'string' && credit.account && typeof credit.platform === 'string'
    ? { postUrl: credit.post_url, account: credit.account, platform: credit.platform }
    : null
  return { url, account, credit: credited }
}

/** The offers for the hunt's chosen reels: one per reel whose clip is long enough, on a platform the maker cuts. PURE. */
export function reelCarouselOffers(
  chosen: ReadonlyArray<{ id: string; account: string; post_url: string; platform: string; source_seconds?: number | null; duration_seconds?: number | null; analysis?: unknown }>,
  itemByCandidate: ReadonlyMap<string, string>,
  enabled: boolean = styledVideoEnabled(),
): ReelCarouselOffer[] {
  if (!enabled) return []
  return chosen.flatMap((c) => {
    const itemId = itemByCandidate.get(c.id)
    const slides = reelCarouselSlides(c.source_seconds ?? c.duration_seconds)
    // ENG-1665 — a clean copy the maker cannot cut from: no offer (the repost is never used in its place).
    const source = itemId && slides && REEL_CAROUSEL_PLATFORMS.has(c.platform) ? reelCarouselSource(c, c.analysis) : null
    if (!itemId || !slides || !source) return []
    // ENG-1726 — the creator the slides credit: the original one, else the clean copy's poster.
    const credit = source.credit
      ? { account: source.credit.account, url: source.credit.postUrl }
      : source.url !== c.post_url && source.account ? { account: source.account, url: source.url } : null
    return [{
      item_id: itemId, candidate_id: c.id, account: c.account, post_url: c.post_url, slides,
      ...(credit ? { credit_account: credit.account, credit_url: credit.url } : {}),
    }]
  })
}

type AcceptOutcome = { ok: true; started: boolean; note: string } | { ok: false; status: number; error: string }

/**
 * Change only `material.video_carousel`, from what the row holds NOW (compare-and-swap on
 * `updated_at`, as the morning's other extras do): `next` returns the new value, or null to write
 * nothing. True when written.
 */
async function writeVideoCarousel(service: SupabaseClient, itemId: string, next: (current: AcceptedVideoCarousel | null) => AcceptedVideoCarousel | null): Promise<boolean> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const { data, error } = await service.from('daily_plan_items').select('material, updated_at').eq('id', itemId).maybeSingle()
    if (error || !data) return false
    const row = data as { material: Record<string, unknown> | null; updated_at: string }
    const value = next(readAcceptedVideoCarousel(row.material))
    if (!value) return false
    const { data: written, error: writeError } = await service
      .from('daily_plan_items')
      .update({ material: { ...(row.material ?? {}), video_carousel: value } })
      .eq('id', itemId)
      .eq('updated_at', row.updated_at)
      .select('id')
      .maybeSingle()
    if (writeError) return false
    if (written) return true
  }
  return false
}

/**
 * A person chose the video carousel for a reel story. The caller has checked the person (workspace
 * access, may generate), the item (this workspace, today's card) and that the hunt offered it. Safe
 * to repeat: the request id, the charge and the row are one per plan item.
 */
export async function startReelVideoCarousel(
  service: SupabaseClient,
  input: {
    workspaceId: string
    item: { id: string; headline?: string | null; execution_status?: string | null; material: unknown; content_output_id?: string | null }
    actorUserId: string
    offer: Pick<ReelCarouselOffer, 'candidate_id' | 'post_url' | 'account' | 'slides'>
  },
  deps: { dispatch?: typeof dispatchStyledVideo; charge?: typeof chargeAgentTool } = {},
): Promise<AcceptOutcome> {
  const { workspaceId, item, actorUserId, offer } = input
  if (!styledVideoEnabled()) return { ok: false, status: 409, error: 'Video carousels from one clip are not switched on for this newsroom.' }
  if (item.execution_status && TOO_LATE_STATUSES.has(item.execution_status)) {
    return { ok: false, status: 409, error: 'This video has already posted or stopped, so it can no longer become a video carousel.' }
  }
  const already = readAcceptedVideoCarousel(item.material)
  if (already?.started_at) return { ok: true, started: false, note: 'Already chosen. Its plan is in your library.' }

  // ENG-1666 — the story's own reel is already out (or going out) on Instagram, by hand or otherwise:
  // its video carousel could never take the slot, so it is refused before any claim or charge. A
  // read that fails refuses too.
  if (item.content_output_id) {
    const out = await ownPieceAlreadyOut(service, item.content_output_id)
    if (out === null) return { ok: false, status: 503, error: 'Could not check whether this reel has already posted. Try again.' }
    if (out) return { ok: false, status: 409, error: 'This reel has already posted on Instagram (or is posting now), so it can no longer become a video carousel.' }
  }

  // ENG-1665 — the clean copy the morning found, read from the candidate the hunt offered (this workspace's).
  const { data: candidateRow, error: candidateError } = await service
    .from('editorial_video_candidates')
    .select('analysis')
    .eq('id', offer.candidate_id)
    .eq('client_workspace_id', workspaceId)
    .maybeSingle()
  if (candidateError) return { ok: false, status: 503, error: 'The clip could not be read. Try again.' }
  const source = reelCarouselSource(offer, (candidateRow as { analysis?: unknown } | null)?.analysis)
  if (!source) return { ok: false, status: 409, error: 'The clean copy of this clip cannot be cut into a video carousel, so this story stays a reel.' }

  const reelId = reelCarouselRequestId(item.id)
  const slides = Math.max(STYLED_MOMENT_SLIDES.min, Math.min(STYLED_MOMENT_SLIDES.max, Math.floor(offer.slides)))
  const videoPages = heldVideoPages('carousel', 1, slides)
  const cents = styledVideoCents(videoPages)
  const acceptedAt = new Date().toISOString()

  // Claimed first, naming the request: the slot reads it, and a request is never made for a story
  // that does not point at it.
  const claimed = await writeVideoCarousel(service, item.id, (current) => {
    // Already claimed (a retry, a second tab): nothing to write; carried on below.
    if (current) return null
    return { accepted_by: actorUserId, accepted_at: acceptedAt, candidate_id: offer.candidate_id, started_at: null, styled_reel_id: reelId, slides }
  })
  if (!claimed) {
    const { data } = await service.from('daily_plan_items').select('material').eq('id', item.id).maybeSingle()
    const now = readAcceptedVideoCarousel((data as { material?: unknown } | null)?.material)
    if (now?.started_at) return { ok: true, started: false, note: 'Already chosen. Its plan is in your library.' }
    if (!now || reelCarouselRequestOf({ video_carousel: now }) !== reelId) return { ok: false, status: 503, error: 'Your choice could not be saved. Try again.' }
    // Its one charge was given back after a failed start: the charge's dedupe is spent, so going on
    // would make it unpaid and let a later refund give it back twice.
    if ((now as { charge_refunded?: unknown }).charge_refunded === true) {
      return { ok: false, status: 409, error: 'This video carousel could not be started earlier and its charge was given back, so it cannot be started again for this story.' }
    }
  }

  // Held BEFORE any vendor spend, as the maker's own request does; settled down or refunded later, once.
  const metered = await (deps.charge ?? chargeAgentTool)(service, {
    workspaceId,
    actorUserId,
    kind: 'reel',
    cents,
    dedupeId: reelId,
    description: `Morning video carousel from the chosen clip, up to ${videoPages} video pages`,
  })
  if (!metered.ok) return { ok: false, status: metered.reason === 'out_of_usage' ? 402 : 503, error: metered.error }

  const { data: existing } = await service.from('editorial_reels').select('id').eq('id', reelId).maybeSingle()
  if (!existing) {
    const request: StyledRequest = {
      version: 1,
      format: 'carousel',
      stories: [],
      pastedUrls: [source.url],
      moments: { url: source.url, slides, subtitles: [], ...(source.account ? { account: source.account } : {}), ...(source.credit ? { credit: source.credit } : {}) },
      subtitles: true,
      styleName: null,
      hold: { videoPages, cents },
      plan: { status: 'researching', pages: [], dropped: [] },
      made: [],
    }
    try {
      await insertChatReel(service, {
        id: reelId,
        workspaceId,
        requestedBy: actorUserId,
        conversationId: null,
        sourcePostUrl: source.url,
        platform: 'x',
        account: '',
        // `morningItemId` is how the finished video finds the slot it takes (server-written, here only).
        chatRequest: { story: item.headline ?? null, postUrl: source.url, style: null, morningItemId: item.id },
        chatCharge: metered.charge,
        chatStage: 'planning',
        styled: request as unknown as Record<string, unknown>,
      })
    } catch (error) {
      console.error('[morning-reel-carousel] the request could not be recorded', { reelId, error: (error as Error).message })
      // An error can come back from an insert that went through: the row decides (its own life refunds it).
      const { data: landed } = await service.from('editorial_reels').select('id').eq('id', reelId).maybeSingle()
      if (!landed) {
        const refunded = metered.charge.alreadyCharged ? false : await refundWorkspaceCharge(service, metered.charge, 'Morning video carousel refund — not recorded').catch(() => false)
        if (refunded) await writeVideoCarousel(service, item.id, (current) => (current && !current.started_at ? { ...current, charge_refunded: true } : null))
        if (!refunded && !metered.charge.alreadyCharged) {
          await reportOpsAlert(service, {
            kind: 'refund_failure',
            dedupeKey: `morning-reel-carousel:${reelId}`,
            message: 'A morning video carousel could not be recorded and its charge may not have been given back. Check the client\'s usage.',
            context: { reelId, itemId: item.id, chargedTo: metered.charge.chargedTo, cents: metered.charge.cents, usageRef: metered.charge.usageRef },
          }).catch(() => undefined)
        }
        return { ok: false, status: 503, error: refunded ? 'The video carousel could not be started, and its charge was given back. Try again.' : 'The video carousel could not be started. Try again.' }
      }
    }
  }

  await writeVideoCarousel(service, item.id, (current) => (current && !current.started_at ? { ...current, started_at: new Date().toISOString(), note: null } : null))
  // A lost hand-off is the minute sweep's: the row is queued at its planning stage.
  await (deps.dispatch ?? dispatchStyledVideo)(reelId, 'plan').catch(() => undefined)
  return { ok: true, started: true, note: 'Making the plan for your video carousel. It appears in your library in a few minutes for you to check and approve.' }
}

/**
 * A person approved a finished video carousel: when it is a reel story's (ENG-1373), that is the
 * approval of the video that posts in the reel's slot, so the story is stamped and released as an
 * approved reel would be. Anything else is left alone. Never throws. True when the story was stamped now.
 */
export async function releaseReelSlotForVideoCarousel(service: SupabaseClient, contentOutputId: string, now: Date = new Date()): Promise<boolean> {
  try {
    const { data: pieceRow } = await service
      .from('content_outputs')
      .select('id, client_workspace_id, review_status, reviewed_by, reviewed_at, content')
      .eq('id', contentOutputId)
      .maybeSingle()
    const piece = pieceRow as { id: string; client_workspace_id: string | null; review_status: string | null; reviewed_by: string | null; reviewed_at: string | null; content: unknown } | null
    if (!piece?.client_workspace_id || !isStyledVideoContent(piece.content) || piece.review_status !== 'approved' || !piece.reviewed_by) return false
    const requestId = (piece.content as { styled_reel_id?: unknown }).styled_reel_id
    if (typeof requestId !== 'string') return false

    const { data: reelRow } = await service.from('editorial_reels').select('client_workspace_id, chat_request').eq('id', requestId).maybeSingle()
    const reel = reelRow as { client_workspace_id: string; chat_request: { morningItemId?: unknown } | null } | null
    const itemId = reel?.chat_request?.morningItemId
    if (!reel || reel.client_workspace_id !== piece.client_workspace_id || typeof itemId !== 'string') return false

    const { data: itemRow } = await service
      .from('daily_plan_items')
      .select('id, plan_id, headline, format, material, execution_status, held_reason, video_approved_at, daily_plans!inner (client_workspace_id, routine_id, status, plan_date, timezone)')
      .eq('id', itemId)
      .maybeSingle()
    type PlanJoin = { client_workspace_id: string; routine_id: string; status: string; plan_date: string; timezone: string | null }
    const item = itemRow as { id: string; plan_id: string; headline: string; format: string | null; material: unknown; execution_status: string; held_reason: string | null; video_approved_at: string | null; daily_plans: PlanJoin | PlanJoin[] } | null
    const plan = item ? (Array.isArray(item.daily_plans) ? item.daily_plans[0] : item.daily_plans) : null
    // Both ends must name each other, in the piece's workspace.
    if (!item || !plan || plan.client_workspace_id !== piece.client_workspace_id || item.format !== 'clip_reel' || reelCarouselRequestOf(item.material) !== requestId) return false
    if (item.video_approved_at || !OPEN_ITEM_STATUSES.includes(item.execution_status)) return false
    // Last Monday's video is never posted on Wednesday (the outlet-trust rule).
    if (plan.status === 'cancelled' || !isAnswerable(plan as never, now)) return false
    // The very piece the slot would post: finished, made as a carousel, a person's approval.
    if ((await approvedReelCarouselFor(service, piece.client_workspace_id, item)) !== piece.id) return false

    const at = piece.reviewed_at ?? now.toISOString()
    const { data: stamped } = await service
      .from('daily_plan_items')
      .update({ video_approved_at: at, video_approved_by: piece.reviewed_by })
      .eq('id', item.id)
      .is('video_approved_at', null)
      .in('execution_status', OPEN_ITEM_STATUSES)
      .select('id')
      .maybeSingle()
    if (!stamped) return false

    // Held at its slot for want of an approved video: back on the queue, on a running routine only.
    let released = false
    if (item.execution_status === 'held' && item.held_reason === HELD_REASONS.videoNotWatched) {
      const { data: routine } = await service.from('editorial_routines').select('status').eq('id', plan.routine_id).maybeSingle()
      if ((routine as { status?: string } | null)?.status === 'active') {
        released = Boolean(await transitionItemExecution(service, { itemId: item.id, from: ['held'], to: 'queued', patch: { held_reason: null } }))
        if (released && REOPENABLE_TODAY.has(plan.status)) {
          await service.from('daily_plans').update({ status: 'executing' }).eq('id', item.plan_id).in('status', [...REOPENABLE_TODAY])
        }
      }
    }
    await recordEvent(service, {
      planId: item.plan_id,
      itemId: item.id,
      workspaceId: piece.client_workspace_id,
      eventType: 'video_approved',
      actorKind: 'human',
      actorUserId: piece.reviewed_by,
      payload: { content_output_id: piece.id, video_carousel: true, released, headline: item.headline },
    })
    return true
  } catch (error) {
    console.error('[morning-reel-carousel] release failed', { contentOutputId, error: (error as Error).message })
    return false
  }
}

/**
 * The per-minute catch-up: a reel story whose video carousel a person approved, but whose release
 * never ran (a lost after-response hand-off, or approved on a surface without the hook). Recent
 * stories only. Never throws.
 */
export async function releaseApprovedReelCarousels(service: SupabaseClient, now: Date = new Date()): Promise<number> {
  try {
    const since = new Date(now.getTime() - 3 * 24 * 60 * 60 * 1000).toISOString()
    const { data, error } = await service
      .from('daily_plan_items')
      .select('id, material, daily_plans!inner (client_workspace_id)')
      .eq('format', 'clip_reel')
      .is('video_approved_at', null)
      .in('execution_status', OPEN_ITEM_STATUSES)
      .not('material->video_carousel->>styled_reel_id', 'is', null)
      .gte('created_at', since)
      .limit(50)
    if (error) return 0
    let released = 0
    for (const row of (data ?? []) as Array<{ id: string; material: unknown; daily_plans: { client_workspace_id: string } | Array<{ client_workspace_id: string }> }>) {
      const plan = Array.isArray(row.daily_plans) ? row.daily_plans[0] : row.daily_plans
      const pieceId = plan ? await approvedReelCarouselFor(service, plan.client_workspace_id, row) : null
      if (pieceId && await releaseReelSlotForVideoCarousel(service, pieceId, now)) released += 1
    }
    return released
  } catch {
    return 0
  }
}
