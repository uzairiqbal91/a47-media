import type { SupabaseClient } from '@supabase/supabase-js'

import type {
  DailyPlanItemRow,
  DailyPlanRow,
  EditorialRoutineRow,
} from '@/types/database'

import { getRoutineForWorkspace } from './routine-store'
import { localDateFor, slotAtFor } from './time'
import {
  HELD_REASONS,
  type ConfirmationKind,
  type EventActorKind,
  type ItemDecision,
  type ItemExecutionStatus,
  type PlanContext,
  type PlanEventPayload,
  type PlanEventType,
  type PlanItemDraft,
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
 * piece is HELD rather than published when nobody answered, and silence may publish no more than
 * `silence_cap` pieces. Both are visible afterwards, because `auto_approved` is written on the row.
 */

const UNIQUE_VIOLATION = '23505'

const PLAN_COLUMNS = `
  id, routine_id, client_workspace_id, plan_date, timezone, status,
  thin_day, thin_day_reason, confirmation_kind, confirmed_by, confirmed_at,
  deadline_at, proposed_at, completed_at, context, failure_reason,
  created_at, updated_at
`

const ITEM_COLUMNS = `
  id, plan_id, client_workspace_id, kind, position, headline, angle, bucket, format,
  slide_count, slot_time, slot_at, sources, reason, scores, risk_flag, risk_note, material,
  rejection_gate, rejection_reason, decision, swapped_with_item_id, swapped_from_item_id,
  decided_by, decided_at, auto_approved, execution_status, held_reason,
  content_output_id, agent_task_id, format_delivered, made_at, publish_scheduled_at,
  published_at, post_id, published_url, failure_reason, created_at, updated_at
`

export interface PlanWithItems {
  plan: DailyPlanRow
  items: DailyPlanItemRow[]
}

// ─── The claim ───────────────────────────────────────────────────────────────────────────────────

export type ClaimPlanResult =
  | { claimed: true; plan: DailyPlanRow }
  /** Someone already claimed this routine-day. `existing` is theirs; do not touch it. */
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
 * The plan lands as `planning`, which renders no card. It becomes visible only when
 * {@link writeProposedPlan} flips it, so a morning run that dies halfway leaves a plan the reaper
 * can fail rather than an empty card a client is asked to approve.
 */
export async function claimPlanForDate(
  client: SupabaseClient,
  params: { routine: Pick<EditorialRoutineRow, 'id' | 'client_workspace_id' | 'timezone'>; planDate: string; deadlineAt: Date },
): Promise<ClaimPlanResult> {
  const { routine, planDate, deadlineAt } = params

  const inserted = await client
    .from('daily_plans')
    .insert({
      routine_id: routine.id,
      client_workspace_id: routine.client_workspace_id,
      plan_date: planDate,
      // Copied onto the row, not read back through the routine: a client who changes timezone in
      // October must not retroactively move every past plan's day boundary.
      timezone: routine.timezone,
      deadline_at: deadlineAt.toISOString(),
      status: 'planning',
    })
    .select(PLAN_COLUMNS)
    .single()

  if (!inserted.error) return { claimed: true, plan: inserted.data as unknown as DailyPlanRow }

  if (inserted.error.code === UNIQUE_VIOLATION) {
    const existing = await readPlanBy(client, { routineId: routine.id, planDate })
    // The row must exist — the 23505 is proof of it — but a delete in the same millisecond is not
    // impossible, and reporting "claimed by someone else" with no row to point at would strand the
    // caller. Retrying the insert is wrong here (it would race again); reporting the truth is not.
    if (!existing) throw new Error(`daily_plans claim conflicted but no row found for ${routine.id}/${planDate}`)
    return { claimed: false, existing }
  }

  throw new Error(`daily_plans claim failed: ${inserted.error.message}`)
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
      context: (input.context ?? {}) as unknown as Record<string, unknown>,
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
    },
  })

  return { written: true, plan: proposed, items }
}

