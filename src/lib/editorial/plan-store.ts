import type { SupabaseClient } from '@supabase/supabase-js'

import { isUniqueViolation } from '@/lib/supabase/pg-errors'
import type { DailyPlanItemRow, DailyPlanRow, EditorialRoutineRow } from '@/types/database'

import { getRoutineForWorkspace } from './routine-store'
import { localDateFor, resolveRoutineTimezone, slotAtFor } from './time'
import {
  HELD_REASONS,
  IN_FLIGHT_EXECUTION_STATUSES,
  TERMINAL_PLAN_STATUSES,
  UNCANCELLABLE_EXECUTION_STATUSES,
  needsFinishedVideoApproval,
  type ConfirmationKind,
  type DeadlineSilenceAction,
  type EventActorKind,
  type HeldReason,
  type ItemDecision,
  type ItemExecutionStatus,
  type PlanContext,
  type PlanEventPayload,
  type PlanEventType,
  type PlanItemDraft,
  type PlanStatus,
} from './types'

/**
 * ENG-531 (ENG-529 U1) — the daily plan row and its whole lifecycle.
 *
 * ── The one rule this file exists to keep ──
 * The lifecycle must be readable FROM THE ROW ALONE. A plan whose state is inferred from an agent
 * task's status is wrong the first time a run dies, and the morning run, the card and the execution
 * sweep are three separate pieces of work that never share a process. So every transition here is a
 * compare-and-set or an insert on a unique index — never a read, a decision, and then a write.
 *
 * ── Every write is on the SERVICE client ──
 * These tables are `REVOKE ALL … FROM anon, authenticated`; there is no RLS-dependent read to lean
 * on. Callers reauthorise the human actor before they get here. `actorUserId` in this file is
 * ATTRIBUTION — it is recorded, never trusted as permission.
 *
 * ── What confirmation means ──
 * §6a collision 1: "A HUMAN ALWAYS APPROVES" was a product decision and its implementation was
 * deleted with a test pinning the absence. D5 reverses it on a 2.5-hour clock. {@link confirmPlan}
 * is where that reversal lives, and it carries the two narrowings §7 bought it with: a risk-flagged
 * piece NOBODY LOOKED AT is HELD rather than published, and silence may publish no more than
 * `silence_cap` pieces. Both are visible afterwards, because `auto_approved` is written on the row.
 *
 * The rules themselves are {@link decideConfirmation}, a pure function, so the card can show
 * "if you do nothing by 11:00, N go out and M are held" from the same code that will later do it.
 */

/**
 * Every `daily_plans` column, spelled out and EXPORTED (ENG-534).
 *
 * The sweeps read plans in bulk by id, which this file has no read for, and a second column list in
 * another module is how a projection type and the row it describes drift apart. `select('*')` would
 * do the same job badly: it silently starts returning whatever a later migration adds.
 */
export const PLAN_COLUMNS = `
  id, routine_id, client_workspace_id, plan_date, timezone, status, attempt,
  thin_day, thin_day_reason, confirmation_kind, confirmed_by, confirmed_at,
  deadline_at, proposed_at, completed_at, context, failure_reason,
  refreshing_since, created_at, updated_at
`

/** Every `daily_plan_items` column. Exported for the same reason as {@link PLAN_COLUMNS}. */
export const ITEM_COLUMNS = `
  id, plan_id, client_workspace_id, kind, position, headline, angle, bucket, format,
  slide_count, slot_time, slot_at, sources, reason, scores, risk_flag, risk_note, material,
  rejection_gate, rejection_reason, decision, swapped_with_item_id, swapped_from_item_id,
  decided_by, decided_at, auto_approved, execution_status, held_reason,
  content_output_id, agent_task_id, format_delivered, made_at, publish_scheduled_at,
  published_at, post_id, published_url, failure_reason, video_approved_at, video_approved_by,
  approval_taken_back_at, approval_taken_back_by, created_at, updated_at
`

/** A morning run may claim the same day at most three times before the day is given up on. */
export const MAX_PLAN_ATTEMPTS = 3

/** The kinds that can ever be executed. Rejections and parked stories never enter the pipeline. */
const EXECUTABLE_KINDS: readonly DailyPlanItemRow['kind'][] = Object.freeze(['pick', 'backup'])

/** PostgREST's `not.in` wire form, built from a constant so a list cannot drift out of a predicate. */
function notInList(values: readonly string[]): string {
  return `(${values.map((value) => `"${value}"`).join(',')})`
}

export interface PlanWithItems {
  plan: DailyPlanRow
  items: DailyPlanItemRow[]
}

// ─── The claim ───────────────────────────────────────────────────────────────────────────────────

export type ClaimPlanResult =
  | { claimed: true; plan: DailyPlanRow; reclaimed: boolean }
  /** Someone already claimed this routine-day, or it is out of attempts. Do not touch it. */
  | { claimed: false; existing: DailyPlanRow }

/**
 * Claim a routine's day, or discover that it is already claimed.
 *
 * INSERT FIRST. `(routine_id, plan_date)` UNIQUE is the guard, and a `23505` means "already
 * claimed", exactly as `guideline_regen_runs`' one-running index works. Asking "does today's plan
 * exist?" and then inserting is the bug this shape exists to prevent: Vercel crons are UTC and are
 * not serialised, so two sweeps inside one minute is a normal event and both would read "no" and
 * both would write.
 *
 * ── The reclaim ──
 * That UNIQUE has a second consequence nobody wants: a morning run that CRASHED leaves a `failed`
 * plan, and the day can then never be attempted again — the failure is permanent because the claim
 * is permanent. So a `failed` plan that never got as far as proposing (`proposed_at IS NULL`, i.e.
 * no card was ever shown and no decision was ever recorded against it) is RECLAIMED: CAS back to
 * `planning` with `attempt + 1`, up to {@link MAX_PLAN_ATTEMPTS}. A plan that did propose is never
 * reclaimed, because its items carry decisions and re-running the morning would overwrite them.
 *
 * ── The timezone written on the row ──
 * The RESOLVED zone, never the raw column. A routine carrying a typo would otherwise stamp that
 * typo onto the plan, and every later reader would fall back to UTC independently. When the
 * fallback fires, `context.timezone_requested` records what was asked for, so the day boundary the
 * run actually used is explainable afterwards rather than merely wrong.
 */
export async function claimPlanForDate(
  client: SupabaseClient,
  params: {
    routine: Pick<EditorialRoutineRow, 'id' | 'client_workspace_id' | 'timezone'>
    planDate: string
    deadlineAt: Date
  },
): Promise<ClaimPlanResult> {
  const { routine, planDate, deadlineAt } = params
  const zone = resolveRoutineTimezone(routine)

  const inserted = await client
    .from('daily_plans')
    .insert({
      routine_id: routine.id,
      client_workspace_id: routine.client_workspace_id,
      plan_date: planDate,
      // Copied onto the row, not read back through the routine: a client who changes timezone in
      // October must not retroactively move every past plan's day boundary.
      timezone: zone.timezone,
      deadline_at: deadlineAt.toISOString(),
      status: 'planning',
      attempt: 1,
      context: zone.fellBack ? { timezone_requested: zone.requested } : {},
    })
    .select(PLAN_COLUMNS)
    .single()

  if (!inserted.error) {
    return { claimed: true, plan: inserted.data as unknown as DailyPlanRow, reclaimed: false }
  }

  if (isUniqueViolation(inserted.error)) {
    const existing = await readPlanBy(client, { routineId: routine.id, planDate })
    // The row must exist — the 23505 is proof of it — but a delete in the same millisecond is not
    // impossible, and reporting "claimed by someone else" with no row to point at would strand the
    // caller. Retrying the insert is wrong here (it would race again); reporting the truth is not.
    if (!existing) {
      throw new Error(`daily_plans claim conflicted but no row found for ${routine.id}/${planDate}`)
    }

    const reclaimed = await reclaimFailedPlan(client, existing)
    if (reclaimed) return { claimed: true, plan: reclaimed, reclaimed: true }
    return { claimed: false, existing }
  }

  throw new Error(`daily_plans claim failed: ${inserted.error.message}`)
}

