import type { SupabaseClient } from '@supabase/supabase-js'

import type { DailyPlanItemRow, DailyPlanRow, EditorialRoutineRow } from '@/types/database'

import { assessPackThinness } from './morning-pack'
import { assembleMorningPack, readRecentPicks } from './morning-pack-loader'
import { askTheModel, validateAndSource, type MorningRunDeps } from './morning-run'
import { loadWorkspaceOutletTrust } from './outlet-reputability'
import { ITEM_COLUMNS, PLAN_COLUMNS, getPlanWithItems, hasRefusedOutlet, recordEvent, writeRefreshedItems } from './plan-store'
import { finishRoutineRun, startRoutineRun } from './run-store'
import { localDateFor, slotAtFor } from './time'
import { HELD_REASONS, needsFinishedVideoApproval } from './types'
import { OWNER_REFRESHES_PER_DAY, REFRESH_LOCK_STALE_MS, refreshRecordOf, refreshSince, type RefreshRecord } from './refresh-state'

/**
 * ENG-1072 — refresh today's card hours after the morning card, without touching settings.
 *
 * Andre, 6 Oct 2026: "sometimes i want to refresh the cards say 8 hours or 10 hours after the last
 * card is updated without waiting for the next day." Decided with him the same day:
 *
 *  - a Refresh button on Today; nothing runs by itself;
 *  - it reads only what the watched accounts posted since the last card, on a bar scaled to each
 *    post's age, and never offers again a story already on today's card;
 *  - it offers up to the routine's pieces-a-day number of new stories, each WAITING for a person's
 *    Approve — never approved by silence, the deadline or a sweep;
 *  - the stories nobody decided on are replaced at once; posted, made, being-made and person-chosen
 *    ones stay (`supersede_for_refresh`);
 *  - an approved story takes the next free posting time today; with none left it is made and waits
 *    in the Content Library for a person to post it;
 *  - staff refresh without limit; an owner twice a day, and a refresh that finds nothing new does
 *    not count.
 *
 * The same pipeline as the morning (pack → model → validator → two-source gate), so the two cannot
 * drift; only the window, the bar and the scan charge key differ (`AssembleMorningPackInput.refresh`).
 */

export type RefreshRefusal =
  | 'paused'
  | 'no_card'
  | 'planning'
  | 'cancelled'
  | 'use_run_now'
  | 'refresh_limit'
  | 'refresh_running'

const REFUSAL_COPY: Record<RefreshRefusal, string> = {
  paused: 'This newsroom is paused. Resume it to refresh today’s card.',
  no_card: 'There is no card for today yet.',
  planning: 'Today’s card is still being made. Try again in a few minutes.',
  cancelled: 'Today’s card was cancelled.',
  use_run_now: 'Today’s card never finished. Make it again from the setup page first.',
  refresh_limit: `You have used today’s ${OWNER_REFRESHES_PER_DAY} refreshes. The card refreshes itself tomorrow morning.`,
  refresh_running: 'A refresh is already running. It takes about three minutes.',
}

export class RefreshRefusedError extends Error {
  constructor(readonly code: RefreshRefusal) {
    super(REFUSAL_COPY[code])
    this.name = 'RefreshRefusedError'
  }
}

/**
 * Check the refresh may run, and take the card's lock. Synchronous in the route, so a refusal reaches
 * the person at once; the run itself happens after the response.
 */
