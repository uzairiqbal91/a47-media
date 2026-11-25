import { NextResponse, after } from 'next/server'

import { PREPARE_BUDGET_MS, freeMontageClips, prepareReel } from '@/lib/clip-reel/prepare-reel'
import { dispatchCandidateVets, dispatchChatReel, dispatchStyledVideo } from '@/lib/clip-reel/reel-dispatch'
import { STYLED_PLAN_TTL_MS, readStyledRequest } from '@/lib/clip-reel/styled-request'
import { findChatReelClip } from '@/lib/clip-reel/chat-reel'
import { freeRoundupClips, makeChatRoundup } from '@/lib/clip-reel/roundup'
import { makeSlideshowFromCarousel } from '@/lib/clip-reel/slideshow'
import { makeVideoCarousel, makeVideoCarouselFromCandidate } from '@/lib/clip-reel/video-carousel'
import { refundChatReel } from '@/lib/clip-reel/chat-reel-store'
import { REEL_COLUMNS, type EditorialReelRow } from '@/lib/clip-reel/reel-store'
import { vetCandidate } from '@/lib/clip-reel/vet-candidate'
import { REEL_STALE_AFTER_MS, notifyUnannouncedVideoPlans, notifyWhenVideosSettle } from '@/lib/editorial/reel-card-notice'
import { OUT_OF_TIME_REASON, advanceVideoHunt, deleteKeptSource, sweepSpareClipFiles } from '@/lib/editorial/video-hunt'
import { reportOpsAlert } from '@/lib/ops/report-ops-alert'
import { createServiceClient } from '@/lib/supabase/service'
import { reelRouteBodySchema } from '@/lib/clip-reel/reel-route-body'
import { noteMorningExtraFailed, postApprovedMorningSlideshows } from '@/lib/editorial/morning-slideshow'
import { releaseApprovedReelCarousels } from '@/lib/editorial/morning-reel-carousel'

/**
 * ENG-1032 — make the morning's videos, one per request, each in its own 5-minute slot.
 *
 *   POST { reelId }       the hand-off: answers 202 at once, makes that ONE video after.
 *   POST { huntPlanId }   ENG-1172 — moves a hunt on (a top-up search) in a slot of its own.
 *   POST { candidateId }  ENG-1171 — the morning's hand-off of one contender: answers 202 at once,
 *                         downloads and watches it against the brand after, then moves the hunt on.
 *   GET                   the per-minute sweep (Vercel cron, production): fails a video stuck making
 *                         for over 8 minutes, then makes queued videos whose hand-off was lost, oldest
 *                         first, until the slot's budget is spent. ENG-1171: also fails a contender
 *                         stuck watching, hands lost contenders off again, and moves on a hunt that
 *                         is past its deadline or whose choice died.
 *
 * After each video, the plan's "card ready" notice is sent once every video of the plan has
 * settled (`notifyWhenVideosSettle`). Both verbs are CRON_SECRET only: this spends money.
 */
export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
// ENG-1323 — a long video's own planning slot runs up to 420 s (LONG_VIDEO_SLOT_BUDGET_MS); under the 8-minute stale line.
export const maxDuration = 450

/** ENG-2343 — a video hunt still failing this long after its deadline is stuck. */
const HUNT_STUCK_AFTER_MS = 60 * 60_000

/** A watch slot moves its hunt on itself only if the watch ended before this; else the sweep does. */
const ADVANCE_IN_SLOT_BEFORE_MS = 200_000
/** The sweep starts another video only while this much of its slot is left. */
const SWEEP_START_BUDGET_MS = 150_000
/** A queued video the hand-off has had this long to start is the sweep's to make. */
const QUEUED_GRACE_MS = 2 * 60_000
/** ENG-1182 — a chat reel still queued this long after it was asked for is failed and refunded. */
const CHAT_REEL_GIVE_UP_MS = 20 * 60_000

function authorized(request: Request): boolean {
  const secret = process.env.CRON_SECRET
  return Boolean(secret) && request.headers.get('authorization') === `Bearer ${secret}`
}

// The request shapes live beside their test (a shape's order decides which job runs).
const bodySchema = reelRouteBodySchema