/** CAS a crashed morning run's plan back to `planning`. Returns null when it is not reclaimable. */
async function reclaimFailedPlan(
  client: SupabaseClient,
  existing: DailyPlanRow,
): Promise<DailyPlanRow | null> {
  if (existing.status !== 'failed') return null
  if (existing.proposed_at !== null) return null
  if (existing.attempt >= MAX_PLAN_ATTEMPTS) return null

  const { data, error } = await client
    .from('daily_plans')
    .update({
      status: 'planning',
      attempt: existing.attempt + 1,
      failure_reason: null,
      completed_at: null,
    })
    .eq('id', existing.id)
    .eq('status', 'failed')
    .is('proposed_at', null)
    .select(PLAN_COLUMNS)
    .maybeSingle()

  if (error) throw new Error(`daily_plans reclaim failed: ${error.message}`)
  return (data as DailyPlanRow | null) ?? null
}

// ─── Writing the proposal ────────────────────────────────────────────────────────────────────────

export interface ProposedPlanInput {
  picks: PlanItemDraft[]
  backups: PlanItemDraft[]
  rejected: PlanItemDraft[]
  parked: PlanItemDraft[]
  thinDay?: boolean
  thinDayReason?: string | null
  context?: PlanContext
}

export type WriteProposedPlanResult =
  | { written: true; plan: DailyPlanRow; items: DailyPlanItemRow[] }
  /** The plan was no longer `planning` — another writer got there, or the reaper failed it. */
  | { written: false; reason: 'not_planning' }

/**
 * Turn a claimed `planning` plan into the live card.
 *
 * ── Order matters, and it is items-first ──
 * The items are inserted while the plan is still `planning`, which renders nothing anywhere, and
 * the status flip to `proposed` is the LAST write. So the card becomes visible only once there is
 * something on it. The other order — flip, then insert — has a window in which a client opens a
 * proposal with no picks in it and is asked to approve it.
 *
 * If the flip then loses (the reaper failed the plan while we were writing), the items we inserted
 * are deleted again. Leaving them would mean a later retry stacked a second set of picks on the same
 * plan and the card showed each story twice.
 *
 * `slot_at` is resolved HERE, once, from the plan's own `plan_date` and `timezone`. The sweep
 * compares an instant and the card shows a local time; deriving one from the other at each site is
 * how they start disagreeing.
 */
export async function writeProposedPlan(
  client: SupabaseClient,
  planId: string,
  input: ProposedPlanInput,
): Promise<WriteProposedPlanResult> {
  const plan = await readPlanBy(client, { planId })
  if (!plan) throw new Error(`daily_plans ${planId} not found`)
  if (plan.status !== 'planning') return { written: false, reason: 'not_planning' }

  const rows = [
    ...input.picks.map((draft, index) => buildItemRow(plan, draft, 'pick', index + 1)),
    ...input.backups.map((draft, index) => buildItemRow(plan, draft, 'backup', index + 1)),
    ...input.rejected.map((draft, index) => buildItemRow(plan, draft, 'rejected', index + 1)),
    ...input.parked.map((draft, index) => buildItemRow(plan, draft, 'parked', index + 1)),
  ]

  let items: DailyPlanItemRow[] = []
  if (rows.length > 0) {
    const insert = await client.from('daily_plan_items').insert(rows).select(ITEM_COLUMNS)
    if (insert.error) throw new Error(`daily_plan_items insert failed: ${insert.error.message}`)
    items = (insert.data ?? []) as unknown as DailyPlanItemRow[]
  }

  const flipped = await client
    .from('daily_plans')
    .update({
      status: 'proposed',
      proposed_at: new Date().toISOString(),
      thin_day: input.thinDay ?? false,
      thin_day_reason: input.thinDayReason ?? null,
      // The claim may have written `timezone_requested` here; a run that carries its own context
      // merges onto whatever is stored rather than erasing that record.
      context: { ...((plan.context ?? {}) as Record<string, unknown>), ...(input.context ?? {}) },
    })
    .eq('id', planId)
    .eq('status', 'planning')
    .select(PLAN_COLUMNS)
    .maybeSingle()

  if (flipped.error) throw new Error(`daily_plans propose failed: ${flipped.error.message}`)

  if (!flipped.data) {
    if (items.length > 0) {
      const cleanup = await client.from('daily_plan_items').delete().in('id', items.map((i) => i.id))
      if (cleanup.error) {
        console.error('[plan-store] failed to clean up items after a lost propose', {
          planId,
          error: cleanup.error.message,
        })
      }
    }
    return { written: false, reason: 'not_planning' }
  }

  const proposed = flipped.data as unknown as DailyPlanRow
  await recordEvent(client, {
    planId,
    workspaceId: proposed.client_workspace_id,
    eventType: 'proposed',
    actorKind: 'system',
    payload: {
      picks: input.picks.length,
      backups: input.backups.length,
      rejected: input.rejected.length,
      parked: input.parked.length,
      thin_day: input.thinDay ?? false,
      attempt: proposed.attempt,
    },
  })

  return { written: true, plan: proposed, items }
}

/**
 * ENG-1171 — add the morning's chosen videos to a plan that was proposed while they were watched.
 *
 * Only to a day that is still running. A `proposed` day gets them `pending` like any pick. A day
 * already confirmed (the client answered, or the deadline passed, before the videos were chosen) gets
 * them `held` for a person's approval of the finished video (`video_not_watched`), as a refresh's
 * approve does: never `pending`, which the confirmed-plan repairs would read as a crashed confirm.
 * A stopped day (cancelled, failed, still planning) gets nothing.
 */
export async function appendVideoItems(
  client: SupabaseClient,
  planId: string,
  drafts: readonly PlanItemDraft[],
): Promise<{ written: true; inserted: DailyPlanItemRow[] } | { written: false; reason: 'plan_stopped' }> {
  const plan = await readPlanBy(client, { planId })
  if (!plan || !['proposed', 'confirmed', 'executing', 'completed'].includes(plan.status)) return { written: false, reason: 'plan_stopped' }
  if (drafts.length === 0) return { written: true, inserted: [] }
  const held = plan.status !== 'proposed'

  const { data: last } = await client
    .from('daily_plan_items')
    .select('position')
    .eq('plan_id', planId)
    .eq('kind', 'pick')
    .order('position', { ascending: false })
    .limit(1)
  const start = ((last ?? []) as { position: number | null }[])[0]?.position ?? 0
  const rows = drafts.map((draft, index) => ({
    ...buildItemRow(plan, draft, 'pick', start + index + 1),
    ...(held ? { execution_status: 'held', held_reason: HELD_REASONS.videoNotWatched } : {}),
  }))
  const insert = await client.from('daily_plan_items').insert(rows).select(ITEM_COLUMNS)
  if (insert.error) throw new Error(`video items insert failed: ${insert.error.message}`)
  let inserted = (insert.data ?? []) as unknown as DailyPlanItemRow[]
  // A confirm that landed between the read and the insert: the new items are held, as they would
  // have been, rather than left `pending` on a confirmed day.
  if (!held && inserted.length > 0) {
    const after = await readPlanBy(client, { planId })
    if (after && after.status !== 'proposed') {
      const flipped = await client
        .from('daily_plan_items')
        .update({ execution_status: 'held', held_reason: HELD_REASONS.videoNotWatched })
        .in('id', inserted.map((item) => item.id))
        .eq('execution_status', 'pending')
        .select(ITEM_COLUMNS)
      if (flipped.error) throw new Error(`video items hold failed: ${flipped.error.message}`)
      const byId = new Map(((flipped.data ?? []) as unknown as DailyPlanItemRow[]).map((item) => [item.id, item]))
      inserted = inserted.map((item) => byId.get(item.id) ?? item)
    }
  }
  return { written: true, inserted }
}

