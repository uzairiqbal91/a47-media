/**
 * ENG-1197 — the morning offers a photo slideshow for a story no video fit.
 *
 * Andre, 9 Oct: when the video hunt leaves a day's video places unused, the card offers "Also make a
 * photo slideshow?" on the day's carousel stories (the most important first, at most the places
 * left, so videos and slideshows together stay within the day's three). A person accepts it; it is
 * then made, once, as soon as that carousel is approved (or at once if it already is), from the
 * carousel's photos (ENG-1178). The slideshow is a video a person approves, and its compute counts
 * toward the day's $2 video cap. Nothing here starts without a person's acceptance.
 *
 * `material` is shared with the morning's own facts, footage and outlet answers: only its
 * `slideshow` key is ever changed here, by a compare-and-swap on the row's `updated_at` (bumped by a
 * trigger on every write), so a concurrent write is never undone.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { after } from 'next/server'

import { dispatchSlideshow, dispatchVideoCarouselFromCandidate } from '@/lib/clip-reel/reel-dispatch'
import { overVideoBudget, videoSpendForDay } from '@/lib/clip-reel/video-budget'
import { MORNING_SLIDESHOW_MIN_PHOTOS, slidesFromCarousel, tooFewPhotosReason } from '@/lib/clip-reel/slideshow-slides'
import { CAN_TAKE_VIDEO } from '@/lib/clip-reel/video-carousel-source'
import { carouselQaHasHardBlocker, carouselRequiresQaEvidence, readCarouselQaFromCarouselCopy } from '@/lib/content/carousel-qa-snapshot'
import { readAcceptedSlideshow, readAcceptedVideoCarousel, type AcceptedSlideshow, type AcceptedVideoCarousel } from './morning-slideshow-state'
import { releaseReelSlotForVideoCarousel, startReelVideoCarousel } from './morning-reel-carousel'
import { recentApprovedMorningSlideshows, scheduleApprovedMorningSlideshow, type ScheduleSlideshowOutcome } from './morning-slideshow-slot'
import { addDaysToPlanDate } from './time'

export { readAcceptedSlideshow, readAcceptedVideoCarousel, type AcceptedSlideshow, type AcceptedVideoCarousel }

export interface SlideshowOffer {
  item_id: string
  headline: string
}

/** ENG-1233 — how many real photos a slideshow of this carousel would use (its selected render's first). */
export async function slideshowPhotoCount(service: SupabaseClient, carouselId: string, carouselCopy: unknown): Promise<number> {
  const { data } = await service.from('content_render_variants').select('render_metadata').eq('content_output_id', carouselId).eq('is_selected', true).limit(1).maybeSingle()
  return slidesFromCarousel(carouselCopy, (data as { render_metadata?: unknown } | null)?.render_metadata ?? null).length
}

/** The carousel stories a slideshow may be offered for: at most `room`, most important first. [] on any error. */
export async function slideshowOffersForPlan(service: SupabaseClient, planId: string, room: number): Promise<SlideshowOffer[]> {
  if (room <= 0) return []
  try {
    const { data, error } = await service
      .from('daily_plan_items')
      .select('id, headline, position, content_output_id')
      .eq('plan_id', planId)
      .eq('kind', 'pick')
      .eq('format', 'carousel')
      .neq('execution_status', 'cancelled')
      // An undecided story (no decision yet) counts; only a dropped one does not.
      .or('decision.is.null,decision.neq.drop')
      .order('position', { ascending: true })
      // A few more than the room: a story skipped for too few photos leaves its place to the next.
      .limit(room + 3)
    if (error) return []
    const rows = (data ?? []) as Array<{ id: string; headline: string; content_output_id?: string | null }>
    // ENG-1233 — a carousel already made with fewer than 3 real photos is not offered one.
    const offered: SlideshowOffer[] = []
    for (const row of rows) {
      if (row.content_output_id) {
        const { data: piece } = await service.from('content_outputs').select('carousel_copy').eq('id', row.content_output_id).maybeSingle()
        const copy = (piece as { carousel_copy?: unknown } | null)?.carousel_copy
        if (await slideshowPhotoCount(service, row.content_output_id, copy) < MORNING_SLIDESHOW_MIN_PHOTOS) continue
      }
      offered.push({ item_id: row.id, headline: row.headline })
      if (offered.length >= room) break
    }
    return offered
  } catch {
    // An offer is never worth failing the hunt's ending for.
    return []
  }
}

