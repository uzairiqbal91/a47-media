import { NextResponse, after } from 'next/server'
import { z } from 'zod'

import { PREPARE_BUDGET_MS, freeMontageClips, prepareReel } from '@/lib/clip-reel/prepare-reel'
import { dispatchCandidateVets } from '@/lib/clip-reel/reel-dispatch'
import { REEL_COLUMNS, type EditorialReelRow } from '@/lib/clip-reel/reel-store'
import { vetCandidate } from '@/lib/clip-reel/vet-candidate'
import { REEL_STALE_AFTER_MS, notifyUnannouncedVideoPlans, notifyWhenVideosSettle } from '@/lib/editorial/reel-card-notice'
import { OUT_OF_TIME_REASON, advanceVideoHunt, deleteKeptSource } from '@/lib/editorial/video-hunt'
import { createServiceClient } from '@/lib/supabase/service'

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
export const maxDuration = 300

/** A watch slot moves its hunt on itself only if the watch ended before this; else the sweep does. */
const ADVANCE_IN_SLOT_BEFORE_MS = 200_000
/** The sweep starts another video only while this much of its slot is left. */
const SWEEP_START_BUDGET_MS = 150_000
/** A queued video the hand-off has had this long to start is the sweep's to make. */
const QUEUED_GRACE_MS = 2 * 60_000

function authorized(request: Request): boolean {
  const secret = process.env.CRON_SECRET
  return Boolean(secret) && request.headers.get('authorization') === `Bearer ${secret}`
}

const bodySchema = z.union([
  z.object({ reelId: z.string().uuid() }),
  z.object({ candidateId: z.string().uuid() }),
  z.object({ huntPlanId: z.string().uuid() }),
])

export async function POST(request: Request) {
  if (!authorized(request)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const parsed = bodySchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'reelId, candidateId or huntPlanId required' }, { status: 400 })

  const service = await createServiceClient()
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
    .select('id, plan_id, cost_refs, edit, content_output_id, candidate_id, montage_candidate_ids')
    // ENG-1181 — chat reels are made and looked after by chat (B1), never by the morning sweep.
    .eq('origin', 'morning')
    .eq('status', 'making')
    .lt('claimed_at', new Date(now.getTime() - REEL_STALE_AFTER_MS).toISOString())
    .limit(20)
  const touchedPlans = new Set<string>()
  let failedStale = 0
  for (const row of (staleRows ?? []) as Array<{ id: string; plan_id: string; cost_refs: unknown; edit: unknown; content_output_id: string | null; candidate_id: string | null; montage_candidate_ids: string[] | null }>) {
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
    .select('plan_id')
    .neq('stage', 'done')
    .order('created_at', { ascending: true })
    .limit(50)
  // Every open hunt is looked at: one whose last watch died before moving it on would otherwise wait
  // for its deadline. `advanceVideoHunt` answers "still waiting" with two reads.
  for (const hunt of (openHunts ?? []) as Array<{ plan_id: string }>) huntPlans.add(hunt.plan_id)
  let advanced = 0
  for (const planId of huntPlans) {
    if (Date.now() - started > SWEEP_START_BUDGET_MS) break
    const outcome = await advanceVideoHunt(service, planId, new Date()).catch((error: unknown) => {
      console.error('[editorial-reels] hunt advance failed; next minute tries again', { planId, error: (error as Error).message })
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
  return NextResponse.json({ failedStale, made, announced, rehanded: lost.length, huntsAdvanced: advanced })
}

async function settlePlanOf(service: Awaited<ReturnType<typeof createServiceClient>>, reelId: string): Promise<void> {
  const { data } = await service.from('editorial_reels').select('plan_id').eq('id', reelId).maybeSingle()
  const planId = (data as { plan_id?: string } | null)?.plan_id
  if (planId) await notifyWhenVideosSettle(service, planId)
}