export async function POST(request: Request) {
  if (!authorized(request)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const parsed = bodySchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'reelId, candidateId or huntPlanId required' }, { status: 400 })

  const service = await createServiceClient()
  if ('videoCarouselFromCandidate' in parsed.data) {
    // ENG-1198 — the morning's paired clip as slide 1 of its approved carousel (a person accepted it).
    const { videoCarouselFromCandidate, candidateId, workspaceId, ownerUserId, planItemId } = parsed.data
    after(async () => {
      const outcome = await makeVideoCarouselFromCandidate(service, { workspaceId, carouselId: videoCarouselFromCandidate, candidateId, ownerUserId, planItemId })
        .catch((error: unknown) => ({ ok: false as const, reason: (error as Error).message }))
      if (!outcome.ok) {
        console.warn('[editorial-reels] morning video carousel not made', { carouselId: videoCarouselFromCandidate, reason: outcome.reason })
        // The card says why, rather than "being made" for ever (review, 9 Oct).
        await noteMorningExtraFailed(service, planItemId, 'video_carousel', outcome.reason)
      }
    })
    return NextResponse.json({ started: true }, { status: 202 })
  }
  if ('videoCarouselOf' in parsed.data) {
    // ENG-1179 — a reel cut to 4:5 as slide 1 of an approved carousel (the starting route checked the person).
    const { videoCarouselOf, reelPieceId, workspaceId, ownerUserId } = parsed.data
    after(async () => {
      const outcome = await makeVideoCarousel(service, { workspaceId, carouselId: videoCarouselOf, reelPieceId, ownerUserId })
      if (!outcome.ok) console.warn('[editorial-reels] video carousel not made', { carouselId: videoCarouselOf, reason: outcome.reason })
    })
    return NextResponse.json({ started: true }, { status: 202 })
  }
  if ('slideshowCarouselId' in parsed.data) {
    // ENG-1178 — a photo slideshow of an approved carousel (the starting route checked the person).
    const { slideshowCarouselId, workspaceId, ownerUserId, conversationId, planItemId } = parsed.data
    after(async () => {
      // ENG-1184 — from chat: the conversation's own (pending) carousel may be used, and the video joins it.
      const outcome = await makeSlideshowFromCarousel(service, { workspaceId, carouselId: slideshowCarouselId, ownerUserId, conversationId: conversationId ?? null, allowPendingFromConversation: Boolean(conversationId), planItemId: planItemId ?? null })
      if (!outcome.ok) {
        console.warn('[editorial-reels] slideshow not made', { carouselId: slideshowCarouselId, reason: outcome.reason })
        // ENG-1197 — a morning slideshow's card says why, rather than "being made" for ever.
        if (planItemId) await noteMorningExtraFailed(service, planItemId, 'slideshow', outcome.reason)
      }
    })
    return NextResponse.json({ started: true }, { status: 202 })
  }
  if ('styledReelId' in parsed.data) {
    // ENG-1269 — a style-matched video's plan: research and page words, then the clip hunt (a few pages per slot).
    // ENG-1270 — once a person approved it, the make step (a few pages per slot).
    const { styledReelId, step } = parsed.data
    after(async () => {
      try {
        if (step === 'make') {
          const { makeStyledVideo } = await import('@/lib/clip-reel/styled-video-maker')
          await makeStyledVideo(service, styledReelId, { dispatchMake: (id) => dispatchStyledVideo(id, 'make') })
          return
        }
        const { planStyledVideo, huntStyledClips } = await import('@/lib/clip-reel/styled-video-planner')
        if (step === 'plan') await planStyledVideo(service, styledReelId, { dispatchHunt: (id) => dispatchStyledVideo(id, 'hunt') })
        else await huntStyledClips(service, styledReelId, { dispatchHunt: (id) => dispatchStyledVideo(id, 'hunt'), dispatchMake: (id) => dispatchStyledVideo(id, 'make') })
      } catch (error) {
        console.error('[editorial-reels] styled video threw', { styledReelId, step, error: (error as Error).message })
      }
    })
    return NextResponse.json({ started: true }, { status: 202 })
  }
  if ('chatReelId' in parsed.data) {
    // ENG-1182 — a chat reel: find its clip (then hand the make step on), or make it.
    const { chatReelId, step } = parsed.data
    after(async () => {
      try {
        if (step === 'find') await findChatReelClip(service, chatReelId, { dispatchMake: (id) => dispatchChatReel(id, 'make') })
        else {
          // ENG-1183 — a roundup is joined story by story; a single reel goes through the reel maker.
          const { data: row, error: readError } = await service.from('editorial_reels').select('chat_request, styled').eq('id', chatReelId).maybeSingle()
          // A failed read decides nothing (never a roundup made as one reel): the sweep hands it on again.
          if (readError || !row) return
          // ENG-1270 — a style-matched video is made by its own maker.
          if ((row as { styled?: unknown }).styled) {
            const { makeStyledVideo } = await import('@/lib/clip-reel/styled-video-maker')
            await makeStyledVideo(service, chatReelId, { dispatchMake: (id) => dispatchStyledVideo(id, 'make') })
            return
          }
          const roundup = Array.isArray((row as { chat_request?: { roundup_clips?: unknown } } | null)?.chat_request?.roundup_clips)
          if (roundup) await makeChatRoundup(service, chatReelId)
          else await prepareReel(service, chatReelId, new Date(), { chat: true })
        }
      } catch (error) {
        console.error('[editorial-reels] chat reel threw', { chatReelId, step, error: (error as Error).message })
      }
    })
    return NextResponse.json({ started: true }, { status: 202 })
  }
  if ('huntPlanId' in parsed.data) {
    // ENG-1172 — a top-up search (up to a minute) in a slot of its own.
    const { huntPlanId } = parsed.data
    const slotStarted = Date.now()
    after(async () => {
      await advanceVideoHunt(service, huntPlanId, new Date(), { searchHere: true, slotDeadlineMs: slotStarted + PREPARE_BUDGET_MS }).catch((error: unknown) => {
        console.error('[editorial-reels] hunt advance threw', { planId: huntPlanId, error: (error as Error).message })
      })
    })
    return NextResponse.json({ started: true }, { status: 202 })
  }
  if ('candidateId' in parsed.data) {
    const { candidateId } = parsed.data
    after(async () => {
      const startedAt = Date.now()
      try {
        const outcome = await vetCandidate(service, candidateId)
        // The choice needs up to a minute; a watch that used most of this slot leaves it to the
        // per-minute sweep, rather than starting a choice the slot would kill half-way.
        if (outcome.status !== 'not_claimed' && Date.now() - startedAt < ADVANCE_IN_SLOT_BEFORE_MS) await advanceVideoHunt(service, outcome.planId)
      } catch (error) {
        console.error('[editorial-reels] watch threw', { candidateId, error: (error as Error).message })
      }
    })
    return NextResponse.json({ started: true }, { status: 202 })
  }
  const { reelId } = parsed.data
  after(async () => {
    try {
      const outcome = await prepareReel(service, reelId)
      if (outcome.status !== 'not_claimed') await settlePlanOf(service, reelId)
    } catch (error) {
      console.error('[editorial-reels] prepare threw', { reelId, error: (error as Error).message })
    }
  })
  return NextResponse.json({ started: true }, { status: 202 })
}

