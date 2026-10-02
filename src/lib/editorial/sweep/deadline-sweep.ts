import { ITEM_COLUMNS, PLAN_COLUMNS, confirmPlan, type ConfirmPlanResult } from '@/lib/editorial/plan-store'
import { notifyRoutine } from '@/lib/editorial/notify'
import { HELD_REASONS, resolveDeadlineSilenceAction } from '@/lib/editorial/types'
import type { DailyPlanItemRow, DailyPlanRow, EditorialRoutineRow } from '@/types/database'

import { sliceSpent, type SweepContext } from './sweep-context'
import { confirmedBySilenceMessage, heldForNoApprovalMessage, heldLine, heldMessage } from './sweep-copy'

/**
 * ENG-537 (ENG-529 U6) — the 11:00 deadline sweep: silence confirms the day.
 *
 * ─────────────────────────────────────────────────────────────────────────────────────────────────
 * WHAT THIS REVERSES, AND THE NARROWING
 * ─────────────────────────────────────────────────────────────────────────────────────────────────
 *
 * On 2026-08-08 the product decided A HUMAN ALWAYS APPROVES, the unattended approver was DELETED,
 * and `src/lib/agent/__tests__/auto-approve-removed.test.ts` was written to keep it deleted. That
 * test is untouched and still passing, and it should be: what it forbids is the agent CLEARING ITS
 * OWN GATE — `determineReviewStatus` read a score the agent produced and wrote the exact
 * `review_status` value `blockedByApprovalGate` clears on, with no person anywhere in the loop.
 *
 * D5 (Andre, 2026-09-04, reconfirmed 2026-09-05) reverses the PRODUCT rule on a 2.5-hour clock:
 * silence at the deadline means yes. The reversal is defensible only because of what is different
 * here, and all three differences are mechanical rather than promised:
 *
 *   1. THE APPROVAL IS STAMPED FROM A RECORDED DECISION ON THE PLAN ROW, NEVER BY THE AGENT.
 *      The plan is proposed at 08:30 and shown to the client for two and a half hours; the row
 *      records `confirmation_kind` (`human` | `silence`), `confirmed_by`, `confirmed_at`, and
 *      `auto_approved` per item. Nothing the model produced is an input to that decision, and the
 *      two kinds stay distinguishable in the database forever — which is the measurement §7 asks
 *      for and the thing a "the agent approved it" implementation could never provide.
 *
 *   2. THE NARROWING HOLDS. A risk-flagged pick NOBODY TOUCHED is HELD rather than published;
 *      silence may queue no more than the routine's `silence_cap`; a paused routine confirms
 *      nothing at all. Those rules are `decideConfirmation` in `plan-store.ts` — a pure
 *      function the card renders its "if you do nothing" preview from, so what the client is
 *      promised and what happens are the same code.
 *
 *   3. IT IS NOT AN APPROVAL OF QUALITY. Confirmation locks WHICH STORIES run. Every gate that
 *      judges the PIECE — the carousel QA gate, the source-provenance gate, the claim check, and a
 *      regulated client's independent compliance approver — runs afterwards, untouched, in
 *      `publishContentOutputHeadless`. A regulated piece is HELD, not published, and the client is
 *      told it is waiting for its approver.
 *
 * ─────────────────────────────────────────────────────────────────────────────────────────────────
 *
 * ── What this file adds on top of `confirmPlan` ──
 * Almost nothing, deliberately. `confirmPlan` already owns the CAS, the rules and the audit trail;
 * a sweep that re-implemented any of it would be a second answer to "what does silence do". This
 * file finds the plans whose hour has come, calls it, and TELLS THE CLIENT — which is the half
 * `confirmPlan` cannot do, because a store that notified would notify on the human path too.
 */

/** How many plans one tick will confirm. Far above any real day; a bound, not a target. */
const MAX_PLANS_PER_TICK = 50

/** How many stranded `pending` items one tick looks at when hunting for a half-finished confirm. */
const MAX_PENDING_ITEMS_SCANNED = 500

export interface DeadlineSweepSummary {
  /** Plans past their deadline whose routine is still active. */
  due: number
  confirmed: number
  /** Confirmations that finished an EARLIER one which died between the plan flip and its items. */
  repaired: number
  queued: number
  held: number
  /** Plans past their deadline whose routine is paused, archived, or on an archived workspace. */
  skipped: number
  failed: number
}

