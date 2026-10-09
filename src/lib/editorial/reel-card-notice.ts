/**
 * ENG-1032 — the morning card's "ready" notice waits for the day's videos.
 *
 * Videos are made during morning prep, before the card goes out (Andre, 5 Oct, ENG-1030), so a plan
 * with videos does not announce itself when it is written; whichever video finishes LAST sends the
 * notice. `daily_plans.card_notified_at` is claimed with a compare-and-set, so two videos finishing
 * together still send one notice. A video that never finishes is failed by the sweep after
 * {@link REEL_STALE_AFTER_MS}, which settles the plan and sends the notice then.
 *
 * ENG-1171 — on a morning whose videos are watched before they are chosen, the notice also waits for
 * that choice (the hunt). A hunt that chose nothing sends it itself, saying no video fit the brand.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

import { getHunt } from '@/lib/clip-reel/candidate-store'
import { STORY_GONE_REASON, listReelsForPlan } from '@/lib/clip-reel/reel-store'

import { notifyRoutine } from './notify'

export const REEL_STALE_AFTER_MS = 8 * 60_000

export type CardNoticeOutcome = 'sent' | 'waiting' | 'already_sent' | 'not_proposed'

export async function notifyWhenVideosSettle(service: SupabaseClient, planId: string, now = new Date()): Promise<CardNoticeOutcome> {
  const [reels, hunt] = await Promise.all([listReelsForPlan(service, planId), getHunt(service, planId)])
  if (hunt && hunt.stage !== 'done') return 'waiting'
  if (reels.some((reel) => reel.status === 'queued' || reel.status === 'making')) return 'waiting'

  const { data: planRow, error: planError } = await service
    .from('daily_plans')
    .select('id, routine_id, client_workspace_id, status, card_notified_at')
    .eq('id', planId)
    .maybeSingle()
  if (planError) throw new Error(`daily_plans read failed: ${planError.message}`)
  const plan = planRow as { id: string; routine_id: string; client_workspace_id: string; status: string; card_notified_at: string | null } | null
  if (!plan || plan.card_notified_at) return 'already_sent'
  // A paused or cancelled day is not announced as ready (review of ENG-1032).
  if (plan.status !== 'proposed') return 'not_proposed'

  // Everything the notice needs is read BEFORE the claim, so a failed read leaves the plan unclaimed
  // for the sweep to try again — never claimed and silent.
  const [{ data: routine, error: routineError }, { count, error: countError }] = await Promise.all([
    service.from('editorial_routines').select('owner_user_id').eq('id', plan.routine_id).maybeSingle(),
    service
      .from('daily_plan_items')
      .select('id', { count: 'exact', head: true })
      .eq('plan_id', plan.id)
      .eq('kind', 'pick')
      .neq('execution_status', 'cancelled'),
  ])
  if (routineError || countError || !routine) throw new Error('the routine or its picks could not be read for the card notice')

  const { data: claimed } = await service
    .from('daily_plans')
    .update({ card_notified_at: now.toISOString() })
    .eq('id', planId)
    .eq('status', 'proposed')
    .is('card_notified_at', null)
    .select('id')
    .maybeSingle()
  if (!claimed) return 'already_sent'

  // A video skipped because its story was dropped or cancelled is not a failure the client should hear about.
  const counted = reels.filter((reel) => !(reel.status === 'skipped' && reel.error === STORY_GONE_REASON))
  const ready = counted.filter((reel) => reel.status === 'ready').length
  const notReady = counted.length - ready
  let sent = false
  try {
    sent = await notifyRoutine(service, {
      ownerUserId: (routine as { owner_user_id: string }).owner_user_id,
      type: 'morning_card_ready',
      title: `Today's plan is ready — ${count ?? 0} to approve`,
      message: ready > 0
        ? `${ready} video${ready === 1 ? ' is' : 's are'} ready to watch. A video posts only after you approve the finished video.`
          + (notReady > 0 ? ` ${notReady} could not be made; the card says why.` : '')
        : counted.length === 0 && hunt?.outcome?.note
          ? hunt.outcome.note
          : 'The videos for today could not be made; the card says why.',
      href: `/w/${plan.client_workspace_id}/today`,
      planId: plan.id,
    })
  } finally {
    // `notifyRoutine` reports a failed write as false (it never throws). Released so the next sweep
    // sends it: a claimed-but-unsent notice is a card nobody hears about.
    if (!sent) await service.from('daily_plans').update({ card_notified_at: null }).eq('id', planId)
  }
  if (!sent) throw new Error('the card notice could not be written')
  return 'sent'
}

/**
 * The sweep's safety net: every proposed plan from the last day that has videos and was never
 * announced is checked again, so a notice lost to one failed call is sent on the next minute.
 */
export async function notifyUnannouncedVideoPlans(service: SupabaseClient, now = new Date()): Promise<number> {
  const since = new Date(now.getTime() - 24 * 3_600_000).toISOString()
  const { data: reels, error } = await service
    .from('editorial_reels')
    .select('plan_id')
    // ENG-1181 — a chat reel has no plan (and no card).
    .eq('origin', 'morning')
    .gte('created_at', since)
    .limit(500)
  if (error) throw new Error(`editorial_reels read failed: ${error.message}`)
  // ENG-1171 — a hunt that chose nothing has no reel to find its plan by.
  const { data: hunts, error: huntsError } = await service
    .from('editorial_video_hunts')
    .select('plan_id')
    .eq('stage', 'done')
    .gte('created_at', since)
    .limit(500)
  if (huntsError) throw new Error(`editorial_video_hunts read failed: ${huntsError.message}`)
  const planIds = [...new Set([...((reels ?? []) as Array<{ plan_id: string }>), ...((hunts ?? []) as Array<{ plan_id: string }>)].map((row) => row.plan_id))]
  if (planIds.length === 0) return 0
  const { data: plans, error: plansError } = await service
    .from('daily_plans')
    .select('id')
    .in('id', planIds)
    .eq('status', 'proposed')
    .is('card_notified_at', null)
  if (plansError) throw new Error(`daily_plans read failed: ${plansError.message}`)
  let sent = 0
  for (const plan of (plans ?? []) as Array<{ id: string }>) {
    const outcome = await notifyWhenVideosSettle(service, plan.id, now).catch((err: unknown) => {
      console.error('[reel-card-notice] notice failed; the next sweep tries again', { planId: plan.id, error: (err as Error).message })
      return 'waiting' as const
    })
    if (outcome === 'sent') sent += 1
  }
  return sent
}