/**
 * Change only `material.slideshow`, from what the row holds NOW: `next` returns the new value, or
 * null to write nothing. A write that lost to another (its `updated_at` moved) reads again; true when
 * written.
 */
async function updateSlideshow(service: SupabaseClient, itemId: string, next: (current: AcceptedSlideshow | null) => AcceptedSlideshow | null): Promise<boolean> {
  return updateMaterialKey(service, itemId, 'slideshow', (material) => next(readAcceptedSlideshow(material)))
}

/** The same, for one `material` key. */
async function updateMaterialKey<T>(service: SupabaseClient, itemId: string, key: 'slideshow' | 'video_carousel', next: (material: Record<string, unknown> | null) => T | null): Promise<boolean> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const { data, error } = await service.from('daily_plan_items').select('material, updated_at').eq('id', itemId).maybeSingle()
    if (error || !data) return false
    const row = data as { material: Record<string, unknown> | null; updated_at: string }
    const value = next(row.material)
    if (!value) return false
    const { data: written, error: writeError } = await service
      .from('daily_plan_items')
      .update({ material: { ...(row.material ?? {}), [key]: value } })
      .eq('id', itemId)
      .eq('updated_at', row.updated_at)
      .select('id')
      .maybeSingle()
    if (writeError) return false
    if (written) return true
  }
  return false
}

export type AcceptOutcome =
  | { ok: true; started: boolean; note: string }
  | { ok: false; status: number; error: string }

/** A person accepts the offer on a carousel story. Started at once when that carousel is already approved. */
export async function acceptSlideshowOffer(service: SupabaseClient, params: { workspaceId: string; itemId: string; actorUserId: string }): Promise<AcceptOutcome> {
  const { data: itemRow, error } = await service
    .from('daily_plan_items')
    .select('id, plan_id, format, material, content_output_id, daily_plans!inner (client_workspace_id, routine_id, plan_date)')
    .eq('id', params.itemId)
    .eq('daily_plans.client_workspace_id', params.workspaceId)
    .maybeSingle()
  if (error) return { ok: false, status: 503, error: 'The story could not be read. Try again.' }
  const item = itemRow as { id: string; plan_id: string; format: string | null; material: Record<string, unknown> | null; content_output_id: string | null; daily_plans: { routine_id: string; plan_date: string } | Array<{ routine_id: string; plan_date: string }> } | null
  if (!item) return { ok: false, status: 404, error: 'That story is not on this card.' }
  if (item.format !== 'carousel') return { ok: false, status: 409, error: 'Only a carousel story can have a photo slideshow.' }
  // Only on the routine's latest card: a past day's offer is not taken up (its cap is spent elsewhere).
  const plan = Array.isArray(item.daily_plans) ? item.daily_plans[0] : item.daily_plans
  const { data: latest } = await service.from('daily_plans').select('plan_date').eq('routine_id', plan?.routine_id ?? '').order('plan_date', { ascending: false }).limit(1).maybeSingle()
  if (!plan || (latest as { plan_date?: string } | null)?.plan_date !== plan.plan_date) return { ok: false, status: 409, error: 'Only today\'s card can take up a slideshow offer.' }
  const { data: hunt } = await service.from('editorial_video_hunts').select('outcome').eq('plan_id', item.plan_id).maybeSingle()
  const offers = ((hunt as { outcome?: { slideshow_offers?: SlideshowOffer[] } } | null)?.outcome?.slideshow_offers ?? [])
  if (!offers.some((offer) => offer.item_id === item.id)) return { ok: false, status: 409, error: 'No slideshow is offered for this story today.' }

  const now = new Date().toISOString()
  const written = await updateSlideshow(service, item.id, (current) => (current ? null : { accepted_by: params.actorUserId, accepted_at: now, started_at: null }))
  if (!written) {
    const already = readAcceptedSlideshow((await service.from('daily_plan_items').select('material').eq('id', item.id).maybeSingle()).data?.material)
    if (already) return { ok: true, started: false, note: 'Already accepted.' }
    return { ok: false, status: 503, error: 'The answer could not be saved. Try again.' }
  }
  const started = item.content_output_id ? await startAcceptedSlideshow(service, item.content_output_id) : { started: false, note: null }
  return { ok: true, started: started.started, note: started.note ?? 'Accepted. The slideshow is made once the carousel is approved.' }
}