/**
 * ENG-1072 — write a refresh's new stories onto today's card and replace the ones nobody decided on.
 *
 * The new stories go in FIRST and `held` for a person's Approve (`refresh_awaiting_approval`): no
 * confirmation, deadline or sweep path reads a held item, so for the moment both sets exist the new
 * ones cannot be made. Then `supersede_for_refresh` replaces, in one statement, every story the
 * product rule lets a refresh replace (see the migration: never posted, made, being made, or chosen
 * by a person). If that fails the new rows are deleted, as `writeProposedPlan` does after a lost
 * propose. Slots are given at Approve, not here: a slot chosen now may have passed by then.
 *
 * Refuses a plan that was cancelled (the routine paused mid-refresh) or reclaimed by a morning retry.
 */
export async function writeRefreshedItems(
  client: SupabaseClient,
  planId: string,
  input: { picks: PlanItemDraft[]; refreshedAt: Date },
): Promise<{ written: true; inserted: DailyPlanItemRow[]; replaced: string[] } | { written: false; reason: 'plan_moved' }> {
  const plan = await readPlanBy(client, { planId })
  if (!plan || plan.status === 'cancelled' || plan.status === 'planning') return { written: false, reason: 'plan_moved' }

  const { data: last } = await client
    .from('daily_plan_items')
    .select('position')
    .eq('plan_id', planId)
    .order('position', { ascending: false })
    .limit(1)
  const start = ((last ?? []) as { position: number | null }[])[0]?.position ?? 0

  const rows = input.picks.map((draft, index) => ({
    ...buildItemRow(plan, { ...draft, slot_time: null }, 'pick', start + index + 1),
    execution_status: 'held',
    held_reason: HELD_REASONS.refreshAwaitingApproval,
  }))
  const insert = await client.from('daily_plan_items').insert(rows).select(ITEM_COLUMNS)
  if (insert.error) throw new Error(`refreshed items insert failed: ${insert.error.message}`)
  const inserted = (insert.data ?? []) as unknown as DailyPlanItemRow[]

  const superseded = await client.rpc('supersede_for_refresh', {
    p_plan_id: planId,
    p_keep_ids: inserted.map((item) => item.id),
    p_at: input.refreshedAt.toISOString(),
  })
  if (superseded.error) {
    const cleanup = await client.from('daily_plan_items').delete().in('id', inserted.map((item) => item.id))
    if (cleanup.error) {
      console.error('[plan-store] failed to clean up refreshed items after a failed supersede', { planId, error: cleanup.error.message })
    }
    throw new Error(`supersede_for_refresh failed: ${superseded.error.message}`)
  }
  const replaced = ((superseded.data ?? []) as unknown[]).map((row) =>
    typeof row === 'string' ? row : String((row as { supersede_for_refresh?: string }).supersede_for_refresh ?? ''),
  )
  return { written: true, inserted, replaced }
}

function buildItemRow(
  plan: DailyPlanRow,
  draft: PlanItemDraft,
  kind: DailyPlanItemRow['kind'],
  position: number,
): Record<string, unknown> {
  const slotAt = EXECUTABLE_KINDS.includes(kind)
    ? slotAtFor({ timezone: plan.timezone }, plan.plan_date, draft.slot_time)
    : null

  return {
    plan_id: plan.id,
    client_workspace_id: plan.client_workspace_id,
    kind,
    position,
    headline: draft.headline,
    angle: draft.angle ?? null,
    bucket: draft.bucket ?? null,
    format: draft.format ?? null,
    slide_count: draft.slide_count ?? null,
    slot_time: draft.slot_time ?? null,
    slot_at: slotAt ? slotAt.toISOString() : null,
    sources: draft.sources ?? [],
    reason: draft.reason,
    scores: draft.scores ?? null,
    risk_flag: draft.risk_flag ?? false,
    risk_note: draft.risk_note ?? null,
    material: draft.material ?? {},
    rejection_gate: draft.rejection_gate ?? null,
    rejection_reason: draft.rejection_reason ?? null,
  }
}

/**
 * Close a `planning` plan that will never propose.
 *
 * ONE helper for both endings because they differ in exactly two values and nothing else, and the
 * two are easy to get backwards: `empty` is a thin day — a REAL editorial outcome that the playbook
 * says must be possible, or the routine pads to fill three slots — while `failed` means the morning
 * run broke and nobody was told what today's plan was. The card says something different for each.
 *
 * CAS from `planning` only: a plan that already showed a card must not be retroactively called
 * either of these.
 */
async function finishPlanning(
  client: SupabaseClient,
  planId: string,
  outcome: 'empty' | 'failed',
  reason: string,
): Promise<DailyPlanRow | null> {
  const trimmed = reason.trim().slice(0, 1000)
  const patch: Record<string, unknown> =
    outcome === 'empty'
      ? {
          status: 'empty',
          thin_day: true,
          thin_day_reason: trimmed || 'Nothing met the bar today.',
          completed_at: new Date().toISOString(),
        }
      : {
          status: 'failed',
          failure_reason: trimmed || 'No detail recorded.',
          completed_at: new Date().toISOString(),
        }

  const { data, error } = await client
    .from('daily_plans')
    .update(patch)
    .eq('id', planId)
    .eq('status', 'planning')
    .select(PLAN_COLUMNS)
    .maybeSingle()

  if (error) throw new Error(`daily_plans ${outcome} write failed: ${error.message}`)
  if (!data) return null

  const plan = data as unknown as DailyPlanRow
  await recordEvent(client, {
    planId,
    workspaceId: plan.client_workspace_id,
    eventType: outcome,
    actorKind: 'system',
    payload: { reason: trimmed },
  })
  return plan
}

/**
 * The morning run broke. A plan left this way is reclaimable by the next run
 * ({@link claimPlanForDate}) as long as it never proposed, so a crash costs an attempt, not the day.
 */
export async function markPlanFailed(
  client: SupabaseClient,
  planId: string,
  reason: string,
): Promise<DailyPlanRow | null> {
  return finishPlanning(client, planId, 'failed', reason)
}

/** A thin day: nothing was worth proposing. NOT a failure, and never reclaimed. */
export async function markPlanEmpty(
  client: SupabaseClient,
  planId: string,
  reason: string,
): Promise<DailyPlanRow | null> {
  return finishPlanning(client, planId, 'empty', reason)
}

// ─── Reads ───────────────────────────────────────────────────────────────────────────────────────

export type PlanSelector = { planId: string } | { routineId: string; planDate: string }

async function readPlanBy(client: SupabaseClient, selector: PlanSelector): Promise<DailyPlanRow | null> {
  const query = client.from('daily_plans').select(PLAN_COLUMNS)
  const scoped = 'planId' in selector
    ? query.eq('id', selector.planId)
    : query.eq('routine_id', selector.routineId).eq('plan_date', selector.planDate)

  const { data, error } = await scoped.maybeSingle()
  if (error) throw new Error(`daily_plans read failed: ${error.message}`)
  return (data as DailyPlanRow | null) ?? null
}