export async function GET(request: Request) {
  if (!authorized(request)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const service = await createServiceClient()
  const started = Date.now()
  const now = new Date()

  // 1 — a video that has been "making" past any honest run time died with its slot. The costs it
  //     saved stay on the row, plus one UNKNOWN entry for the step it died in — never read as $0.
  const { data: staleRows } = await service
    .from('editorial_reels')
    .select('id, plan_id, cost_refs, edit, content_output_id, candidate_id, montage_candidate_ids, chat_charge')
    // ENG-1181 — chat reels are made and looked after by chat (B1), never by the morning sweep.
    .eq('origin', 'morning')
    .eq('status', 'making')
    .lt('claimed_at', new Date(now.getTime() - REEL_STALE_AFTER_MS).toISOString())
    .limit(20)
  const touchedPlans = new Set<string>()
  let failedStale = 0
  for (const row of (staleRows ?? []) as Array<{ id: string; plan_id: string; cost_refs: unknown; edit: unknown; content_output_id: string | null; candidate_id: string | null; montage_candidate_ids: string[] | null; chat_charge: unknown }>) {
    const kept = Array.isArray(row.cost_refs) ? row.cost_refs : []
    const costs = [...kept, { provider: 'unknown', external_id: null, cost_usd: null, recorded: false }]
    // ENG-1039 — a reviewer's change that died keeps the previous, finished video.
    const wasEdit = Boolean(row.edit) && Boolean(row.content_output_id)
    const { data: failed } = await service
      .from('editorial_reels')
      .update(wasEdit
        ? { status: 'ready', edit: null, edit_error: 'Making your change took too long, so it was stopped. The previous video is kept.', cost_refs: costs, updated_at: now.toISOString() }
        // ENG-1148 — a rescue (a swap on a failed video) that died clears its swap, or every later
        // rescue would be refused as "a change is already being made".
        : { status: 'failed', error: 'Making this video took too long, so it was stopped.', edit: null, edit_error: null, cost_refs: costs, updated_at: now.toISOString() })
      .eq('id', row.id)
      .eq('status', 'making')
      .select('id')
      .maybeSingle()
    if (failed) {
      failedStale += 1
      touchedPlans.add(row.plan_id)
      // ENG-1176 — a first make that died never uses its montage's other clips: their files are freed.
      if (!wasEdit) await freeMontageClips(service, row).catch(() => undefined)
      // ENG-1289 — no reel came of it: its charge (kept on the row) is given back, at most once.
      if (!wasEdit) await refundChatReel(service, row, 'stopped', 'Morning video reel').catch(() => undefined)
    }
  }

  // 1b — ENG-1171: the morning's contenders. One stuck watching past any honest run time died with its
  //      slot (its costs stay on the row); one whose hand-off was lost is handed off again (a watch
  //      needs a slot of its own, so it is never made inside this one); a hunt that is past its
  //      deadline, or whose choice died, is moved on.
  const huntPlans = new Set<string>()
  const { data: staleVets } = await service
    .from('editorial_video_candidates')
    .select('id, plan_id, cost_refs, source_storage_path, source_storage_provider')
    .eq('status', 'watching')
    .lt('claimed_at', new Date(now.getTime() - REEL_STALE_AFTER_MS).toISOString())
    .limit(50)
  for (const row of (staleVets ?? []) as Array<{ id: string; plan_id: string; cost_refs: unknown; source_storage_path: string | null; source_storage_provider: string | null }>) {
    // The costs it saved stay, plus one UNKNOWN entry for the step it died in — never read as $0.
    const kept = Array.isArray(row.cost_refs) ? row.cost_refs : []
    const { data: failed } = await service
      .from('editorial_video_candidates')
      .update({
        status: 'failed',
        reason: OUT_OF_TIME_REASON,
        cost_refs: [...kept, { provider: 'unknown', external_id: null, cost_usd: null, recorded: false }],
        source_storage_path: null,
        source_storage_provider: null,
        source_video_url: null,
        updated_at: now.toISOString(),
      })
      .eq('id', row.id)
      .eq('status', 'watching')
      .select('id')
      .maybeSingle()
    if (failed) {
      huntPlans.add(row.plan_id)
      await deleteKeptSource(service, row)
    }
  }
  // ENG-1503 — the spares kept for a day's clip picker, once that day is over.
  await sweepSpareClipFiles(service, now).catch((error: unknown) => {
    console.error('[editorial-reels] spare sweep failed', { error: (error as Error).message })
  })
  const { data: lostVets } = await service
    .from('editorial_video_candidates')
    .select('id')
    .eq('status', 'queued')
    .lt('created_at', new Date(now.getTime() - QUEUED_GRACE_MS).toISOString())
    .limit(20)
  const lost = ((lostVets ?? []) as Array<{ id: string }>).map((row) => row.id)
  if (lost.length > 0) await dispatchCandidateVets(lost).catch(() => undefined)
  const { data: openHunts } = await service
    .from('editorial_video_hunts')
    .select('plan_id, deadline_at')
    .neq('stage', 'done')
    .order('created_at', { ascending: true })
    .limit(50)
  // Every open hunt is looked at: one whose last watch died before moving it on would otherwise wait
  // for its deadline. `advanceVideoHunt` answers "still waiting" with two reads.
  const huntDeadline = new Map<string, string>()
  for (const hunt of (openHunts ?? []) as Array<{ plan_id: string; deadline_at: string }>) {
    huntPlans.add(hunt.plan_id)
    huntDeadline.set(hunt.plan_id, hunt.deadline_at)
  }
  let advanced = 0
  for (const planId of huntPlans) {
    if (Date.now() - started > SWEEP_START_BUDGET_MS) break
    const outcome = await advanceVideoHunt(service, planId, new Date()).catch(async (error: unknown) => {
      console.error('[editorial-reels] hunt advance failed; next minute tries again', { planId, error: (error as Error).message })
      // ENG-2343 — one plan failed every few minutes for days, seen only in the logs. An hour past its deadline it is an
      // alert (one per plan), not a blip.
      const deadline = Date.parse(huntDeadline.get(planId) ?? '')
      if (Number.isFinite(deadline) && Date.now() - deadline > HUNT_STUCK_AFTER_MS) {
        await reportOpsAlert(service, {
          kind: 'video_hunt_stuck',
          dedupeKey: planId,
          message: "A morning's videos can't be made: the same step keeps failing, and the job keeps trying it.",
          context: { planId, error: (error as Error).message.slice(0, 300) },
        }).catch(() => undefined)
      }
      return 'waiting' as const
    })
    if (outcome === 'done') advanced += 1
  }

  // 2 — queued videos whose hand-off was lost, oldest first, while the slot has room.
  const { data: queued } = await service
    .from('editorial_reels')
    .select(REEL_COLUMNS)
    .eq('origin', 'morning')
    .eq('status', 'queued')
    .lt('created_at', new Date(now.getTime() - QUEUED_GRACE_MS).toISOString())
    // ENG-1460 — a reel queued again after running out of time was handed to a slot of its own; the
    // sweep (whose slot may be half spent) takes it only if that hand-off never started it.
    .lt('updated_at', new Date(now.getTime() - QUEUED_GRACE_MS).toISOString())
    .order('created_at', { ascending: true })
    .limit(5)
  let made = 0
  for (const reel of (queued ?? []) as unknown as EditorialReelRow[]) {
    if (Date.now() - started > SWEEP_START_BUDGET_MS) break
    const outcome = await prepareReel(service, reel.id, new Date(), { deadlineMs: started + PREPARE_BUDGET_MS })
    if (outcome.status !== 'not_claimed') {
      made += 1
      touchedPlans.add(reel.plan_id)
    }
  }

  // ENG-1182 — chat reels: one that died mid-step fails and is refunded; one whose hand-off was lost
  // is handed on again (the step is in its row).
  const { data: chatRows } = await service
    .from('editorial_reels')
    .select('id, status, chat_stage, chat_charge, claimed_at, created_at, updated_at, cost_refs, source_storage_path, source_storage_provider, content_output_id, chat_request, styled')
    .eq('origin', 'chat')
    .in('status', ['queued', 'making'])
    // ENG-1269 — plans waiting for a person are checked apart (below), so they never fill this batch.
    .or('chat_stage.is.null,chat_stage.neq.plan_ready')
    .order('created_at', { ascending: true })
    .limit(20)
  const { data: expiredPlans } = await service
    .from('editorial_reels')
    .select('id')
    .eq('origin', 'chat')
    .eq('status', 'queued')
    .eq('chat_stage', 'plan_ready')
    .lt('updated_at', new Date(now.getTime() - STYLED_PLAN_TTL_MS).toISOString())
    .limit(20)
  if (expiredPlans?.length) {
    const { expireStyledPlan } = await import('@/lib/clip-reel/styled-video-planner')
    for (const plan of expiredPlans as Array<{ id: string }>) {
      await expireStyledPlan(service, plan.id).catch((error: unknown) => console.error('[editorial-reels] plan expiry failed', { id: plan.id, error: (error as Error).message }))
    }
  }
  // ENG-1360 — a draft whose plan ended before its "processing" was cleared stops showing 0%.
  {
    const { healClosedDraftPieces } = await import('@/lib/clip-reel/styled-video-planner')
    await healClosedDraftPieces(service).catch((error: unknown) => console.error('[editorial-reels] draft heal failed', { error: (error as Error).message }))
  }
  for (const row of (chatRows ?? []) as unknown as Array<{ id: string; status: string; chat_stage: 'finding' | 'making' | 'planning' | 'plan_ready' | null; chat_charge: never; claimed_at: string | null; created_at: string; updated_at: string; cost_refs: unknown; source_storage_path: string | null; source_storage_provider: string | null; content_output_id: string | null; styled?: unknown }>) {
    const stale = row.status === 'making' && row.claimed_at && now.getTime() - new Date(row.claimed_at).getTime() > REEL_STALE_AFTER_MS
    // A reel whose hand-off never took in this long is not waited for any more (and is refunded).
    const neverStarted = row.status === 'queued' && now.getTime() - new Date(row.updated_at).getTime() > CHAT_REEL_GIVE_UP_MS
    if (stale || neverStarted) {
      // ENG-1271 — a change to a finished video that died or never started: the video stays as it was.
      if (row.styled && row.content_output_id) {
        const { restoreMadeVideo } = await import('@/lib/clip-reel/styled-video-maker')
        await restoreMadeVideo(service, row.id, row.content_output_id, 'Your change took too long and was not made. Try again.', { status: row.status, updatedAt: row.updated_at }).catch(() => undefined)
        continue
      }
      // ENG-1271 — a plan sent back only to check a picked clip shows again as it was.
      if (row.styled && !row.content_output_id && row.chat_stage === 'planning') {
        const { recoverStalledSwap } = await import('@/lib/clip-reel/styled-video-planner')
        if (await recoverStalledSwap(service, row).catch(() => false)) continue
      }
      const kept = Array.isArray(row.cost_refs) ? row.cost_refs : []
      const { data: died } = await service.from('editorial_reels')
        .update({
          status: 'failed',
          error: stale ? 'Making this video took too long, so it was stopped.' : 'This video could not be started.',
          // The step it died in may have cost something we never saw: counted as unknown, never $0.
          cost_refs: stale ? [...kept, { provider: 'unknown', external_id: null, cost_usd: null, recorded: false }] : kept,
          updated_at: now.toISOString(),
        })
        .eq('id', row.id).eq('status', row.status).select('id').maybeSingle()
      if (died) {
        // A reel whose piece exists is not refunded (refundChatReel refuses it); its kept clip goes.
        await refundChatReel(service, row, stale ? 'stopped' : 'never started').catch(() => undefined)
        if (!row.content_output_id && row.source_storage_path && row.source_storage_provider) {
          const { deleteVideoFromStorage } = await import('@/lib/storage/upload-video')
          await deleteVideoFromStorage(row.source_storage_path, row.source_storage_provider as never, service).catch(() => undefined)
        }
        // ENG-1183 — a roundup's story clips too.
        const roundupClips = (row as { chat_request?: { roundup_clips?: unknown } }).chat_request?.roundup_clips
        if (!row.content_output_id && Array.isArray(roundupClips)) await freeRoundupClips(service, roundupClips as never).catch(() => undefined)
        // ENG-1269/1270 — a style-matched video's clips and made pages, and its draft says why.
        const styled = !row.content_output_id && row.styled ? readStyledRequest(row.styled) : null
        if (styled) {
          const { abandonStyledVideo } = await import('@/lib/clip-reel/styled-video-maker')
          await abandonStyledVideo(service, styled, stale ? 'Making this video took too long, so it was stopped.' : 'This video could not be started.').catch(() => undefined)
        }
      }
    } else if (row.status === 'queued' && row.chat_stage && now.getTime() - new Date(row.updated_at).getTime() > QUEUED_GRACE_MS) {
      if (row.chat_stage === 'planning') await dispatchStyledVideo(row.id, 'hunt').catch(() => undefined)
      else if (row.chat_stage === 'making' && row.styled) await dispatchStyledVideo(row.id, 'make').catch(() => undefined)
      else await dispatchChatReel(row.id, row.chat_stage === 'finding' ? 'find' : 'make').catch(() => undefined)
    }
  }
  for (const planId of touchedPlans) {
    await notifyWhenVideosSettle(service, planId).catch((error: unknown) => {
      console.error('[editorial-reels] card notice failed; retried below and next minute', { planId, error: (error as Error).message })
    })
  }
  // 3 — any day with videos that was never announced (a notice lost to one failed call).
  const announced = await notifyUnannouncedVideoPlans(service, now).catch((error: unknown) => {
    console.error('[editorial-reels] the unannounced-day check failed', { error: (error as Error).message })
    return 0
  })
  // 4 — ENG-1224: an approved morning slideshow whose approval left it without a slot (a lost
  //     hand-off, or approved on a surface with no hook) gets the next free video slot.
  const slideshowsScheduled = await postApprovedMorningSlideshows(service, now)
  // 5 — ENG-1373: an approved video carousel of a reel's own clip whose approval never released its
  //     reel's slot (a lost hand-off, or approved on a surface with no hook).
  const reelCarouselsReleased = await releaseApprovedReelCarousels(service, now)
  return NextResponse.json({ failedStale, made, announced, rehanded: lost.length, huntsAdvanced: advanced, slideshowsScheduled, reelCarouselsReleased })
}

async function settlePlanOf(service: Awaited<ReturnType<typeof createServiceClient>>, reelId: string): Promise<void> {
  const { data } = await service.from('editorial_reels').select('plan_id').eq('id', reelId).maybeSingle()
  const planId = (data as { plan_id?: string } | null)?.plan_id
  if (planId) await notifyWhenVideosSettle(service, planId)
}