/**
 * Called whenever a carousel is approved (the plan's own approval, the feed, the API): when its
 * story's slideshow was accepted and not yet started, it is started — once, and only while the day's
 * $2 video cap has room. Never throws (an approval never fails because of it).
 */
export async function startAcceptedSlideshow(service: SupabaseClient, contentOutputId: string): Promise<{ started: boolean; note: string | null }> {
  try {
    const { data: itemRow } = await service
      .from('daily_plan_items')
      .select('id, material, daily_plans!inner (client_workspace_id, plan_date)')
      .eq('content_output_id', contentOutputId)
      .eq('format', 'carousel')
      .limit(1)
      .maybeSingle()
    const item = itemRow as { id: string; material: Record<string, unknown> | null; daily_plans: { client_workspace_id: string; plan_date: string } | Array<{ client_workspace_id: string; plan_date: string }> } | null
    const accepted = item ? readAcceptedSlideshow(item.material) : null
    if (!item || !accepted || accepted.started_at) return { started: false, note: null }
    const plan = Array.isArray(item.daily_plans) ? item.daily_plans[0] : item.daily_plans
    if (!plan) return { started: false, note: null }

    const { data: piece } = await service
      .from('content_outputs')
      .select('review_status, carousel_copy, runs!inner (publisher_id)')
      .eq('id', contentOutputId)
      .maybeSingle()
    const row = piece as { review_status: string; carousel_copy: unknown; runs: { publisher_id: string } | Array<{ publisher_id: string }> } | null
    if (!row || (row.review_status !== 'approved' && row.review_status !== 'published')) return { started: false, note: null }
    // ENG-1233 — fewer than 3 real photos: not made, nothing spent, and the card says why (Andre, 11 Oct).
    const photos = await slideshowPhotoCount(service, contentOutputId, row.carousel_copy)
    if (photos < MORNING_SLIDESHOW_MIN_PHOTOS) {
      const note = `This carousel ${tooFewPhotosReason(photos).replace(/^it /, '')}.`
      await updateSlideshow(service, item.id, (current) => (current && !current.started_at && current.note !== note ? { ...current, note } : null))
      return { started: false, note }
    }
    const owner = Array.isArray(row.runs) ? row.runs[0]?.publisher_id : row.runs?.publisher_id
    if (!owner) return { started: false, note: null }

    const spend = await videoSpendForDay(service, plan.client_workspace_id, plan.plan_date).catch(() => null)
    if (!spend || overVideoBudget(spend)) {
      const note = "Today's video budget is used up, so the slideshow was not made."
      await updateSlideshow(service, item.id, (current) => (current && !current.started_at ? { ...current, note } : null))
      return { started: false, note }
    }
    // Claimed before the hand-off: two approvals at once start one slideshow (the maker also refuses
    // a second slideshow of the same carousel).
    const startedAt = new Date().toISOString()
    const claimed = await updateSlideshow(service, item.id, (current) => (current && !current.started_at ? { ...current, started_at: startedAt, note: null } : null))
    if (!claimed) return { started: false, note: null }
    const handed = await dispatchSlideshow(contentOutputId, plan.client_workspace_id, owner, null, item.id).catch(() => ({ started: [] as string[], failed: [contentOutputId] }))
    if (handed.started.length === 0) {
      // Let a later approval start it again.
      await updateSlideshow(service, item.id, (current) => (current?.started_at === startedAt ? { ...current, started_at: null } : null))
      return { started: false, note: 'The slideshow could not be started. It will be tried again on the next approval.' }
    }
    return { started: true, note: 'Making the slideshow. It appears in the feed as a video in about a minute.' }
  } catch (error) {
    console.error('[morning-slideshow] start failed', { contentOutputId, error: (error as Error).message })
    return { started: false, note: null }
  }
}

/**
 * Every accepted morning extra of an approved piece: an approved carousel's slideshow (ENG-1197) and
 * video carousel (ENG-1198), an approved morning slideshow's slot (ENG-1224), and an approved video
 * carousel of a reel's own clip taking that reel's slot (ENG-1373). Never throws.
 */