export async function beginRefresh(
  client: SupabaseClient,
  input: { routine: EditorialRoutineRow; now: Date; byStaff: boolean },
): Promise<{ plan: DailyPlanRow; lockedAt: string }> {
  const { routine, now } = input
  if (routine.status !== 'active') throw new RefreshRefusedError('paused')
  const today = await getPlanWithItems(client, { routineId: routine.id, planDate: localDateFor(routine, now) })
  if (!today) throw new RefreshRefusedError('no_card')
  const { plan } = today
  if (plan.status === 'planning') throw new RefreshRefusedError('planning')
  if (plan.status === 'cancelled') throw new RefreshRefusedError('cancelled')
  // A failed morning that never proposed belongs to the morning's own retry (and staff run-now's
  // reclaim). A refresh writing onto it would race that reclaim.
  if (plan.status === 'failed' && !plan.proposed_at) throw new RefreshRefusedError('use_run_now')
  if (!input.byStaff && (refreshRecordOf(plan).owner_refreshes ?? 0) >= OWNER_REFRESHES_PER_DAY) {
    throw new RefreshRefusedError('refresh_limit')
  }

  const lockedAt = now.toISOString()
  const stale = new Date(now.getTime() - REFRESH_LOCK_STALE_MS).toISOString()
  const { data, error } = await client
    .from('daily_plans')
    .update({ refreshing_since: lockedAt })
    .eq('id', plan.id)
    .or(`refreshing_since.is.null,refreshing_since.lt.${stale}`)
    .select(PLAN_COLUMNS)
    .maybeSingle()
  if (error) throw new Error(`refresh lock failed: ${error.message}`)
  if (!data) throw new RefreshRefusedError('refresh_running')
  const locked = data as unknown as DailyPlanRow
  // The allowance again, on the row the lock returned: a refresh that finished between the read
  // above and the lock has counted by now, and the first read could not see it.
  if (!input.byStaff && (refreshRecordOf(locked).owner_refreshes ?? 0) >= OWNER_REFRESHES_PER_DAY) {
    await client.from('daily_plans').update({ refreshing_since: null }).eq('id', plan.id).eq('refreshing_since', lockedAt)
    throw new RefreshRefusedError('refresh_limit')
  }
  return { plan: locked, lockedAt }
}

export type RefreshOutcome =
  | { outcome: 'refreshed'; added: number; replaced: number }
  | { outcome: 'nothing_new' }
  | { outcome: 'failed'; reason: string }
  | { outcome: 'plan_moved' }

/**
 * The refresh itself. Never throws: whatever happens is recorded on the card (`context.last_refresh`)
 * and the lock is cleared, so the card never sits on "Refreshing…" with nothing to show for it.
 */
export async function runRefresh(
  client: SupabaseClient,
  input: {
    routine: EditorialRoutineRow
    plan: DailyPlanRow
    lockedAt: string
    now: Date
    actorUserId: string
    byStaff: boolean
    deps?: MorningRunDeps
  },
): Promise<RefreshOutcome> {
  const { routine, plan, now } = input
  const record = refreshRecordOf(plan)
  /** Today's refreshes so far, this one included — a record, not a key (the key is `lockedAt`). */
  const seq = (record.refresh_count ?? 0) + 1
  const since = refreshSince(plan)
  const run = await startRoutineRun(client, {
    routineId: routine.id,
    workspaceId: routine.client_workspace_id,
    planId: plan.id,
    kind: 'refresh',
  }).catch(() => null)

  let result: RefreshOutcome = { outcome: 'failed', reason: 'did not finish' }
  let credits = 0
  let vendorCalls = 0
  try {
    const { data: todayRows } = await client.from('daily_plan_items').select('headline').eq('plan_id', plan.id)
    const recentPicks = [
      ...new Set([
        ...((todayRows ?? []) as { headline: string | null }[]).map((row) => row.headline ?? '').filter(Boolean),
        ...(await readRecentPicks(client, routine.client_workspace_id, now)),
      ]),
    ]
    const pack = await (input.deps?.assemblePack ?? assembleMorningPack)(client, {
      routine,
      planDate: plan.plan_date,
      now,
      planId: plan.id,
      attempt: plan.attempt,
      refresh: { since, key: input.lockedAt },
      io: { recentPicks },
    })
    credits = pack.creditsCharged
    vendorCalls = pack.vendorCalls

    if (assessPackThinness(pack).thin) {
      result = { outcome: 'nothing_new' }
    } else {
      const asked = await askTheModel(pack, input.deps)
      vendorCalls += asked.attempts
      if (!asked.ok) {
        result = { outcome: 'failed', reason: asked.reason }
      } else {
        const { validated } = await validateAndSource(client, { pack, routine, response: asked.response, now, deps: input.deps })
        if (validated.thinDay || validated.picks.length === 0) {
          result = { outcome: 'nothing_new' }
        } else {
          const written = await writeRefreshedItems(client, plan.id, { picks: validated.picks, refreshedAt: now })
          result = written.written
            ? { outcome: 'refreshed', added: written.inserted.length, replaced: written.replaced.length }
            : { outcome: 'plan_moved' }
        }
      }
    }
  } catch (error) {
    result = { outcome: 'failed', reason: error instanceof Error ? error.message : String(error) }
    console.error('[refresh] run failed', { planId: plan.id, error: result.reason })
  }

  const counted = result.outcome === 'refreshed' && !input.byStaff
  await recordRefresh(client, plan.id, {
    refresh_count: seq,
    ...(counted ? { owner_refreshes: (record.owner_refreshes ?? 0) + 1 } : {}),
    ...(result.outcome === 'refreshed' ? { last_card_at: now.toISOString() } : {}),
    last_refresh: {
      at: now.toISOString(),
      outcome: result.outcome,
      since: since.toISOString(),
      ...(result.outcome === 'refreshed' ? { new: result.added, replaced: result.replaced } : {}),
    },
  }, input.lockedAt)
  await recordEvent(client, {
    planId: plan.id,
    workspaceId: plan.client_workspace_id,
    eventType: 'refreshed',
    actorKind: 'human',
    actorUserId: input.actorUserId,
    payload: { ...result, counted, by_staff: input.byStaff, since: since.toISOString(), seq },
  })
  await finishRoutineRun(client, run?.id, {
    status: result.outcome === 'failed' ? 'failed' : 'succeeded',
    ...(result.outcome === 'failed' ? { error: result.reason } : {}),
    summary: { outcome: result.outcome },
    cost: { credits, vendor_calls: vendorCalls },
  }).catch(() => false)
  return result
}