const EMPTY: DeadlineSweepSummary = {
  due: 0,
  confirmed: 0,
  repaired: 0,
  queued: 0,
  held: 0,
  skipped: 0,
  failed: 0,
}

export async function runDeadlineSweep(ctx: SweepContext): Promise<DeadlineSweepSummary> {
  const summary = { ...EMPTY }

  for (const plan of await readPlansPastDeadline(ctx)) {
    if (sliceSpent(ctx, 'deadline')) break
    const routine = ctx.routines.get(plan.routine_id)
    if (!routine) {
      // Paused, archived, or the workspace is archived. A paused routine's card stays `proposed`
      // and says so; the pause route already cancelled today's items. Silence must NOT confirm it —
      // that distinction between "I'm away" and "I didn't look" is §7's first cheap protection.
      summary.skipped += 1
      continue
    }
    summary.due += 1
    await confirmOne(ctx, plan, routine, summary, 'silence')
  }

  await repairHalfConfirmedPlans(ctx, summary)
  return summary
}

/** Plans whose deadline has passed and that are still waiting for an answer. */
async function readPlansPastDeadline(ctx: SweepContext): Promise<DailyPlanRow[]> {
  const { data, error } = await ctx.service
    .from('daily_plans')
    .select(PLAN_COLUMNS)
    .eq('status', 'proposed')
    .lte('deadline_at', ctx.now.toISOString())
    .order('deadline_at', { ascending: true })
    .limit(MAX_PLANS_PER_TICK)

  if (error) throw new Error(`daily_plans deadline read failed: ${error.message}`)
  return (data ?? []) as unknown as DailyPlanRow[]
}

/**
 * Finish a confirmation that died between the plan flip and its item writes.
 *
 * ── Why this pass exists ──
 * `confirmPlan` flips the plan and then settles the items. A crash between the two leaves a
 * CONFIRMED plan whose picks are still `pending`: decided, and going nowhere. The plan CAS refuses
 * that plan on a second attempt, so without this pass nothing would ever finish it and the day
 * would simply never happen — with the card showing "confirmed".
 *
 * ── Why it hunts items rather than plans ──
 * "A confirmed plan with a pending executable item" is not a predicate PostgREST can express on the
 * plans table. The items ARE the evidence, so the scan starts there: `pending` executable items are
 * a small set (they exist only for plans nobody has confirmed yet), and the plans behind them are
 * then filtered to `confirmed`.
 *
 * `confirmPlan` uses the plan's OWN stored `confirmation_kind` for a repair, never the caller's, so
 * a human confirmation that crashed is finished by the human's rules and not by silence's.
 */
async function repairHalfConfirmedPlans(
  ctx: SweepContext,
  summary: DeadlineSweepSummary,
): Promise<void> {
  if (sliceSpent(ctx, 'deadline')) return

  const { data, error } = await ctx.service
    .from('daily_plan_items')
    .select(ITEM_COLUMNS)
    .eq('execution_status', 'pending')
    .in('kind', ['pick', 'backup'])
    .order('created_at', { ascending: true })
    .limit(MAX_PENDING_ITEMS_SCANNED)

  if (error) throw new Error(`daily_plan_items stranded read failed: ${error.message}`)
  const items = (data ?? []) as unknown as DailyPlanItemRow[]
  if (items.length === 0) return

  const planIds = [...new Set(items.map((item) => item.plan_id))]
  const { data: planRows, error: planError } = await ctx.service
    .from('daily_plans')
    .select(PLAN_COLUMNS)
    .in('id', planIds)
    .eq('status', 'confirmed')

  if (planError) throw new Error(`daily_plans repair read failed: ${planError.message}`)

  for (const plan of (planRows ?? []) as unknown as DailyPlanRow[]) {
    if (sliceSpent(ctx, 'deadline')) return
    const routine = ctx.routines.get(plan.routine_id)
    if (!routine) {
      summary.skipped += 1
      continue
    }
    await confirmOne(ctx, plan, routine, summary, 'repair')
  }
}

/**
 * One plan: confirm it, count it, tell the client.
 *
 * `kind` is `silence` for a plan past its deadline and `repair` for a half-finished one. The repair
 * still passes `kind: 'silence'` to `confirmPlan` — which ignores it and uses the plan's own stored
 * kind — because the caller cannot know whether the crashed confirmation was a human's.
 */
