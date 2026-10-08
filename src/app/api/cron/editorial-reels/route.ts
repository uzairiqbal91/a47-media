import { NextResponse, after } from 'next/server'
import { z } from 'zod'

import { PREPARE_BUDGET_MS, prepareReel } from '@/lib/clip-reel/prepare-reel'
import { REEL_COLUMNS, type EditorialReelRow } from '@/lib/clip-reel/reel-store'
import { REEL_STALE_AFTER_MS, notifyUnannouncedVideoPlans, notifyWhenVideosSettle } from '@/lib/editorial/reel-card-notice'
import { createServiceClient } from '@/lib/supabase/service'

/**
 * ENG-1032 — make the morning's videos, one per request, each in its own 5-minute slot.
 *
 *   POST { reelId }  the morning run's hand-off: answers 202 at once, makes that ONE video after.
 *   GET              the per-minute sweep (Vercel cron, production): fails a video stuck making
 *                    for over 8 minutes, then makes queued videos whose hand-off was lost, oldest
 *                    first, until the slot's budget is spent.
 *
 * After each video, the plan's "card ready" notice is sent once every video of the plan has
 * settled (`notifyWhenVideosSettle`). Both verbs are CRON_SECRET only: this spends money.
 */
export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 300

/** The sweep starts another video only while this much of its slot is left. */
const SWEEP_START_BUDGET_MS = 150_000
/** A queued video the hand-off has had this long to start is the sweep's to make. */
const QUEUED_GRACE_MS = 2 * 60_000

function authorized(request: Request): boolean {
  const secret = process.env.CRON_SECRET
  return Boolean(secret) && request.headers.get('authorization') === `Bearer ${secret}`
}

const bodySchema = z.object({ reelId: z.string().uuid() })

export async function POST(request: Request) {
  if (!authorized(request)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const parsed = bodySchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'reelId required' }, { status: 400 })

  const service = await createServiceClient()
  after(async () => {
    try {
      const outcome = await prepareReel(service, parsed.data.reelId)
      if (outcome.status !== 'not_claimed') await settlePlanOf(service, parsed.data.reelId)
    } catch (error) {
      console.error('[editorial-reels] prepare threw', { reelId: parsed.data.reelId, error: (error as Error).message })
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
    .select('id, plan_id, cost_refs, edit, content_output_id')
    .eq('status', 'making')
    .lt('claimed_at', new Date(now.getTime() - REEL_STALE_AFTER_MS).toISOString())
    .limit(20)
  const touchedPlans = new Set<string>()
  let failedStale = 0
  for (const row of (staleRows ?? []) as Array<{ id: string; plan_id: string; cost_refs: unknown; edit: unknown; content_output_id: string | null }>) {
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
    }
  }

  // 2 — queued videos whose hand-off was lost, oldest first, while the slot has room.
  const { data: queued } = await service
    .from('editorial_reels')
    .select(REEL_COLUMNS)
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
  return NextResponse.json({ failedStale, made, announced })
}

async function settlePlanOf(service: Awaited<ReturnType<typeof createServiceClient>>, reelId: string): Promise<void> {
  const { data } = await service.from('editorial_reels').select('plan_id').eq('id', reelId).maybeSingle()
  const planId = (data as { plan_id?: string } | null)?.plan_id
  if (planId) await notifyWhenVideosSettle(service, planId)
}