function buildItemRow(
  plan: DailyPlanRow,
  draft: PlanItemDraft,
  kind: 'pick' | 'backup' | 'rejected' | 'parked',
  position: number,
): Record<string, unknown> {
  const slotAt = kind === 'pick' || kind === 'backup'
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
 * The morning run broke. CAS from `planning` only — a plan that already showed a card must not be
 * retro-actively called a failure, and the reaper (`STALE_PLANNING_MS`) is the only other caller.
 */
export async function markPlanFailed(
  client: SupabaseClient,
  planId: string,
  reason: string,
): Promise<DailyPlanRow | null> {
  const { data, error } = await client
    .from('daily_plans')
    .update({
      status: 'failed',
      failure_reason: reason.trim().slice(0, 1000) || 'No detail recorded.',
      completed_at: new Date().toISOString(),
    })
    .eq('id', planId)
    .eq('status', 'planning')
    .select(PLAN_COLUMNS)
    .maybeSingle()

  if (error) throw new Error(`daily_plans fail write failed: ${error.message}`)
  if (!data) return null

  const plan = data as unknown as DailyPlanRow
  await recordEvent(client, {
    planId,
    workspaceId: plan.client_workspace_id,
    eventType: 'failed',
    actorKind: 'system',
    payload: { reason },
  })
  return plan
}

/**
 * A thin day: nothing was worth proposing.
 *
 * NOT a failure, and the distinction is load-bearing. The playbook's own rule is that a thin day is
 * a real outcome, and §11 Q4 names padding as the failure this prevents. The card says "nothing
 * today, and here is why" rather than showing an error.
 */
export async function markPlanEmpty(
  client: SupabaseClient,
  planId: string,
  reason: string,
): Promise<DailyPlanRow | null> {
  const { data, error } = await client
    .from('daily_plans')
    .update({
      status: 'empty',
      thin_day: true,
      thin_day_reason: reason.trim().slice(0, 1000) || 'Nothing met the bar today.',
      completed_at: new Date().toISOString(),
    })
    .eq('id', planId)
    .eq('status', 'planning')
    .select(PLAN_COLUMNS)
    .maybeSingle()

  if (error) throw new Error(`daily_plans empty write failed: ${error.message}`)
  if (!data) return null

  const plan = data as unknown as DailyPlanRow
  await recordEvent(client, {
    planId,
    workspaceId: plan.client_workspace_id,
    eventType: 'empty',
    actorKind: 'system',
    payload: { reason },
  })
  return plan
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

  const { data, error } = await client
    .from('daily_plan_items')
    .select(ITEM_COLUMNS)
    .eq('plan_id', plan.id)
    .order('position', { ascending: true })

  if (error) throw new Error(`daily_plan_items read failed: ${error.message}`)

  // Sorted here rather than in the query: `order('kind')` would sort ALPHABETICALLY, which puts
  // backups above picks and rejections above the parked list — the card's order is a product
  // decision, not the enum's spelling.
  const items = ((data ?? []) as unknown as DailyPlanItemRow[])
    .slice()
    .sort((a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || a.position - b.position)

  return { plan, items }
}

/** The order the card reads in: what we are doing, what we could swap in, what we passed over. */
const KIND_ORDER: Record<DailyPlanItemRow['kind'], number> = {
  pick: 0,
  backup: 1,
  rejected: 2,
  parked: 3,
}

export interface TodayForWorkspace {
  routine: EditorialRoutineRow
  /** The routine's local date for `instant`. The card's heading, and the claim key. */
  planDate: string
  /** `null` when the morning run has not claimed today yet — which is a state the card renders. */
  today: PlanWithItems | null
}

/**
 * What the Today page shows for a workspace right now.
 *
 * Returns `null` only when the workspace has NO routine — that is the "set up my newsroom" state and
 * it is different from "the routine exists and has not run yet", which returns a routine and a null
 * plan. Collapsing the two would offer the setup interview to a client who already completed it.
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
  return { routine, planDate, today }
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
 * ── The CAS, and the race it cannot close ──
 * The plan must be `proposed`; decisions on a confirmed plan are not decisions, they are edits to a
 * record of what was decided. PostgREST cannot express "update this item if its PLAN is proposed" in
 * one statement, so the plan status is checked before the write and RE-CHECKED after it. If it moved
 * in between, {@link confirmPlan} won: its own item write is authoritative and this returns
 * `plan_not_proposed` rather than claiming a success the row does not reflect. The window is the
 * width of one UPDATE and the losing direction is "your last tap did not land", which the refreshed
 * card shows.
 *
 * ── Swap ──
 * The backup is claimed ATOMICALLY (`swapped_from_item_id IS NULL` in the predicate), so two taps on
 * the same backup for two different picks cannot both win. It inherits the replaced pick's position
 * and its slot: the slot belongs to the day's schedule, not to the story that was going to fill it.
 * A pick whose decision moves away from `swap` releases whichever backup it held.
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
      .is('swapped_from_item_id', null)
      .select(ITEM_COLUMNS)
      .maybeSingle()

    if (claimed.error) throw new Error(`daily_plan_items swap claim failed: ${claimed.error.message}`)
    if (!claimed.data) return { ok: false, reason: 'backup_unavailable' }
    swappedIn = claimed.data as unknown as DailyPlanItemRow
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
    .select(ITEM_COLUMNS)
    .maybeSingle()

  if (updated.error) {
    if (swappedIn) await releaseBackup(client, swappedIn.id)
    throw new Error(`daily_plan_items decision write failed: ${updated.error.message}`)
  }
  if (!updated.data) {
    if (swappedIn) await releaseBackup(client, swappedIn.id)
    return { ok: false, reason: 'item_not_found' }
  }

  // The pick previously held a different backup: release it, or it stays effective alongside the
  // new one and the day quietly gains a piece.
  if (item.swapped_with_item_id && item.swapped_with_item_id !== swappedIn?.id) {
    await releaseBackup(client, item.swapped_with_item_id)
  }

  const stillProposed = await readPlanBy(client, { planId: item.plan_id })
  if (!stillProposed || stillProposed.status !== 'proposed') {
    return { ok: false, reason: 'plan_not_proposed' }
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
 * would need it to have been stored somewhere, and backups are a two-item list whose order is
 * cosmetic — inventing a column to preserve it would cost more than the shuffle it prevents. The
 * slot IS cleared, because a slot on an item nothing is going to fill is a lie the sweep would read.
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
 * PURE, and shared: the card renders from this, the confirmation queues from it, and the execution
 * sweep works from it. Three implementations of "which of these are we doing" is how a client's card
 * and their Instagram account start disagreeing.
 *
 *   * a `pick` whose decision is `keep` OR NOT YET SET — the default is action (§8a), and an
 *     unanswered pick at confirmation time is a kept one
 *   * a `backup` that was swapped in (`swapped_from_item_id` set), at the position it inherited
 *
 * A dropped pick, a swapped-OUT pick, an un-swapped backup, a rejection and a parked story are all
 * excluded. Nothing here reads `execution_status`: this answers "what was decided", and the
 * execution state is what happened to that decision afterwards.
 */
export function effectivePicks(planWithItems: PlanWithItems): DailyPlanItemRow[] {
  return planWithItems.items
    .filter((item) => {
      if (item.kind === 'pick') return item.decision === 'keep' || item.decision === null
      if (item.kind === 'backup') return item.swapped_from_item_id !== null
      return false
    })
    .sort((a, b) => a.position - b.position)
}

// ─── Confirmation ────────────────────────────────────────────────────────────────────────────────

export type ConfirmPlanResult =
  | { confirmed: true; plan: DailyPlanRow; queued: DailyPlanItemRow[]; held: DailyPlanItemRow[] }
  /** The plan was not `proposed`. A second confirm loses here — this is the CAS, not a check. */
  | { confirmed: false; reason: 'not_proposed' }

/**
 * Lock the day's decisions, by a human or by the 11:00 silence sweep.
 *
 * ── The plan CAS comes first ──
 * `status = 'proposed'` is the claim. A second confirm — a client tapping Confirm at 10:59:59 while
 * the sweep runs — loses here and writes nothing, so a day cannot be confirmed twice with two
 * different actors on the record.
 *
 * ── The rules, exactly ──
 *  1. Every pick with NO decision becomes `keep`. `auto_approved` is set only under `silence`; a
 *     human who taps Confirm has approved, and marking their picks auto-approved would corrupt the
 *     one number §7 says will tell us whether D5 was wrong.
 *  2. An effective piece carrying `risk_flag`, under `silence`, is HELD (`risk_flagged_on_silence`)
 *     — §7's narrowing, and the reason D5 was accepted at all. This applies to a swapped-in backup
 *     as much as to a pick: the flag is about the story, not about which list it came from.
 *  3. The remaining effective pieces are QUEUED in position order until `silenceCap` is reached
 *     under silence; the rest are held (`silence_cap`). Held-for-risk pieces do not consume the cap,
 *     because the cap counts what silence PUBLISHES.
 *  4. Dropped picks, swapped-OUT picks and un-swapped backups are `cancelled` — the decision is
 *     locked, none of them can be executed, and leaving them `pending` would mean the plan never
 *     reaches `completed`.
 *
 * ── Why the item writes CAS on `pending` ──
 * The plan flips first, so a crash between the two leaves a confirmed plan with pending items. Every
 * item write is conditional on `execution_status = 'pending'`, which makes re-running this function
 * on an already-confirmed plan a safe repair rather than a second round of state changes. That is
 * also why the CAS refusal above returns before touching any item.
 */
export async function confirmPlan(
  client: SupabaseClient,
  params: {
    planId: string
    kind: ConfirmationKind
    actorUserId?: string | null
    /** The routine's `silence_cap`. Ignored for a human confirm — the human decided. */
    silenceCap: number
  },
): Promise<ConfirmPlanResult> {
  const { planId, kind, silenceCap } = params
  const actorUserId = params.actorUserId ?? null
  const bySilence = kind === 'silence'
  const now = new Date().toISOString()

  const claimed = await client
    .from('daily_plans')
    .update({
      status: 'confirmed',
      confirmation_kind: kind,
      confirmed_by: bySilence ? null : actorUserId,
      confirmed_at: now,
    })
    .eq('id', planId)
    .eq('status', 'proposed')
    .select(PLAN_COLUMNS)
    .maybeSingle()

  if (claimed.error) throw new Error(`daily_plans confirm failed: ${claimed.error.message}`)
  if (!claimed.data) return { confirmed: false, reason: 'not_proposed' }

  const plan = claimed.data as unknown as DailyPlanRow

  const loaded = await getPlanWithItems(client, { planId })
  const items = loaded?.items ?? []

  const effective = effectivePicks({ plan, items })
  const effectiveIds = new Set(effective.map((item) => item.id))

  const queued: DailyPlanItemRow[] = []
  const held: DailyPlanItemRow[] = []
  const events: PlanEventInput[] = []
  let queuedUnderSilence = 0

  for (const item of effective) {
    const patch: Record<string, unknown> = {}

    // Rule 1 — the unanswered default.
    if (item.decision === null) {
      patch.decision = 'keep'
      patch.auto_approved = bySilence
      patch.decided_by = bySilence ? null : actorUserId
      patch.decided_at = now
    }

    let target: ItemExecutionStatus = 'queued'
    let heldReason: string | null = null

    if (bySilence && item.risk_flag) {
      // Rule 2 — §7's narrowing.
      target = 'held'
      heldReason = HELD_REASONS.riskFlaggedOnSilence
    } else if (bySilence && queuedUnderSilence >= silenceCap) {
      // Rule 3 — the hard daily cap on what silence may publish.
      target = 'held'
      heldReason = HELD_REASONS.silenceCap
    } else if (bySilence) {
      queuedUnderSilence += 1
    }

    patch.execution_status = target
    patch.held_reason = heldReason

    const written = await patchPendingItem(client, item.id, patch)
    if (!written) continue

    if (target === 'held') {
      held.push(written)
      events.push({
        planId,
        itemId: item.id,
        workspaceId: item.client_workspace_id,
        eventType: 'held',
        actorKind: 'silence',
        payload: { held_reason: heldReason, headline: item.headline },
      })
    } else {
      queued.push(written)
      events.push({
        planId,
        itemId: item.id,
        workspaceId: item.client_workspace_id,
        eventType: 'execution_queued',
        actorKind: bySilence ? 'silence' : 'human',
        actorUserId: bySilence ? null : actorUserId,
        payload: { slot_at: written.slot_at, format: written.format, headline: item.headline },
      })
    }
  }

  // Rule 4 — everything that was decided against.
  for (const item of items) {
    if (effectiveIds.has(item.id)) continue
    const isDecidedAgainst =
      (item.kind === 'pick' && (item.decision === 'drop' || item.decision === 'swap')) ||
      (item.kind === 'backup' && item.swapped_from_item_id === null)
    if (!isDecidedAgainst) continue

    const written = await patchPendingItem(client, item.id, {
      execution_status: 'cancelled',
    })
    if (!written) continue

    events.push({
      planId,
      itemId: item.id,
      workspaceId: item.client_workspace_id,
      eventType: 'cancelled',
      actorKind: bySilence ? 'silence' : 'human',
      actorUserId: bySilence ? null : actorUserId,
      payload: { kind: item.kind, decision: item.decision, headline: item.headline },
    })
  }

  await recordEvent(client, {
    planId,
    workspaceId: plan.client_workspace_id,
    eventType: bySilence ? 'confirmed_silence' : 'confirmed_human',
    actorKind: bySilence ? 'silence' : 'human',
    actorUserId: bySilence ? null : actorUserId,
    payload: {
      queued: queued.length,
      held: held.length,
      silence_cap: bySilence ? silenceCap : null,
    },
  })

  for (const event of events) await recordEvent(client, event)

  return { confirmed: true, plan, queued, held }
}

/**
 * Apply a patch to an item ONLY while it is still `pending`.
 *
 * Returns `null` when it was not — which is how re-running {@link confirmPlan} after a crash repairs
 * the items it never reached without re-deciding the ones it did.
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
  },
): Promise<DailyPlanItemRow | null> {
  const { itemId, from, to } = params
  if (from.length === 0) throw new Error('transitionItemExecution requires at least one `from` status')

  const { data, error } = await client
    .from('daily_plan_items')
    .update({ ...(params.patch ?? {}), execution_status: to })
    .eq('id', itemId)
    .in('execution_status', from)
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
 * Append one row to a plan's audit trail.
 *
 * Logs rather than throws. That is a real trade and it is made deliberately: every caller writes an
 * event AFTER the state change it describes, so throwing here would turn a lost audit row into a
 * failed confirmation — the piece would still be queued, the plan still confirmed, and the caller
 * would report an error for work that succeeded. A missing event is recoverable from the rows it
 * describes; an aborted confirmation halfway through its item writes is not.
 */
export async function recordEvent(client: SupabaseClient, event: PlanEventInput): Promise<boolean> {
  const { error } = await client.from('daily_plan_events').insert({
    plan_id: event.planId,
    item_id: event.itemId ?? null,
    client_workspace_id: event.workspaceId,
    event_type: event.eventType,
    actor_kind: event.actorKind,
    actor_user_id: event.actorUserId ?? null,
    payload: (event.payload ?? {}) as unknown as Record<string, unknown>,
  })

  if (error) {
    console.error('[plan-store] failed to record a plan event', {
      planId: event.planId,
      eventType: event.eventType,
      error: error.message,
    })
    return false
  }
  return true
}

// ─── Cancellation ────────────────────────────────────────────────────────────────────────────────

export interface CancelPlanResult {
  plan: DailyPlanRow | null
  cancelledItems: DailyPlanItemRow[]
}

/**
 * Stop a day: everything not already finished becomes `cancelled`, and so does the plan.
 *
 * Called when a routine is paused or archived mid-day, and when a workspace is archived. `published`,
 * `failed` and `cancelled` items are left exactly as they are — a piece that already went out cannot
 * be un-published by a status column, and recording it as cancelled would make the weekly review
 * under-count what the client's account actually posted.
 */
export async function cancelUnexecutedItems(
  client: SupabaseClient,
  planId: string,
  reason: string,
  actor: { kind: EventActorKind; userId?: string | null },
): Promise<CancelPlanResult> {
  const plan = await readPlanBy(client, { planId })
  if (!plan) return { plan: null, cancelledItems: [] }

  const cancelled = await client
    .from('daily_plan_items')
    .update({
      execution_status: 'cancelled',
      failure_reason: reason.trim().slice(0, 1000) || null,
    })
    .eq('plan_id', planId)
    .not('execution_status', 'in', '("published","failed","cancelled")')
    .select(ITEM_COLUMNS)

  if (cancelled.error) throw new Error(`daily_plan_items cancel failed: ${cancelled.error.message}`)
  const cancelledItems = (cancelled.data ?? []) as unknown as DailyPlanItemRow[]

  const updatedPlan = await client
    .from('daily_plans')
    .update({ status: 'cancelled', completed_at: new Date().toISOString(), failure_reason: reason })
    .eq('id', planId)
    .not('status', 'in', '("cancelled","completed")')
    .select(PLAN_COLUMNS)
    .maybeSingle()

  if (updatedPlan.error) throw new Error(`daily_plans cancel failed: ${updatedPlan.error.message}`)

  await recordEvent(client, {
    planId,
    workspaceId: plan.client_workspace_id,
    eventType: 'cancelled',
    actorKind: actor.kind,
    actorUserId: actor.userId ?? null,
    payload: { reason, items_cancelled: cancelledItems.length },
  })

  return {
    plan: ((updatedPlan.data as DailyPlanRow | null) ?? plan),
    cancelledItems,
  }
}
