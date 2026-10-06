import { PLAN_COLUMNS, effectivePicksFromItems, getPlanWithItems, recordEvent } from '@/lib/editorial/plan-store'
import type { DailyPlanItemRow, DailyPlanRow } from '@/types/database'

import { sliceSpent, type SweepContext } from './sweep-context'

/**
 * ENG-534 (ENG-529 U4) — move a day's plan from `confirmed` to `executing` to `completed`.
 *
 * ── Why the plan's status is DERIVED and never stamped by whoever moved an item ──
 * Six pieces of work touch a plan's items — the confirmation, the execution dispatch, the settlement
 * watch, the publish dispatch, the publish settlement and the pause route — and any of them can be
 * the one that makes the last item terminal. If each stamped the plan itself, the plan's status
 * would be whichever writer happened to run last, and a crash in the middle would leave a finished
 * day saying `executing` forever. Deriving it from the items in one place means the answer is the
 * same however the day got there.
 *
 * ── `held` counts as finished ──
 * A held piece is waiting for a PERSON, not for this system. Treating it as in-flight would keep a
 * plan `executing` until someone acted on it — which could be never — and the weekly review would
 * count the day as unfinished when what actually happened is that we correctly stopped and asked.
 */

const MAX_PLANS_SCANNED = 200

/** Nothing further will happen to a piece in one of these without a person. */
const TERMINAL_ITEM_STATES: readonly DailyPlanItemRow['execution_status'][] = Object.freeze([
  'published',
  'failed',
  'cancelled',
  'held',
])

/** The system is actively carrying the piece. */
const IN_FLIGHT_ITEM_STATES: readonly DailyPlanItemRow['execution_status'][] = Object.freeze([
  'making',
  'made',
  'scheduled',
  'publishing',
])

export interface PlanCompletionSummary {
  considered: number
  completed: number
  executing: number
  unchanged: number
}

export async function runPlanCompletion(ctx: SweepContext): Promise<PlanCompletionSummary> {
  const summary: PlanCompletionSummary = { considered: 0, completed: 0, executing: 0, unchanged: 0 }

  const { data, error } = await ctx.service
    .from('daily_plans')
    .select(PLAN_COLUMNS)
    .in('status', ['confirmed', 'executing'])
    .order('plan_date', { ascending: true })
    .limit(MAX_PLANS_SCANNED)

  if (error) throw new Error(`daily_plans completion read failed: ${error.message}`)

  for (const plan of (data ?? []) as unknown as DailyPlanRow[]) {
    if (sliceSpent(ctx, 'completion')) break
    if (!ctx.routines.get(plan.routine_id)) {
      // Paused or archived. `cancelUnexecutedItems` already gave the plan its own terminal status;
      // deriving one here would overwrite the reason that explains what happened to it.
      summary.unchanged += 1
      continue
    }
    summary.considered += 1

    const loaded = await getPlanWithItems(ctx.service, { planId: plan.id })
    if (!loaded) {
      summary.unchanged += 1
      continue
    }

    const target = deriveStatus(loaded.items)
    if (!target || target === plan.status) {
      summary.unchanged += 1
      continue
    }

    const patch: Record<string, unknown> = { status: target }
    if (target === 'completed') patch.completed_at = ctx.now.toISOString()

    const { data: updated, error: writeError } = await ctx.service
      .from('daily_plans')
      .update(patch)
      // CAS on the two statuses this function is allowed to move FROM. A plan cancelled by a pause
      // in the same second must not be dragged back into `executing`.
      .in('status', ['confirmed', 'executing'])
      .eq('id', plan.id)
      .select(PLAN_COLUMNS)
      .maybeSingle()

    if (writeError) throw new Error(`daily_plans status write failed: ${writeError.message}`)
    if (!updated) {
      summary.unchanged += 1
      continue
    }

    if (target === 'completed') {
      summary.completed += 1
      await recordEvent(ctx.service, {
        planId: plan.id,
        workspaceId: plan.client_workspace_id,
        eventType: 'completed',
        actorKind: 'system',
        payload: summarise(loaded.items),
      })
    } else {
      summary.executing += 1
    }
  }

  return summary
}

/**
 * What this plan's status should be, from its items alone.
 *
 * `null` means "leave it": every effective piece is still `queued` or `pending`, so the day is
 * confirmed and waiting for its first dispatch, which is exactly what `confirmed` says.
 */
export function deriveStatus(items: readonly DailyPlanItemRow[]): 'completed' | 'executing' | null {
  const effective = effectivePicksFromItems(items)
  // A day whose picks were all dropped is finished the moment it is confirmed. There is nothing to
  // make and nothing to wait for, and leaving it `confirmed` would keep it on the "still running"
  // list of every report that reads this table.
  if (effective.length === 0) return 'completed'

  if (effective.every((item) => TERMINAL_ITEM_STATES.includes(item.execution_status) || waitsForAPerson(item))) {
    return 'completed'
  }
  if (effective.some((item) => IN_FLIGHT_ITEM_STATES.includes(item.execution_status) && !waitsForAPerson(item))) {
    return 'executing'
  }
  return null
}

/**
 * A piece made with no posting time: no sweep will ever publish it (`slot_at <= now` matches no
 * null), so it waits in the Content Library for a person — a refreshed story approved after the
 * day's last slot (ENG-1072, Andre 6 Oct), or a pick past the routine's last slot. Nothing further
 * happens to it without a person, exactly like `held`.
 */
function waitsForAPerson(item: Pick<DailyPlanItemRow, 'execution_status' | 'slot_at'>): boolean {
  return item.execution_status === 'made' && !item.slot_at
}

function summarise(items: readonly DailyPlanItemRow[]): Record<string, number> {
  const counts: Record<string, number> = {}
  for (const item of effectivePicksFromItems(items)) {
    counts[item.execution_status] = (counts[item.execution_status] ?? 0) + 1
  }
  return counts
}