export async function startAcceptedMorningExtras(service: SupabaseClient, contentOutputId: string): Promise<void> {
  await startAcceptedSlideshow(service, contentOutputId)
  await startAcceptedVideoCarousel(service, contentOutputId)
  await postApprovedMorningSlideshow(service, contentOutputId)
  await releaseReelSlotForVideoCarousel(service, contentOutputId)
}

/** What the carousel story's card says once its slideshow was approved. PURE. */
export function slideshowSlotNote(outcome: ScheduleSlideshowOutcome, planDate: string | null): string | null {
  if (outcome.scheduled) {
    if (!outcome.slotTime) return null
    const time = outcome.slotTime.slice(0, 5)
    const day = !outcome.slotDate || outcome.slotDate === planDate ? ''
      : outcome.slotDate === (planDate ? addDaysToPlanDate(planDate, 1) : null) ? ' tomorrow' : ` on ${outcome.slotDate}`
    return `Approved. The photo slideshow posts by itself at ${time}${day}.`
  }
  switch (outcome.reason) {
    case 'waiting_for_next_day':
      return "Approved. Today's video slots are taken, so it posts by itself in tomorrow's first free video slot, once tomorrow's videos are chosen."
    case 'no_free_slot':
      return 'The photo slideshow is approved, but no video slot is free today or tomorrow. Post it from the feed.'
    case 'routine_not_active':
      return 'The photo slideshow is approved. The routine is paused, so it posts by itself only once the routine is resumed (or post it from the feed).'
    case 'too_late':
      return 'The photo slideshow was approved too long after its day to post by itself. Post it from the feed.'
    default:
      return null
  }
}

/**
 * ENG-1224 — an approved morning slideshow takes the next free video slot and posts by itself there
 * (`scheduleApprovedMorningSlideshow`); its carousel story's card says when. Anything that is not an
 * approved morning slideshow is left alone. Never throws.
 */
export async function postApprovedMorningSlideshow(service: SupabaseClient, contentOutputId: string, now: Date = new Date()): Promise<ScheduleSlideshowOutcome | null> {
  try {
    const outcome = await scheduleApprovedMorningSlideshow(service, contentOutputId, now)
    const itemId = outcome.scheduled ? (outcome.created ? outcome.carouselItemId : null) : outcome.carouselItemId ?? null
    if (itemId) {
      const note = slideshowSlotNote(outcome, outcome.scheduled ? outcome.planDate ?? null : null)
      if (note) await updateSlideshow(service, itemId, (current) => (current && current.note !== note ? { ...current, note } : null))
    }
    return outcome
  } catch (error) {
    console.error('[morning-slideshow] slot failed', { contentOutputId, error: (error as Error).message })
    return null
  }
}

/** ENG-1224 — the per-minute catch-up: an approved morning slideshow whose approval left no slot (a lost hand-off, or approved on a surface without the hook). */
export async function postApprovedMorningSlideshows(service: SupabaseClient, now: Date = new Date()): Promise<number> {
  let scheduled = 0
  for (const id of await recentApprovedMorningSlideshows(service, now).catch(() => [] as string[])) {
    const outcome = await postApprovedMorningSlideshow(service, id, now)
    if (outcome?.scheduled && outcome.created) scheduled += 1
  }
  return scheduled
}

/** From a route that just approved a piece: after the response. Outside a request (a test, a script) it is skipped. */
export function startAcceptedSlideshowAfterResponse(service: SupabaseClient, contentOutputId: string): void {
  try {
    after(() => startAcceptedMorningExtras(service, contentOutputId))
  } catch {
    // No request to run after; the plan's own approval path still starts it.
  }
}

/**
 * ENG-1198 — a person accepts the morning's video carousel offer on a carousel story. Started at once when that carousel is already made.
 * ENG-1373 — on a reel story, the offer is a video carousel of the reel's own clip, made instead of
 * the reel (`startReelVideoCarousel`).
 */