/** Merge the refresh record into the card's context and release the lock this refresh took. */
async function recordRefresh(client: SupabaseClient, planId: string, patch: RefreshRecord, lockedAt: string) {
  const { data } = await client.from('daily_plans').select('context').eq('id', planId).maybeSingle()
  const context = { ...(((data as { context?: unknown } | null)?.context ?? {}) as Record<string, unknown>), ...patch }
  const { error } = await client.from('daily_plans').update({ context }).eq('id', planId)
  if (error) console.error('[refresh] context write failed', { planId, error: error.message })
  // Only OUR lock: a stale one taken over by a later refresh is that refresh's to clear.
  await client.from('daily_plans').update({ refreshing_since: null }).eq('id', planId).eq('refreshing_since', lockedAt)
}

export type ApproveRefusal = 'not_waiting' | 'not_today' | 'paused' | 'cancelled' | 'outlet_refused' | 'moved'

const APPROVE_COPY: Record<ApproveRefusal, string> = {
  not_waiting: 'This story is no longer waiting for approval.',
  not_today: 'Only today’s refreshed stories can be approved.',
  paused: 'This newsroom is paused. Resume it to approve stories.',
  cancelled: 'Today’s card was cancelled.',
  outlet_refused: 'You said one of the websites behind this story cannot be trusted, so it cannot be approved.',
  moved: 'This story changed while you were approving it. Have another look.',
}

export class ApproveRefusedError extends Error {
  constructor(readonly code: ApproveRefusal) {
    super(APPROVE_COPY[code])
    this.name = 'ApproveRefusedError'
  }
}

/**
 * A person approves one refreshed story. It takes the next free posting time today; with none left
 * it is made and waits in the Content Library for them to post it (Andre, 6 Oct). A website behind
 * it they have not yet answered about keeps it held for that question; one they refused blocks it.
 * The approval is the person's own (`decided_by`), so no silence rule ever applies to it.
 */