async function readItemsForPlan(client: SupabaseClient, planId: string): Promise<DailyPlanItemRow[]> {
  const { data, error } = await client
    .from('daily_plan_items')
    .select(ITEM_COLUMNS)
    .eq('plan_id', planId)
    .order('position', { ascending: true })

  if (error) throw new Error(`daily_plan_items read failed: ${error.message}`)

  // Sorted here rather than in the query: `order('kind')` would sort ALPHABETICALLY, which puts
  // backups above picks and rejections above the parked list — the card's order is a product
  // decision, not the enum's spelling.
  return ((data ?? []) as unknown as DailyPlanItemRow[])
    .slice()
    .sort((a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || a.position - b.position)
}

/** The order the card reads in: what we are doing, what we could swap in, what we passed over. */
const KIND_ORDER: Record<DailyPlanItemRow['kind'], number> = {
  pick: 0,
  backup: 1,
  rejected: 2,
  parked: 3,
}

/**
 * A plan and every line on it, ordered the way the card reads: picks, backups, rejections, parked,
 * each by position.
 */
export async function getPlanWithItems(
  client: SupabaseClient,
  selector: PlanSelector,
): Promise<PlanWithItems | null> {
  const plan = await readPlanBy(client, selector)
  if (!plan) return null
  return { plan, items: await readItemsForPlan(client, plan.id) }
}

export interface TodayForWorkspace {
  routine: EditorialRoutineRow
  /** The date of the plan being shown — the routine's local date, or the live plan's own. */
  planDate: string
  /** `null` when the morning run has not claimed today yet — which is a state the card renders. */
  today: PlanWithItems | null
  /** True when the plan shown is not the one the routine's current timezone points at. */
  fromFallback: boolean
}

/**
 * What the Today page shows for a workspace right now.
 *
 * ── Why there is a fallback ──
 * The date is computed from the routine's CURRENT timezone, but the plan was claimed under whatever
 * zone was stored that morning. Change the zone across a date boundary at 10:00 and the lookup asks
 * for a date no plan has — so the live card, with a deadline an hour away, simply disappears and
 * the day auto-confirms unseen. So a miss falls back to the newest NON-TERMINAL plan for the
 * routine, and `planDate` then reports that plan's own date so the heading matches what is shown.
 *
 * Returns `null` only when the workspace has NO routine — the "set up my newsroom" state, which is
 * different from "the routine exists and has not run yet" (a routine and a null plan). Collapsing
 * the two would offer the setup interview to a client who already completed it.
 */
export async function getTodayPlanForWorkspace(
  client: SupabaseClient,
  workspaceId: string,
  instant: Date,
): Promise<TodayForWorkspace | null> {
  const routine = await getRoutineForWorkspace(client, workspaceId)
  if (!routine) return null

  const planDate = localDateFor(routine, instant)
  const today = await getPlanWithItems(client, { routineId: routine.id, planDate })
  if (today) return { routine, planDate, today, fromFallback: false }

  const live = await findLivePlan(client, routine.id)
  if (!live) return { routine, planDate, today: null, fromFallback: false }

  return {
    routine,
    planDate: live.plan_date,
    today: { plan: live, items: await readItemsForPlan(client, live.id) },
    fromFallback: true,
  }
}

/** The newest plan for a routine that has not reached a terminal status. */
async function findLivePlan(client: SupabaseClient, routineId: string): Promise<DailyPlanRow | null> {
  const { data, error } = await client
    .from('daily_plans')
    .select(PLAN_COLUMNS)
    .eq('routine_id', routineId)
    .not('status', 'in', notInList(TERMINAL_PLAN_STATUSES))
    .order('plan_date', { ascending: false })
    .limit(1)

  if (error) throw new Error(`daily_plans live read failed: ${error.message}`)
  return ((data ?? []) as unknown as DailyPlanRow[])[0] ?? null
}

/**
 * A routine's plans, newest first. `before` is an exclusive `plan_date` cursor — dates rather than
 * offsets, so a plan written while someone pages does not shift the window under them.
 */
export async function listPlansForRoutine(
  client: SupabaseClient,
  routineId: string,
  options: { limit?: number; before?: string | null } = {},
): Promise<DailyPlanRow[]> {
  const limit = Math.min(Math.max(options.limit ?? 30, 1), 200)

  let query = client
    .from('daily_plans')
    .select(PLAN_COLUMNS)
    .eq('routine_id', routineId)
    .order('plan_date', { ascending: false })
    .limit(limit)

  if (options.before) query = query.lt('plan_date', options.before)

  const { data, error } = await query
  if (error) throw new Error(`daily_plans list failed: ${error.message}`)
  return (data ?? []) as unknown as DailyPlanRow[]
}

// ─── Decisions ───────────────────────────────────────────────────────────────────────────────────

export type SetItemDecisionResult =
  | { ok: true; item: DailyPlanItemRow; swappedIn?: DailyPlanItemRow }
  | {
      ok: false
      reason:
        | 'item_not_found'
        | 'not_a_pick'
        | 'plan_not_proposed'
        | 'backup_required'
        | 'backup_unavailable'
    }

/**
 * Record the client's answer to one pick: keep, swap, or drop.
 *
 * ── The CAS is on the ITEM, not only on the plan ──
 * PostgREST cannot express "update this item if its PLAN is proposed" in one statement, so the plan
 * status is read first — but that read is not what protects the row. `execution_status = 'pending'`
 * is. Once {@link confirmPlan} has run, every pick and backup has moved off `pending`, so a tap that
 * lands a millisecond late matches nothing and this returns `plan_not_proposed`. WITHOUT that
 * predicate the late tap wrote `decision: 'drop'` onto a row already carrying
 * `execution_status: 'queued'` and `auto_approved: true` — a piece the client had just dropped, on
 * its way to their Instagram account, with the record saying they dropped it.
 *
 * ── Swap ──
 * The backup is claimed ATOMICALLY (`swapped_from_item_id IS NULL`, plus the same pending
 * predicate), so two taps on the same backup for two different picks cannot both win. It inherits
 * the replaced pick's position and its slot: the slot belongs to the day's schedule, not to the
 * story that was going to fill it. Re-submitting the SAME swap short-circuits to the backup already
 * held, so a double-tap or a retried request is idempotent rather than `backup_unavailable`. A pick
 * whose decision moves away from `swap` releases whichever backup it held.
 */
export async function setItemDecision(
  client: SupabaseClient,
  params: {
    itemId: string
    decision: ItemDecision
    actorUserId: string
    swappedWithItemId?: string | null
  },
): Promise<SetItemDecisionResult> {
  const { itemId, decision, actorUserId } = params

  const item = await readItem(client, itemId)
  if (!item) return { ok: false, reason: 'item_not_found' }
  if (item.kind !== 'pick') return { ok: false, reason: 'not_a_pick' }

  const plan = await readPlanBy(client, { planId: item.plan_id })
  if (!plan || plan.status !== 'proposed') return { ok: false, reason: 'plan_not_proposed' }

  let swappedIn: DailyPlanItemRow | undefined

  if (decision === 'swap') {
    const backupId = params.swappedWithItemId
    if (!backupId) return { ok: false, reason: 'backup_required' }

    if (item.swapped_with_item_id === backupId) {
      // The same swap again — a double tap, or a retried request. Idempotent: the backup is already
      // ours, so re-claiming it would fail its own `swapped_from_item_id IS NULL` predicate and the
      // client would be told the backup was unavailable when it is the one they already chose.
      swappedIn = (await readItem(client, backupId)) ?? undefined
    } else {
      const claimed = await client
        .from('daily_plan_items')
        .update({
          swapped_from_item_id: item.id,
          position: item.position,
          slot_time: item.slot_time,
          slot_at: item.slot_at,
        })
        .eq('id', backupId)
        .eq('plan_id', item.plan_id)
        .eq('kind', 'backup')
        .eq('execution_status', 'pending')
        .is('swapped_from_item_id', null)
        .select(ITEM_COLUMNS)
        .maybeSingle()

      if (claimed.error) throw new Error(`daily_plan_items swap claim failed: ${claimed.error.message}`)
      if (!claimed.data) return { ok: false, reason: 'backup_unavailable' }
      swappedIn = claimed.data as unknown as DailyPlanItemRow
    }
  }

  const updated = await client
    .from('daily_plan_items')
    .update({
      decision,
      swapped_with_item_id: decision === 'swap' ? (params.swappedWithItemId ?? null) : null,
      decided_by: actorUserId,
      decided_at: new Date().toISOString(),
    })
    .eq('id', itemId)
    .eq('execution_status', 'pending')
    .select(ITEM_COLUMNS)
    .maybeSingle()

  if (updated.error) {
    if (swappedIn) await releaseBackup(client, swappedIn.id)
    throw new Error(`daily_plan_items decision write failed: ${updated.error.message}`)
  }
  if (!updated.data) {
    // The pick left `pending` between the plan read and this write: a confirm won the race. Release
    // the backup we just claimed, or it stays swapped in for a decision that never landed.
    if (swappedIn) await releaseBackup(client, swappedIn.id)
    return { ok: false, reason: 'plan_not_proposed' }
  }

  // The pick previously held a different backup: release it, or it stays effective alongside the
  // new one and the day quietly gains a piece.
  if (item.swapped_with_item_id && item.swapped_with_item_id !== swappedIn?.id) {
    await releaseBackup(client, item.swapped_with_item_id)
  }

  const result = updated.data as unknown as DailyPlanItemRow
  await recordEvent(client, {
    planId: item.plan_id,
    itemId: item.id,
    workspaceId: item.client_workspace_id,
    eventType: 'decision_set',
    actorKind: 'human',
    actorUserId,
    payload: {
      decision,
      swapped_with_item_id: params.swappedWithItemId ?? null,
      headline: item.headline,
    },
  })

  return { ok: true, item: result, swappedIn }
}

/**
 * Un-swap a backup.
 *
 * `position` is deliberately left where the swap-in put it. Restoring the backup's original ordinal
 * would need it to have been stored somewhere, and inventing a column to preserve it would cost
 * more than the shuffle it prevents. The slot IS cleared, because a slot on an item nothing is
 * going to fill is a lie the sweep would read.
 *
 * ⚠ The original argument was that "backups are a two-item list whose order is cosmetic". ENG-555
 * made it FIVE, so the shuffle is more visible than it was — a client swapping twice can see the
 * remaining backups reorder under them. Still cosmetic (nothing branches on a backup's `position`;
 * the card renders the list and the swap sheet lists it), but no longer invisible, and worth
 * revisiting if anyone reports it rather than being defended by a count that has changed.
 */
async function releaseBackup(client: SupabaseClient, backupId: string): Promise<void> {
  const { error } = await client
    .from('daily_plan_items')
    .update({ swapped_from_item_id: null, slot_time: null, slot_at: null })
    .eq('id', backupId)
    .eq('kind', 'backup')

  if (error) console.error('[plan-store] failed to release a backup', { backupId, error: error.message })
}

async function readItem(client: SupabaseClient, itemId: string): Promise<DailyPlanItemRow | null> {
  const { data, error } = await client
    .from('daily_plan_items')
    .select(ITEM_COLUMNS)
    .eq('id', itemId)
    .maybeSingle()

  if (error) throw new Error(`daily_plan_items read failed: ${error.message}`)
  return (data as DailyPlanItemRow | null) ?? null
}

// ─── Effective picks ─────────────────────────────────────────────────────────────────────────────

/**
 * The pieces a plan is actually going to make, in the order they run.
 *
 *   * a `pick` whose decision is `keep` OR NOT YET SET — the default is action (§8a), and an
 *     unanswered pick at confirmation time is a kept one
 *   * a `backup` that was swapped in (`swapped_from_item_id` set), at the position it inherited
 *
 * A dropped pick, a swapped-OUT pick, an un-swapped backup, a rejection and a parked story are all
 * excluded. Nothing here reads `execution_status`: this answers "what was decided", and the
 * execution state is what happened to that decision afterwards.
 */
export function effectivePicksFromItems(items: readonly DailyPlanItemRow[]): DailyPlanItemRow[] {
  return items
    .filter((item) => {
      if (item.kind === 'pick') return item.decision === 'keep' || item.decision === null
      if (item.kind === 'backup') return item.swapped_from_item_id !== null
      return false
    })
    .slice()
    .sort((a, b) => a.position - b.position)
}

/**
 * PURE, and shared: the card renders from this, the confirmation queues from it, and the execution
 * sweep works from it. Three implementations of "which of these are we doing" is how a client's
 * card and their Instagram account start disagreeing.
 */
export function effectivePicks(planWithItems: PlanWithItems): DailyPlanItemRow[] {
  return effectivePicksFromItems(planWithItems.items)
}

// ─── The confirmation rules, as a pure function ──────────────────────────────────────────────────

export interface ConfirmationDecision {
  itemId: string
  /** The column values to write. Deterministic — `decided_by`/`decided_at` are added by the caller. */
  patch: {
    decision?: ItemDecision
    auto_approved?: boolean
    execution_status: ItemExecutionStatus
    held_reason: HeldReason | null
  }
  target: 'queued' | 'held' | 'cancelled'
  heldReason: HeldReason | null
}

/** ENG-1070 — the owner refused a site behind this item; it is never made. */
export function hasRefusedOutlet(item: Pick<DailyPlanItemRow, 'material'>): boolean {
  const refused = (item.material as { outlet_refused?: unknown } | null)?.outlet_refused
  return Array.isArray(refused) && refused.length > 0
}

/** ENG-1070 — any site behind this item the owner has not yet said they trust. */
export function hasPendingOutlets(item: Pick<DailyPlanItemRow, 'material'>): boolean {
  const pending = (item.material as { pending_outlets?: unknown } | null)?.pending_outlets
  return Array.isArray(pending) && pending.length > 0
}

/**
 * What confirming this plan would do to each item. PURE — no clock, no client, no actor.
 *
 * ── Why it is extracted ──
 * The card has to be able to say "if you do nothing by 11:00, 3 go out and 1 is held" BEFORE the
 * deadline, and a preview computed by different code from the one that acts is a promise nothing
 * keeps. D5 is only defensible if the client can see what silence will do.
 *
 * ── The rules ──
 *  1. A `pick` with NO decision becomes `keep`. `auto_approved` is set only under `silence`; a human
 *     who taps Confirm has approved, and marking their picks auto-approved would corrupt the one
 *     number §7 says will tell us whether D5 was wrong. This applies to PICKS ONLY: a swapped-in
 *     backup has a null `decision` because it is not the thing that was decided — the pick it
 *     replaced is — and stamping `keep`/`auto_approved` on it would record a human's swap as an
 *     unattended approval.
 *  2. Under `silence`, a `risk_flag` item is HELD — UNLESS a human touched it. Andre's rule: the
 *     narrowing exists because nobody looked at the card, so a pick the client explicitly kept, or a
 *     backup the client swapped in, has been looked at and goes out. "Touched" means a recorded
 *     human decision: `decided_by` on the pick, or on the pick a swapped-in backup replaced.
 *  3. The remaining effective pieces are QUEUED in position order until `silenceCap` is reached
 *     under silence; the rest are held with `silence_cap`. Held-for-risk pieces do not consume the
 *     cap, because the cap counts what silence PUBLISHES.
 *  4. Dropped picks, swapped-OUT picks and un-swapped backups are `cancelled` — the decision is
 *     locked, none can be executed, and leaving them `pending` would mean the plan never completes.
 *  5. ENG-1007 — under `silence` on a routine set to `hold` ("don't post it"), NOTHING is approved:
 *     every effective piece still pending is HELD with `no_approval`, and its `decision` and
 *     `auto_approved` are left as they were. A Keep tap is not an approval of the day (ENG-1006: most
 *     Keep taps land on a pick that was already Keep), so a kept pick is held too — the same answer
 *     `silenceCap: 0` already gave, now with a reason that says why. A human Confirm is unaffected.
 *
 * Only items still `pending` get a decision. An item already settled is skipped, but if it is on its
 * way out it still CONSUMES a cap slot — without that, a repair run on a half-confirmed plan would
 * queue three more pieces on top of the two the crashed run already queued.
 */
export function decideConfirmation(
  items: readonly DailyPlanItemRow[],
  kind: ConfirmationKind,
  silenceCap: number,
  /** The routine's `deadline_silence_action`. Only read under `silence`. */
  silenceAction: DeadlineSilenceAction,
): ConfirmationDecision[] {
  const bySilence = kind === 'silence'
  const holdAll = bySilence && silenceAction === 'hold'
  const byId = new Map(items.map((item) => [item.id, item]))
  const effective = effectivePicksFromItems(items)
  const effectiveIds = new Set(effective.map((item) => item.id))

  const decisions: ConfirmationDecision[] = []
  let queuedUnderSilence = 0

  for (const item of effective) {
    // ENG-1030 — a video posts only once a PERSON approved the finished video, under either routine
    // setting and at any confirmation (Andre, 5 Oct 2026). It never spends a silence slot: the cap is
    // for pieces that go out with nobody answering, and an approved video had a person.
    const isVideo = needsFinishedVideoApproval(item.format)
    const videoApproved = isVideo && item.video_approved_at != null

    if (item.execution_status !== 'pending') {
      // Already settled by an earlier (possibly crashed) run. Nothing to write — but anything not
      // held or cancelled is on its way out, so it has spent a slot.
      if (!isVideo && item.execution_status !== 'held' && item.execution_status !== 'cancelled') {
        queuedUnderSilence += 1
      }
      continue
    }

    if (isVideo && !videoApproved) {
      decisions.push({
        itemId: item.id,
        patch: { execution_status: 'held', held_reason: HELD_REASONS.videoNotWatched },
        target: 'held',
        heldReason: HELD_REASONS.videoNotWatched,
      })
      continue
    }

    if (holdAll && !videoApproved) {
      decisions.push({
        itemId: item.id,
        patch: { execution_status: 'held', held_reason: HELD_REASONS.noApproval },
        target: 'held',
        heldReason: HELD_REASONS.noApproval,
      })
      continue
    }

    // ENG-1070 — the owner said a site behind this story cannot be trusted: it is finished, whatever a
    // later Keep set its decision to (review, 6 Oct — "No, then Keep" must not publish from it).
    if (hasRefusedOutlet(item)) {
      decisions.push({ itemId: item.id, patch: { execution_status: 'cancelled', held_reason: null }, target: 'cancelled', heldReason: null })
      continue
    }

    // ENG-1070 — a story resting on a website the owner has not yet answered about is held on ANY
    // confirmation, a person's Confirm included (Andre, 6 Oct: "shown, but held until you click").
    // It spends no silence slot; the trust route releases it to `queued` once nothing is pending.
    if (hasPendingOutlets(item)) {
      decisions.push({
        itemId: item.id,
        patch: {
          execution_status: 'held',
          held_reason: HELD_REASONS.outletTrustPending,
          ...(item.kind === 'pick' && item.decision === null ? { decision: 'keep' as const, auto_approved: bySilence } : {}),
        },
        target: 'held',
        heldReason: HELD_REASONS.outletTrustPending,
      })
      continue
    }

    const patch: ConfirmationDecision['patch'] = {
      execution_status: 'queued',
      held_reason: null,
    }

    if (item.kind === 'pick' && item.decision === null) {
      patch.decision = 'keep'
      // A person approved the finished video, so silence did not approve this piece.
      patch.auto_approved = bySilence && !videoApproved
    }

    let target: ConfirmationDecision['target'] = 'queued'
    let heldReason: HeldReason | null = null

    if (videoApproved) {
      // Approved by a person: no risk hold for silence, and no silence slot spent.
    } else if (bySilence && item.risk_flag && !humanTouched(item, byId)) {
      target = 'held'
      heldReason = HELD_REASONS.riskFlaggedOnSilence
    } else if (bySilence && queuedUnderSilence >= silenceCap) {
      target = 'held'
      heldReason = HELD_REASONS.silenceCap
    } else if (bySilence) {
      queuedUnderSilence += 1
    }

    patch.execution_status = target === 'held' ? 'held' : 'queued'
    patch.held_reason = heldReason
    decisions.push({ itemId: item.id, patch, target, heldReason })
  }

  for (const item of items) {
    if (effectiveIds.has(item.id)) continue
    if (item.execution_status !== 'pending') continue
    const decidedAgainst =
      (item.kind === 'pick' && (item.decision === 'drop' || item.decision === 'swap')) ||
      (item.kind === 'backup' && item.swapped_from_item_id === null)
    if (!decidedAgainst) continue

    decisions.push({
      itemId: item.id,
      patch: { execution_status: 'cancelled', held_reason: null },
      target: 'cancelled',
      heldReason: null,
    })
  }

  return decisions
}

/**
 * Did a person look at this item?
 *
 * A pick carries its own `decided_by`. A swapped-in backup does not — `setItemDecision` records the
 * actor on the PICK it replaced — so the answer for a backup is that pick's `decided_by`.
 */
function humanTouched(item: DailyPlanItemRow, byId: Map<string, DailyPlanItemRow>): boolean {
  if (item.kind === 'pick') return item.decided_by !== null
  const replaced = item.swapped_from_item_id ? byId.get(item.swapped_from_item_id) : undefined
  return replaced?.decided_by != null
}

// ─── Confirmation ────────────────────────────────────────────────────────────────────────────────

export type ConfirmPlanResult =
  | {
      confirmed: true
      plan: DailyPlanRow
      queued: DailyPlanItemRow[]
      held: DailyPlanItemRow[]
      /** True when this call finished an EARLIER confirmation that died mid-way. */
      repaired: boolean
    }
  /** The plan was not `proposed` and had nothing to repair. A second confirm loses here. */
  | { confirmed: false; reason: 'not_proposed' }

/**
 * Lock the day's decisions, by a human or by the 11:00 silence sweep.
 *
 * ── The plan CAS comes first ──
 * `status = 'proposed'` is the claim. A second confirm — a client tapping Confirm at 10:59:59 while
 * the sweep runs — loses here and writes nothing, so a day cannot be confirmed twice with two
 * different actors on the record.
 *
 * ── The repair ──
 * The plan flips before the item writes, so a crash between the two leaves a CONFIRMED plan whose
 * items are still `pending` — decided, and going nowhere. The CAS above refuses that plan, so
 * without this branch nothing would ever finish it. When the plan is already `confirmed` and an
 * executable item is still pending, the item phase runs again using the plan's OWN stored
 * `confirmation_kind` and `confirmed_by` — never the caller's, which may be the deadline sweep
 * arriving after a human confirmed — and the confirmation columns are not touched. It returns
 * `repaired: true` so the caller can log a repair rather than a fresh confirmation.
 *
 * ── Why the item writes CAS on `pending` ──
 * That is what makes the repair safe: a write only lands on an item the earlier run never reached.
 * {@link decideConfirmation} still sees every item, so already-queued pieces count against the cap.
 */
export async function confirmPlan(
  client: SupabaseClient,
  params: {
    planId: string
    kind: ConfirmationKind
    actorUserId?: string | null
    /** The routine's `silence_cap`. Ignored for a human confirm — the human decided. */
    silenceCap: number
    /** ENG-1007 — the routine's `deadline_silence_action`. Ignored for a human confirm. */
    silenceAction: DeadlineSilenceAction
  },
): Promise<ConfirmPlanResult> {
  const { planId, silenceCap, silenceAction } = params
  const now = new Date().toISOString()
  const bySilence = params.kind === 'silence'

  const claimed = await client
    .from('daily_plans')
    .update({
      status: 'confirmed',
      confirmation_kind: params.kind,
      confirmed_by: bySilence ? null : (params.actorUserId ?? null),
      confirmed_at: now,
    })
    .eq('id', planId)
    .eq('status', 'proposed')
    .select(PLAN_COLUMNS)
    .maybeSingle()

  if (claimed.error) throw new Error(`daily_plans confirm failed: ${claimed.error.message}`)

  if (claimed.data) {
    const plan = claimed.data as unknown as DailyPlanRow
    const rules = { silenceCap, silenceAction }
    const settled = await settleItems(client, plan, params.kind, params.actorUserId ?? null, rules, now)
    return { confirmed: true, plan, ...settled, repaired: false }
  }

  return repairConfirmedPlan(client, planId, { silenceCap, silenceAction }, now)
}

/**
 * Finish a confirmation that died between the plan flip and its item writes.
 *
 * The plan's OWN `confirmation_kind` governs, not the caller's: a deadline sweep arriving after a
 * human confirmed must complete THAT confirmation, and applying silence's rules to it would hold
 * pieces the client had approved.
 */
async function repairConfirmedPlan(
  client: SupabaseClient,
  planId: string,
  rules: SilenceRules,
  now: string,
): Promise<ConfirmPlanResult> {
  const plan = await readPlanBy(client, { planId })
  if (!plan || plan.status !== 'confirmed' || !plan.confirmation_kind) {
    return { confirmed: false, reason: 'not_proposed' }
  }

  const items = await readItemsForPlan(client, planId)
  const stranded = items.some(
    (item) => EXECUTABLE_KINDS.includes(item.kind) && item.execution_status === 'pending',
  )
  if (!stranded) return { confirmed: false, reason: 'not_proposed' }

  const settled = await settleItems(
    client,
    plan,
    plan.confirmation_kind,
    plan.confirmed_by,
    rules,
    now,
    items,
  )
  return { confirmed: true, plan, ...settled, repaired: true }
}

/** The routine's two silence settings, carried together from the caller to {@link decideConfirmation}. */
interface SilenceRules {
  silenceCap: number
  silenceAction: DeadlineSilenceAction
}

/** Apply {@link decideConfirmation} to a plan's items and write the audit trail. */
async function settleItems(
  client: SupabaseClient,
  plan: DailyPlanRow,
  kind: ConfirmationKind,
  actorUserId: string | null,
  rules: SilenceRules,
  now: string,
  preloaded?: DailyPlanItemRow[],
): Promise<{ queued: DailyPlanItemRow[]; held: DailyPlanItemRow[] }> {
  const bySilence = kind === 'silence'
  const items = preloaded ?? (await readItemsForPlan(client, plan.id))
  const decisions = decideConfirmation(items, kind, rules.silenceCap, rules.silenceAction)
  const byId = new Map(items.map((item) => [item.id, item]))

  const queued: DailyPlanItemRow[] = []
  const held: DailyPlanItemRow[] = []
  const events: PlanEventInput[] = []

  for (const decision of decisions) {
    const patch: Record<string, unknown> = { ...decision.patch }
    // The impure half of the patch, added here so `decideConfirmation` stays testable at fixed
    // inputs: a default `keep` is attributed to the human confirming, or to nobody under silence.
    if (patch.decision !== undefined) {
      patch.decided_by = bySilence ? null : actorUserId
      patch.decided_at = now
    }

    const written = await patchPendingItem(client, decision.itemId, patch)
    if (!written) continue
    const source = byId.get(decision.itemId)

    if (decision.target === 'held') {
      held.push(written)
      events.push({
        planId: plan.id,
        itemId: decision.itemId,
        workspaceId: plan.client_workspace_id,
        eventType: 'held',
        actorKind: 'silence',
        payload: { held_reason: decision.heldReason, headline: source?.headline ?? null },
      })
    } else if (decision.target === 'queued') {
      queued.push(written)
      events.push({
        planId: plan.id,
        itemId: decision.itemId,
        workspaceId: plan.client_workspace_id,
        eventType: 'execution_queued',
        actorKind: bySilence ? 'silence' : 'human',
        actorUserId: bySilence ? null : actorUserId,
        payload: { slot_at: written.slot_at, format: written.format, headline: source?.headline ?? null },
      })
    } else {
      events.push({
        planId: plan.id,
        itemId: decision.itemId,
        workspaceId: plan.client_workspace_id,
        eventType: 'cancelled',
        actorKind: bySilence ? 'silence' : 'human',
        actorUserId: bySilence ? null : actorUserId,
        payload: { kind: source?.kind ?? null, decision: source?.decision ?? null, headline: source?.headline ?? null },
      })
    }
  }

  await recordEvents(client, [
    {
      planId: plan.id,
      workspaceId: plan.client_workspace_id,
      eventType: bySilence ? 'confirmed_silence' : 'confirmed_human',
      actorKind: bySilence ? 'silence' : 'human',
      actorUserId: bySilence ? null : actorUserId,
      payload: {
        queued: queued.length,
        held: held.length,
        silence_cap: bySilence ? rules.silenceCap : null,
        // ENG-1007 — which rule the deadline applied, kept with the day rather than read back off the
        // routine, which can change afterwards.
        silence_action: bySilence ? rules.silenceAction : null,
      },
    },
    ...events,
  ])

  return { queued, held }
}

/**
 * Apply a patch to an item ONLY while it is still `pending`.
 *
 * Returns `null` when it was not — which is how a repair run finishes the items an earlier
 * confirmation never reached without re-deciding the ones it did.
 */
async function patchPendingItem(
  client: SupabaseClient,
  itemId: string,
  patch: Record<string, unknown>,
): Promise<DailyPlanItemRow | null> {
  const { data, error } = await client
    .from('daily_plan_items')
    .update(patch)
    .eq('id', itemId)
    .eq('execution_status', 'pending')
    .select(ITEM_COLUMNS)
    .maybeSingle()

  if (error) throw new Error(`daily_plan_items confirm write failed: ${error.message}`)
  return (data as DailyPlanItemRow | null) ?? null
}

// ─── Rejected pieces (ENG-1356) ──────────────────────────────────────────────────────────────────

/**
 * Which of these pieces a person REJECTED. The one read behind both the slot dropping a rejected
 * piece (publish dispatch) and the Today card saying so, so the two cannot disagree.
 */
export async function rejectedPieceIds(client: SupabaseClient, contentOutputIds: readonly string[]): Promise<Set<string>> {
  const ids = [...new Set(contentOutputIds.filter(Boolean))]
  if (ids.length === 0) return new Set()
  const { data, error } = await client.from('content_outputs').select('id').in('id', ids).eq('review_status', 'rejected')
  if (error) throw new Error(`content_outputs review status read failed: ${error.message}`)
  return new Set(((data ?? []) as Array<{ id: string }>).map((row) => row.id))
}

// ─── Execution transitions ───────────────────────────────────────────────────────────────────────

/**
 * Move one piece along its execution states, and ONLY from a state you named.
 *
 * Returns `null` when the row was not in `from`. That return is the whole point: an execution sweep
 * that runs twice must be able to tell "I moved it" from "someone else already did", and a caller
 * that treats a no-op as a success will charge for a second render or publish the same piece twice.
 *
 * `patch` carries the fields that belong to the new state — `content_output_id` with `made`,
 * `post_id` and `published_url` with `published`, `failure_reason` with `failed`.
 */
export async function transitionItemExecution(
  client: SupabaseClient,
  params: {
    itemId: string
    from: ItemExecutionStatus[]
    to: ItemExecutionStatus
    patch?: Record<string, unknown>
    /** ENG-1862 — also require these columns to be NULL (e.g. the publish claim: not taken back). */
    whereNull?: string[]
    /** ENG-1862 — also require these columns to be set (e.g. hold a story only while still taken back). */
    whereNotNull?: string[]
  },
): Promise<DailyPlanItemRow | null> {
  const { itemId, from, to } = params
  if (from.length === 0) throw new Error('transitionItemExecution requires at least one `from` status')

  let write = client
    .from('daily_plan_items')
    .update({ ...(params.patch ?? {}), execution_status: to })
    .eq('id', itemId)
    .in('execution_status', from)
  for (const column of params.whereNull ?? []) write = write.is(column, null)
  for (const column of params.whereNotNull ?? []) write = write.not(column, 'is', null)
  const { data, error } = await write
    .select(ITEM_COLUMNS)
    .maybeSingle()

  if (error) throw new Error(`daily_plan_items transition failed: ${error.message}`)
  return (data as DailyPlanItemRow | null) ?? null
}

// ─── The audit trail ─────────────────────────────────────────────────────────────────────────────

export interface PlanEventInput {
  planId: string
  itemId?: string | null
  workspaceId: string
  eventType: PlanEventType
  actorKind: EventActorKind
  actorUserId?: string | null
  payload?: PlanEventPayload
}

/**
 * Append rows to a plan's audit trail, in ONE insert.
 *
 * Logs rather than throws. That is a real trade and it is made deliberately: every caller writes
 * events AFTER the state change they describe, so throwing here would turn a lost audit row into a
 * failed confirmation — the pieces would still be queued, the plan still confirmed, and the caller
 * would report an error for work that succeeded. A missing event is recoverable from the rows it
 * describes; an aborted confirmation halfway through its item writes is not.
 */
export async function recordEvents(client: SupabaseClient, events: PlanEventInput[]): Promise<boolean> {
  if (events.length === 0) return true

  const { error } = await client.from('daily_plan_events').insert(
    events.map((event) => ({
      plan_id: event.planId,
      item_id: event.itemId ?? null,
      client_workspace_id: event.workspaceId,
      event_type: event.eventType,
      actor_kind: event.actorKind,
      actor_user_id: event.actorUserId ?? null,
      payload: (event.payload ?? {}) as unknown as Record<string, unknown>,
    })),
  )

  if (error) {
    console.error('[plan-store] failed to record plan events', {
      planId: events[0].planId,
      eventTypes: events.map((event) => event.eventType),
      error: error.message,
    })
    return false
  }
  return true
}

/** One event. {@link recordEvents} with a single row — same posture, same guarantees. */
export async function recordEvent(client: SupabaseClient, event: PlanEventInput): Promise<boolean> {
  return recordEvents(client, [event])
}

// ─── Cancellation ────────────────────────────────────────────────────────────────────────────────

export interface CancelPlanResult {
  plan: DailyPlanRow | null
  cancelledItems: DailyPlanItemRow[]
  /**
   * Pieces a stop could NOT take back: already handed to Post for Me and still settling.
   *
   * Returned rather than merely skipped so the caller can SAY so. A pause that reports "3 pieces
   * stopped" when one of them is on its way to a live account is the same lie whether it is told by
   * a status column or by a sentence.
   */
  inFlightItems: DailyPlanItemRow[]
}

/**
 * Stop a day: everything not already finished becomes `cancelled`, and so does the plan.
 *
 * Called when a routine is paused or archived mid-day, and when a workspace is archived. Three
 * things it deliberately does NOT do:
 *
 *   * It leaves `published`, `failed` and `cancelled` items alone. A piece that already went out
 *     cannot be un-published by a status column, and recording it as cancelled would make the
 *     weekly review under-count what the client's account actually posted.
 *   * It leaves `publishing` items alone TOO, and returns them. That row has been claimed by
 *     `try_claim_post_upload` and `createPost` may already have been called, so the post may be
 *     live this second: "cancelled" would be a false record, and it would also strand the
 *     submission, because `runPublishSettlement` only ever looks at `publishing` rows. The piece
 *     finishes on the provider's answer and the caller tells the client it was already going out.
 *   * It touches only `pick` and `backup` rows. A rejection is a record of a story we passed over;
 *     "cancelled" says nothing true about it, and the card would start showing the audit list in a
 *     state that implies it was once going to run.
 *   * It never overwrites a plan's existing `failure_reason`. A plan that failed for its own reason
 *     and is then swept up by a pause must keep the reason that explains what happened to it.
 *
 * The predicates are built from `UNCANCELLABLE_EXECUTION_STATUSES` (terminal ∪ in-flight) and
 * `TERMINAL_PLAN_STATUSES`, so a status added to any of those lists cannot be silently omitted here.
 */
export async function cancelUnexecutedItems(
  client: SupabaseClient,
  planId: string,
  reason: string,
  actor: { kind: EventActorKind; userId?: string | null },
): Promise<CancelPlanResult> {
  const plan = await readPlanBy(client, { planId })
  if (!plan) return { plan: null, cancelledItems: [], inFlightItems: [] }

  const trimmed = reason.trim().slice(0, 1000)

  const cancelled = await client
    .from('daily_plan_items')
    .update({ execution_status: 'cancelled', failure_reason: trimmed || null })
    .eq('plan_id', planId)
    .in('kind', [...EXECUTABLE_KINDS])
    .not('execution_status', 'in', notInList(UNCANCELLABLE_EXECUTION_STATUSES))
    .select(ITEM_COLUMNS)

  if (cancelled.error) throw new Error(`daily_plan_items cancel failed: ${cancelled.error.message}`)
  const cancelledItems = (cancelled.data ?? []) as unknown as DailyPlanItemRow[]

  // Read AFTER the write, so it reports what is still in flight now rather than what was in flight
  // when we started. These rows were deliberately not touched above.
  const inFlight = await client
    .from('daily_plan_items')
    .select(ITEM_COLUMNS)
    .eq('plan_id', planId)
    .in('kind', [...EXECUTABLE_KINDS])
    .in('execution_status', [...IN_FLIGHT_EXECUTION_STATUSES])

  if (inFlight.error) throw new Error(`daily_plan_items in-flight read failed: ${inFlight.error.message}`)
  const inFlightItems = (inFlight.data ?? []) as unknown as DailyPlanItemRow[]

  const planPatch: Record<string, unknown> = {
    status: 'cancelled',
    completed_at: new Date().toISOString(),
  }
  if (!plan.failure_reason) planPatch.failure_reason = trimmed || null

  const updatedPlan = await client
    .from('daily_plans')
    .update(planPatch)
    .eq('id', planId)
    .not('status', 'in', notInList(TERMINAL_PLAN_STATUSES))
    .select(PLAN_COLUMNS)
    .maybeSingle()

  if (updatedPlan.error) throw new Error(`daily_plans cancel failed: ${updatedPlan.error.message}`)

  await recordEvent(client, {
    planId,
    workspaceId: plan.client_workspace_id,
    eventType: 'cancelled',
    actorKind: actor.kind,
    actorUserId: actor.userId ?? null,
    payload: {
      reason: trimmed,
      items_cancelled: cancelledItems.length,
      // Named in the audit trail, not just returned: "we stopped 2 and one was already going out"
      // is the whole event, and a reader six weeks later cannot reconstruct the second half.
      items_still_publishing: inFlightItems.length,
    },
  })

  return { plan: ((updatedPlan.data as DailyPlanRow | null) ?? plan), cancelledItems, inFlightItems }
}

/** Re-exported so callers importing the lifecycle also get the statuses it turns on. */
export type { PlanStatus }