export async function acceptVideoCarouselOffer(service: SupabaseClient, params: { workspaceId: string; itemId: string; actorUserId: string }): Promise<AcceptOutcome> {
  const { data: itemRow, error } = await service
    .from('daily_plan_items')
    .select('id, plan_id, headline, format, material, execution_status, content_output_id, daily_plans!inner (client_workspace_id, routine_id, plan_date)')
    .eq('id', params.itemId)
    .eq('daily_plans.client_workspace_id', params.workspaceId)
    .maybeSingle()
  if (error) return { ok: false, status: 503, error: 'The story could not be read. Try again.' }
  const item = itemRow as { id: string; plan_id: string; headline?: string | null; format: string | null; material?: unknown; execution_status?: string | null; content_output_id: string | null; daily_plans: { routine_id: string; plan_date: string } | Array<{ routine_id: string; plan_date: string }> } | null
  if (!item) return { ok: false, status: 404, error: 'That story is not on this card.' }
  if (item.format !== 'carousel' && item.format !== 'clip_reel') return { ok: false, status: 409, error: 'Only a carousel story can open with a video.' }
  const plan = Array.isArray(item.daily_plans) ? item.daily_plans[0] : item.daily_plans
  const { data: latest } = await service.from('daily_plans').select('plan_date').eq('routine_id', plan?.routine_id ?? '').order('plan_date', { ascending: false }).limit(1).maybeSingle()
  if (!plan || (latest as { plan_date?: string } | null)?.plan_date !== plan.plan_date) return { ok: false, status: 409, error: 'Only today\'s card can take up a video carousel offer.' }
  const { data: hunt } = await service.from('editorial_video_hunts').select('outcome').eq('plan_id', item.plan_id).maybeSingle()
  const offer = ((hunt as { outcome?: { video_carousel_offers?: Array<{ item_id: string; candidate_id: string; account?: string; post_url?: string; slides?: number }> } } | null)?.outcome?.video_carousel_offers ?? [])
    .find((o) => o.item_id === item.id)
  if (!offer) return { ok: false, status: 409, error: 'No video carousel is offered for this story today.' }
  // ENG-1373 — a reel story's offer (the hunt wrote it with its slides) is made from the reel's own clip.
  if (item.format === 'clip_reel') {
    if (typeof offer.slides !== 'number' || !offer.post_url) return { ok: false, status: 409, error: 'No video carousel is offered for this story today.' }
    return startReelVideoCarousel(service, {
      workspaceId: params.workspaceId,
      item: { id: item.id, headline: item.headline ?? null, execution_status: item.execution_status ?? null, material: item.material ?? null, content_output_id: item.content_output_id },
      actorUserId: params.actorUserId,
      offer: { candidate_id: offer.candidate_id, post_url: offer.post_url, account: offer.account ?? '', slides: offer.slides },
    })
  }

  const now = new Date().toISOString()
  const written = await updateMaterialKey<AcceptedVideoCarousel>(service, item.id, 'video_carousel', (material) => (readAcceptedVideoCarousel(material)
    ? null
    : { accepted_by: params.actorUserId, accepted_at: now, candidate_id: offer.candidate_id, started_at: null }))
  if (!written) {
    const already = readAcceptedVideoCarousel((await service.from('daily_plan_items').select('material').eq('id', item.id).maybeSingle()).data?.material)
    if (already) return { ok: true, started: false, note: 'Already accepted.' }
    return { ok: false, status: 503, error: 'The answer could not be saved. Try again.' }
  }
  const started = item.content_output_id ? await startAcceptedVideoCarousel(service, item.content_output_id) : { started: false, note: null }
  return { ok: true, started: started.started, note: started.note ?? 'Accepted. The video carousel is made once the carousel is ready; one approval then covers both.' }
}