export async function approveRefreshedItem(
  client: SupabaseClient,
  input: { routine: EditorialRoutineRow; itemId: string; actorUserId: string; now: Date },
): Promise<{ item: DailyPlanItemRow; slotAt: string | null; waitingFor: 'nothing' | 'outlet_answer' | 'video_watch' }> {
  const { routine, now } = input
  const { data: itemRow, error } = await client
    .from('daily_plan_items')
    .select(ITEM_COLUMNS)
    .eq('id', input.itemId)
    .eq('client_workspace_id', routine.client_workspace_id)
    .maybeSingle()
  if (error) throw new Error(`item read failed: ${error.message}`)
  const item = itemRow as unknown as DailyPlanItemRow | null
  if (!item || item.execution_status !== 'held' || item.held_reason !== HELD_REASONS.refreshAwaitingApproval) {
    throw new ApproveRefusedError('not_waiting')
  }
  if (routine.status !== 'active') throw new ApproveRefusedError('paused')
  const today = await getPlanWithItems(client, { routineId: routine.id, planDate: localDateFor(routine, now) })
  if (!today || today.plan.id !== item.plan_id) throw new ApproveRefusedError('not_today')
  const { plan, items } = today
  if (plan.status === 'cancelled' || plan.status === 'planning') throw new ApproveRefusedError('cancelled')

  const material = { ...((item.material ?? {}) as Record<string, unknown>) }
  const pending = Array.isArray(material.pending_outlets) ? (material.pending_outlets as { host: string }[]) : []
  const trust = pending.length > 0 ? await loadWorkspaceOutletTrust(client, routine.client_workspace_id) : new Map<string, boolean>()
  if (hasRefusedOutlet(item) || pending.some((outlet) => trust.get(outlet.host) === false)) {
    throw new ApproveRefusedError('outlet_refused')
  }
  const stillPending = pending.filter((outlet) => trust.get(outlet.host) !== true)
  if (stillPending.length > 0) material.pending_outlets = stillPending
  else delete material.pending_outlets
  // ENG-1131 — also a backup standing in for an unreadable story: the same "a person approved this
  // after the card" fact every reader of this field needs (answerable, idle probe, outlet trust).
  material.approved_after_refresh_at = now.toISOString()

  const slot = nextFreeSlot(routine, plan, items, now)
  // ENG-1030 — approving the STORY is not approving the video: a video waits for a person to watch it.
  const videoUnwatched = needsFinishedVideoApproval(item.format) && item.video_approved_at == null
  const patch: Record<string, unknown> = {
    material,
    decision: 'keep',
    decided_by: input.actorUserId,
    decided_at: now.toISOString(),
    auto_approved: false,
    slot_time: slot?.time ?? null,
    slot_at: slot?.at ?? null,
    execution_status: stillPending.length > 0 || videoUnwatched ? 'held' : 'queued',
    held_reason: stillPending.length > 0
      ? HELD_REASONS.outletTrustPending
      : videoUnwatched ? HELD_REASONS.videoNotWatched : null,
  }
  const { data: updated, error: writeError } = await client
    .from('daily_plan_items')
    .update(patch)
    .eq('id', item.id)
    .eq('updated_at', item.updated_at)
    .select(ITEM_COLUMNS)
    .maybeSingle()
  if (writeError) throw new Error(`item ${item.id} approve failed: ${writeError.message}`)
  if (!updated) throw new ApproveRefusedError('moved')

  // Two Approves at once can read the same free time. The later one moves to the next free time.
  let finalSlot = slot
  if (slot) finalSlot = await settleSlotClash(client, { routine, plan, itemId: item.id, slot, now })

  // A card the completion sweep closed (or one that was empty) is reopened, so the sweep follows the
  // piece out and closes the card again afterwards — the outlet-trust release does the same. Done for
  // a story still waiting on a website too, so that answer can release it. Matched on the status SET,
  // not the one read earlier: the sweep may have closed the card since.
  await client.from('daily_plans').update({ status: 'executing' }).eq('id', plan.id).in('status', ['completed', 'empty', 'failed'])
  await recordEvent(client, {
    planId: plan.id,
    itemId: item.id,
    workspaceId: plan.client_workspace_id,
    eventType: 'decision_set',
    actorKind: 'human',
    actorUserId: input.actorUserId,
    payload: { decision: 'keep', via: material.replaces_unreadable ? 'replacement' : 'refresh', slot_at: finalSlot?.at ?? null, headline: item.headline },
  })
  return {
    item: updated as unknown as DailyPlanItemRow,
    slotAt: finalSlot?.at ?? null,
    waitingFor: stillPending.length > 0 ? 'outlet_answer' : videoUnwatched ? 'video_watch' : 'nothing',
  }
}