async function confirmOne(
  ctx: SweepContext,
  plan: DailyPlanRow,
  routine: EditorialRoutineRow,
  summary: DeadlineSweepSummary,
  mode: 'silence' | 'repair',
): Promise<void> {
  let result: ConfirmPlanResult
  try {
    result = await confirmPlan(ctx.service, {
      planId: plan.id,
      kind: 'silence',
      silenceCap: routine.silence_cap,
      silenceAction: resolveDeadlineSilenceAction(routine.deadline_silence_action),
    })
  } catch (error) {
    summary.failed += 1
    const message = error instanceof Error ? error.message : 'unknown error'
    console.error('[editorial-sweep] deadline confirm failed', { planId: plan.id, error: message })
    await ctx.ledger.note(ledgerKey(plan, routine), `${mode}_failed`, { failed: true })
    return
  }

  if (!result.confirmed) {
    // A client tapped Confirm in the same second, or another tick got there first. Both are "this
    // write did not happen", and neither is an error: the day IS confirmed, by someone else.
    summary.skipped += 1
    return
  }

  if (result.repaired) summary.repaired += 1
  else summary.confirmed += 1
  summary.queued += result.queued.length
  summary.held += result.held.length

  const key = ledgerKey(plan, routine)
  await ctx.ledger.note(key, result.repaired ? 'repaired' : 'confirmed')
  for (let i = 0; i < result.queued.length; i += 1) await ctx.ledger.note(key, 'queued')
  for (let i = 0; i < result.held.length; i += 1) await ctx.ledger.note(key, 'held')

  await notifyOutcome(ctx, plan, routine, result)
}

function ledgerKey(plan: DailyPlanRow, routine: EditorialRoutineRow) {
  return {
    routineId: routine.id,
    workspaceId: plan.client_workspace_id,
    planId: plan.id,
    kind: 'deadline_sweep' as const,
  }
}

/**
 * Tell the client what the deadline did.
 *
 * TWO notifications, not one, and only when there is something to say:
 *
 *   * `morning_card_confirmed` — the day went ahead. A repair sends it only when it actually
 *     finished work, because that is exactly the case where the first announcement was missing or
 *     understated; a repair that changed nothing stays quiet rather than announcing the day twice.
 *   * `morning_card_held` — the pieces that did NOT go, each with the reason in plain words. This
 *     is the notification D5 is bought with: a client who never opened the card must still be able
 *     to see, from the bell alone, that something was flagged and stopped.
 */
async function notifyOutcome(
  ctx: SweepContext,
  plan: DailyPlanRow,
  routine: EditorialRoutineRow,
  result: Extract<ConfirmPlanResult, { confirmed: true }>,
): Promise<void> {
  const href = `/w/${plan.client_workspace_id}/today`
  const touched = result.queued.length + result.held.length
  if (touched === 0) return

  // ENG-1007 — read off what the confirmation DID, not the routine's setting: a repair finishes an
  // earlier run, and the held rows are the record of which rule that run applied.
  const heldForNoApproval = result.held.filter((item) => item.held_reason === HELD_REASONS.noApproval).length
  const nothingApproved = heldForNoApproval > 0 && result.queued.length === 0

  await notifyRoutine(ctx.service, {
    ownerUserId: routine.owner_user_id,
    type: 'morning_card_confirmed',
    title: nothingApproved
      ? "Today's plan was not posted"
      : result.repaired
        ? "Today's plan is running"
        : "Today's plan went ahead",
    message: nothingApproved
      ? heldForNoApprovalMessage({ deadlineTime: routine.deadline_time, held: result.held.length })
      : confirmedBySilenceMessage({
          deadlineTime: routine.deadline_time,
          queued: result.queued.length,
          held: result.held.length,
        }),
    href,
    planId: plan.id,
  })

  if (result.held.length === 0) return

  await notifyRoutine(ctx.service, {
    ownerUserId: routine.owner_user_id,
    type: 'morning_card_held',
    title: result.held.length === 1 ? 'One piece is waiting for you' : 'Some pieces are waiting for you',
    message: heldMessage(result.held.map((item) => heldLine(item.headline, item.held_reason))),
    href,
    planId: plan.id,
  })
}