/** ENG-1198 — a made carousel (approved or still waiting) whose paired clip a person accepted: made once, within the day's cap. Never throws. */
export async function startAcceptedVideoCarousel(service: SupabaseClient, contentOutputId: string): Promise<{ started: boolean; note: string | null }> {
  try {
    const { data: itemRow } = await service
      .from('daily_plan_items')
      .select('id, material, daily_plans!inner (client_workspace_id, plan_date)')
      .eq('content_output_id', contentOutputId)
      .eq('format', 'carousel')
      .limit(1)
      .maybeSingle()
    const item = itemRow as { id: string; material: Record<string, unknown> | null; daily_plans: { client_workspace_id: string; plan_date: string } | Array<{ client_workspace_id: string; plan_date: string }> } | null
    const accepted = item ? readAcceptedVideoCarousel(item.material) : null
    if (!item || !accepted || accepted.started_at) return { started: false, note: null }
    const plan = Array.isArray(item.daily_plans) ? item.daily_plans[0] : item.daily_plans
    if (!plan) return { started: false, note: null }
    const { data: piece } = await service.from('content_outputs').select('review_status, generated_image_urls, carousel_copy, runs!inner (publisher_id)').eq('id', contentOutputId).maybeSingle()
    const row = piece as { review_status: string; generated_image_urls: string[] | null; carousel_copy: unknown; runs: { publisher_id: string } | Array<{ publisher_id: string }> } | null
    // ENG-1215 — made once the carousel is, approved or still waiting (one approval of the video carousel
    // covers both). A waiting one only once its slides are final: rendered and checked with no failure,
    // or the copy would be stale before anyone saw it (review of #1591). Its approval starts it otherwise.
    if (!row || !CAN_TAKE_VIDEO.includes(row.review_status)) return { started: false, note: null }
    if (row.review_status !== 'approved' && row.review_status !== 'published' && !slidesFinal(row)) return { started: false, note: null }
    const owner = Array.isArray(row.runs) ? row.runs[0]?.publisher_id : row.runs?.publisher_id
    if (!owner) return { started: false, note: null }
    const spend = await videoSpendForDay(service, plan.client_workspace_id, plan.plan_date).catch(() => null)
    if (!spend || overVideoBudget(spend)) {
      const note = "Today's video budget is used up, so the video carousel was not made."
      await updateMaterialKey<AcceptedVideoCarousel>(service, item.id, 'video_carousel', (material) => {
        const current = readAcceptedVideoCarousel(material)
        return current && !current.started_at ? { ...current, note } : null
      })
      return { started: false, note }
    }
    const startedAt = new Date().toISOString()
    const claimed = await updateMaterialKey<AcceptedVideoCarousel>(service, item.id, 'video_carousel', (material) => {
      const current = readAcceptedVideoCarousel(material)
      return current && !current.started_at ? { ...current, started_at: startedAt, note: null } : null
    })
    if (!claimed) return { started: false, note: null }
    const handed = await dispatchVideoCarouselFromCandidate(contentOutputId, accepted.candidate_id, plan.client_workspace_id, owner, item.id)
      .catch(() => ({ started: [] as string[], failed: [contentOutputId] }))
    if (handed.started.length === 0) {
      await updateMaterialKey<AcceptedVideoCarousel>(service, item.id, 'video_carousel', (material) => {
        const current = readAcceptedVideoCarousel(material)
        return current?.started_at === startedAt ? { ...current, started_at: null } : null
      })
      return { started: false, note: 'The video carousel could not be started. It will be tried again on the next approval.' }
    }
    return { started: true, note: 'Making the video carousel. It appears in the feed in about a minute.' }
  } catch (error) {
    console.error('[morning-slideshow] video carousel start failed', { contentOutputId, error: (error as Error).message })
    return { started: false, note: null }
  }
}

/** A waiting carousel's slides are final: there are some, and any slide check finished without a failure. PURE. */
export function slidesFinal(row: { generated_image_urls: string[] | null; carousel_copy: unknown }): boolean {
  if ((row.generated_image_urls ?? []).length === 0) return false
  if (!carouselRequiresQaEvidence(row.carousel_copy)) return true
  const qa = readCarouselQaFromCarouselCopy(row.carousel_copy)
  return Boolean(qa && qa.status !== 'rendering' && !carouselQaHasHardBlocker(qa))
}

/**
 * A morning extra that was started but could not be made: the card says why (instead of "being made"
 * for ever). A video carousel is tried again on its carousel's next approval; a slideshow is not
 * started again by itself (a person can make one from the carousel's own buttons).
 */
export async function noteMorningExtraFailed(service: SupabaseClient, planItemId: string, kind: 'slideshow' | 'video_carousel', reason: string): Promise<void> {
  const what = kind === 'slideshow' ? 'The photo slideshow' : 'The video carousel'
  const note = `${what} could not be made: ${reason.replace(/\.$/, '')}.`
  await updateMaterialKey(service, planItemId, kind, (material) => {
    const current = (material as Record<string, unknown> | null)?.[kind] as Record<string, unknown> | undefined
    // ENG-1215 — a video carousel may now start before its carousel is approved: one that could not be
    // made is tried again on the carousel's approval (the maker refuses a second one if one exists).
    return current ? { ...current, note, ...(kind === 'video_carousel' ? { started_at: null } : {}) } : null
  }).catch(() => false)
}
