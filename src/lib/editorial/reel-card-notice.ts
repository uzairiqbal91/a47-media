/**
 * ENG-1032 — the morning card's "ready" notice waits for the day's videos.
 *
 * Videos are made during morning prep, before the card goes out (Andre, 5 Oct, ENG-1030), so a plan
 * with videos does not announce itself when it is written; whichever video finishes LAST sends the
 * notice. `daily_plans.card_notified_at` is claimed with a compare-and-set, so two videos finishing
 * together still send one notice. A video that never finishes is failed by the sweep after
 * {@link REEL_STALE_AFTER_MS}, which settles the plan and sends the notice then.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

import { listReelsForPlan } from '@/lib/clip-reel/reel-store'

import { notifyRoutine } from './notify'

export const REEL_STALE_AFTER_MS = 8 * 60_000

export async function notifyWhenVideosSettle(service: SupabaseClient, planId: string, now = new Date()): Promise<'sent' | 'waiting' | 'already_sent'> {
  const reels = await listReelsForPlan(service, planId)
  if (reels.some((reel) => reel.status === 'queued' || reel.status === 'making')) return 'waiting'

  const { data: claimed } = await service
    .from('daily_plans')
    .update({ card_notified_at: now.toISOString() })
    .eq('id', planId)
    .is('card_notified_at', null)
    .select('id, routine_id, client_workspace_id')
    .maybeSingle()
  if (!claimed) return 'already_sent'

  const plan = claimed as { id: string; routine_id: string; client_workspace_id: string }
  const [{ data: routine }, { count }] = await Promise.all([
    service.from('editorial_routines').select('*').eq('id', plan.routine_id).maybeSingle(),
    service.from('daily_plan_items').select('id', { count: 'exact', head: true }).eq('plan_id', plan.id).eq('kind', 'pick'),
  ])
  if (!routine) return 'already_sent'
  const ready = reels.filter((reel) => reel.status === 'ready').length
  const notReady = reels.length - ready
  await notifyRoutine(service, {
    ownerUserId: (routine as { owner_user_id: string }).owner_user_id,
    type: 'morning_card_ready',
    title: `Today's plan is ready — ${count ?? 0} to approve`,
    message: ready > 0
      ? `${ready} video${ready === 1 ? ' is' : 's are'} ready to watch. A video posts only after you approve the finished video.`
        + (notReady > 0 ? ` ${notReady} could not be made; the card says why.` : '')
      : 'The videos for today could not be made; the card says why.',
    href: `/w/${plan.client_workspace_id}/today`,
    planId: plan.id,
  })
  return 'sent'
}