/**
 * After writing a slot, check no other live story on the card took the same time in the same moment.
 * If one did and it is not ours to keep (the lower id keeps it, so both sides agree), move ours to the
 * next free time, or to none.
 */
async function settleSlotClash(
  client: SupabaseClient,
  input: { routine: EditorialRoutineRow; plan: DailyPlanRow; itemId: string; slot: { time: string; at: string }; now: Date; depth?: number },
): Promise<{ time: string; at: string } | null> {
  const { data } = await client.from('daily_plan_items').select(ITEM_COLUMNS).eq('plan_id', input.plan.id)
  const items = (data ?? []) as unknown as DailyPlanItemRow[]
  const minute = (time: string | null | undefined) => (time ?? '').slice(0, 5)
  const ours = items.find((other) => other.id === input.itemId)
  // Who keeps a contested time is decided by a fact BOTH sides read the same way: the earlier
  // decision keeps it (a story with no decision time was there first), ties by id. Whichever Approve
  // checks last sees the other and moves; one that checked first and saw nobody keeps (review r2).
  const before = (a: DailyPlanItemRow, b: DailyPlanItemRow) => {
    const at = (row: DailyPlanItemRow) => (row.decided_at ? Date.parse(row.decided_at) : Number.NEGATIVE_INFINITY)
    return at(a) !== at(b) ? at(a) < at(b) : a.id < b.id
  }
  const rival = items.find((other) =>
    other.id !== input.itemId
    && (other.kind === 'pick' || other.kind === 'backup')
    && other.execution_status !== 'cancelled'
    && other.execution_status !== 'failed'
    && minute(other.slot_time) === minute(input.slot.time),
  )
  if (!rival || !ours || before(ours, rival)) return input.slot
  const next = nextFreeSlot(input.routine, input.plan, items.filter((other) => other.id !== input.itemId), input.now)
  await client
    .from('daily_plan_items')
    .update({ slot_time: next?.time ?? null, slot_at: next?.at ?? null })
    .eq('id', input.itemId)
  // The time moved to may itself be contested by a third Approve: settle again, a bounded number of times.
  return next && (input.depth ?? 0) < 3 ? settleSlotClash(client, { ...input, slot: next, depth: (input.depth ?? 0) + 1 }) : next
}

/** The routine's next posting time today that is still ahead and no live story already has. */
export function nextFreeSlot(
  routine: Pick<EditorialRoutineRow, 'slot_times'>,
  plan: Pick<DailyPlanRow, 'timezone' | 'plan_date'>,
  items: readonly Pick<DailyPlanItemRow, 'kind' | 'execution_status' | 'slot_time'>[],
  now: Date,
): { time: string; at: string } | null {
  // `HH:MM` either side: a stored `time` reads back with seconds, a routine fixture may not.
  const minute = (time: string | null | undefined) => (time ?? '').slice(0, 5)
  const taken = new Set(
    items
      .filter((item) => (item.kind === 'pick' || item.kind === 'backup') && item.execution_status !== 'cancelled' && item.execution_status !== 'failed')
      .map((item) => minute(item.slot_time))
      .filter(Boolean),
  )
  for (const time of [...(routine.slot_times ?? [])].sort()) {
    if (taken.has(minute(time))) continue
    const at = slotAtFor({ timezone: plan.timezone }, plan.plan_date, time)
    if (at && at.getTime() > now.getTime()) return { time, at: at.toISOString() }
  }
  return null
}
