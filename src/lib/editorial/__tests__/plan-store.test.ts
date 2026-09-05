import { beforeEach, describe, expect, it } from 'vitest'

import {
  cancelUnexecutedItems,
  claimPlanForDate,
  confirmPlan,
  effectivePicks,
  getPlanWithItems,
  setItemDecision,
  transitionItemExecution,
  writeProposedPlan,
} from '../plan-store'
import { FakeSupabase, fakeClient, type FakeRow } from './fake-supabase'

/**
 * ENG-531 — what confirmation actually does to a day.
 *
 * §6a collision 1: "A HUMAN ALWAYS APPROVES" was a written product decision whose implementation
 * was DELETED, with `auto-approve-removed.test.ts` pinning the absence. D5 reverses it on a
 * 2.5-hour clock, and §7 bought that reversal with two narrowings — a risk-flagged piece is held on
 * silence, and silence may publish no more than `silence_cap` pieces. Those narrowings are the only
 * thing standing between an unopened card and a client's live Instagram account, so each of them
 * gets a test that fails if it is removed.
 *
 * The client here is a small real database (`fake-supabase.ts`), not a mock returning canned rows:
 * every claim in this file is a compare-and-set, and a mock would agree with an implementation that
 * had dropped every `.eq()`.
 */

const WS = 'ws-1'
const ROUTINE = { id: 'routine-1', client_workspace_id: WS, timezone: 'Asia/Dubai' }
const HUMAN = '11111111-1111-4111-8111-111111111111'

let db: FakeSupabase

function seed(): FakeSupabase {
  return new FakeSupabase({
    editorial_routines: [
      {
        id: ROUTINE.id,
        client_workspace_id: WS,
        owner_user_id: HUMAN,
        status: 'active',
        timezone: 'Asia/Dubai',
        morning_time: '08:30:00',
        deadline_time: '11:00:00',
        silence_cap: 3,
      },
    ],
  })
}

function draft(headline: string, extra: Record<string, unknown> = {}) {
  return {
    headline,
    reason: `because ${headline}`,
    sources: [],
    risk_flag: false,
    material: {},
    ...extra,
  } as never
}

/** Claim a day and propose `picks` picks plus `backups` backups. Returns the plan id. */
async function proposedPlan(options: {
  picks: Record<string, unknown>[]
  backups?: Record<string, unknown>[]
  rejected?: Record<string, unknown>[]
}): Promise<string> {
  const claim = await claimPlanForDate(fakeClient(db), {
    routine: ROUTINE,
    planDate: '2026-09-07',
    deadlineAt: new Date('2026-09-07T07:00:00Z'),
  })
  if (!claim.claimed) throw new Error('expected a fresh claim')

  const written = await writeProposedPlan(fakeClient(db), claim.plan.id, {
    picks: options.picks.map((p, i) => draft(`pick ${i + 1}`, { slot_time: '13:00:00', ...p })),
    backups: (options.backups ?? []).map((b, i) => draft(`backup ${i + 1}`, b)),
    rejected: (options.rejected ?? []).map((r, i) => draft(`rejected ${i + 1}`, r)),
    parked: [],
  })
  if (!written.written) throw new Error('expected the proposal to be written')
  return claim.plan.id
}

const itemsOf = (planId: string): FakeRow[] =>
  db.rows('daily_plan_items').filter((i) => i.plan_id === planId)
const byHeadline = (planId: string, headline: string): FakeRow =>
  itemsOf(planId).find((i) => i.headline === headline)!
const eventTypes = (planId: string): string[] =>
  db.rows('daily_plan_events').filter((e) => e.plan_id === planId).map((e) => String(e.event_type))

beforeEach(() => {
  db = seed()
})

describe('claimPlanForDate', () => {
  it('inserts first and reads a 23505 as ALREADY CLAIMED', async () => {
    const first = await claimPlanForDate(fakeClient(db), {
      routine: ROUTINE,
      planDate: '2026-09-07',
      deadlineAt: new Date('2026-09-07T07:00:00Z'),
    })
    expect(first.claimed).toBe(true)

    const second = await claimPlanForDate(fakeClient(db), {
      routine: ROUTINE,
      planDate: '2026-09-07',
      deadlineAt: new Date('2026-09-07T07:00:00Z'),
    })
    // Two Vercel cron sweeps in one minute is a normal event, not a fault. Both must not write.
    expect(second.claimed).toBe(false)
    if (second.claimed) throw new Error('unreachable')
    expect(second.existing.id).toBe(first.claimed ? first.plan.id : '')
    expect(db.rows('daily_plans')).toHaveLength(1)
  })

  it('lands as `planning`, which renders no card', async () => {
    const claim = await claimPlanForDate(fakeClient(db), {
      routine: ROUTINE,
      planDate: '2026-09-07',
      deadlineAt: new Date('2026-09-07T07:00:00Z'),
    })
    expect(claim.claimed && claim.plan.status).toBe('planning')
  })
})

describe('writeProposedPlan', () => {
  it('resolves slot_at from the plan date and the plan timezone', async () => {
    const planId = await proposedPlan({ picks: [{ slot_time: '21:00:00' }] })
    // 21:00 Dubai on 2026-09-07 is 17:00Z. The sweep compares an instant; the card shows the local
    // time. Deriving one from the other at each site is how they start disagreeing.
    expect(byHeadline(planId, 'pick 1').slot_at).toBe('2026-09-07T17:00:00.000Z')
  })

  it('refuses a plan that is no longer `planning`, and leaves no items behind', async () => {
    const planId = await proposedPlan({ picks: [{}] })
    const before = itemsOf(planId).length

    const again = await writeProposedPlan(fakeClient(db), planId, {
      picks: [draft('a second set')],
      backups: [],
      rejected: [],
      parked: [],
    })

    expect(again).toEqual({ written: false, reason: 'not_planning' })
    // The cleanup is what stops a retry stacking a second set of picks on one plan and the card
    // showing every story twice.
    expect(itemsOf(planId)).toHaveLength(before)
    expect(itemsOf(planId).some((i) => i.headline === 'a second set')).toBe(false)
  })

  it('writes a `proposed` event with the counts', async () => {
    const planId = await proposedPlan({ picks: [{}, {}], backups: [{}], rejected: [{}, {}, {}] })
    const event = db.rows('daily_plan_events').find((e) => e.event_type === 'proposed')!
    expect(event.payload).toMatchObject({ picks: 2, backups: 1, rejected: 3, thin_day: false })
  })
})

describe('effectivePicks', () => {
  it('counts kept picks, unanswered picks and swapped-in backups; nothing else', async () => {
    const planId = await proposedPlan({ picks: [{}, {}, {}], backups: [{}] })
    const items = itemsOf(planId)

    const kept = items.find((i) => i.headline === 'pick 1')!
    const dropped = items.find((i) => i.headline === 'pick 2')!
    const swappedOut = items.find((i) => i.headline === 'pick 3')!
    const backup = items.find((i) => i.headline === 'backup 1')!

    kept.decision = 'keep'
    dropped.decision = 'drop'
    swappedOut.decision = 'swap'
    swappedOut.swapped_with_item_id = backup.id
    backup.swapped_from_item_id = swappedOut.id
    backup.position = swappedOut.position

    const loaded = (await getPlanWithItems(fakeClient(db), { planId }))!
    const effective = effectivePicks(loaded).map((i) => i.headline)

    // pick 1 kept, pick 2 dropped, pick 3 swapped OUT, backup 1 swapped IN.
    expect(effective).toEqual(['pick 1', 'backup 1'])
  })

  it('treats an unanswered pick as kept — the default is ACTION', async () => {
    const planId = await proposedPlan({ picks: [{}, {}] })
    const loaded = (await getPlanWithItems(fakeClient(db), { planId }))!
    expect(loaded.items.every((i) => i.decision === null)).toBe(true)
    expect(effectivePicks(loaded)).toHaveLength(2)
  })
})

describe('setItemDecision', () => {
  it('makes a backup effective and gives it the replaced pick’s position and slot', async () => {
    const planId = await proposedPlan({ picks: [{ slot_time: '17:00:00' }], backups: [{}] })
    const pick = byHeadline(planId, 'pick 1')
    const backup = byHeadline(planId, 'backup 1')

    const result = await setItemDecision(fakeClient(db), {
      itemId: String(pick.id),
      decision: 'swap',
      actorUserId: HUMAN,
      swappedWithItemId: String(backup.id),
    })

    expect(result.ok).toBe(true)
    expect(backup.swapped_from_item_id).toBe(pick.id)
    // The slot belongs to the day's schedule, not to the story that was going to fill it.
    expect(backup.position).toBe(pick.position)
    expect(backup.slot_time).toBe('17:00:00')
    expect(backup.slot_at).toBe(pick.slot_at)

    const loaded = (await getPlanWithItems(fakeClient(db), { planId }))!
    expect(effectivePicks(loaded).map((i) => i.headline)).toEqual(['backup 1'])
  })

  it('refuses to swap in a backup that another pick already claimed', async () => {
    const planId = await proposedPlan({ picks: [{}, {}], backups: [{}] })
    const [pickOne, pickTwo] = [byHeadline(planId, 'pick 1'), byHeadline(planId, 'pick 2')]
    const backup = byHeadline(planId, 'backup 1')

    const first = await setItemDecision(fakeClient(db), {
      itemId: String(pickOne.id),
      decision: 'swap',
      actorUserId: HUMAN,
      swappedWithItemId: String(backup.id),
    })
    const second = await setItemDecision(fakeClient(db), {
      itemId: String(pickTwo.id),
      decision: 'swap',
      actorUserId: HUMAN,
      swappedWithItemId: String(backup.id),
    })

    expect(first.ok).toBe(true)
    expect(second).toEqual({ ok: false, reason: 'backup_unavailable' })
    expect(pickTwo.decision).toBeNull()
  })

  it('releases the backup when the pick stops being a swap', async () => {
    const planId = await proposedPlan({ picks: [{}], backups: [{}] })
    const pick = byHeadline(planId, 'pick 1')
    const backup = byHeadline(planId, 'backup 1')

    await setItemDecision(fakeClient(db), {
      itemId: String(pick.id),
      decision: 'swap',
      actorUserId: HUMAN,
      swappedWithItemId: String(backup.id),
    })
    await setItemDecision(fakeClient(db), { itemId: String(pick.id), decision: 'keep', actorUserId: HUMAN })

    // Left attached, the backup stays effective ALONGSIDE the pick and the day silently gains a piece.
    expect(backup.swapped_from_item_id).toBeNull()
    expect(pick.swapped_with_item_id).toBeNull()
    const loaded = (await getPlanWithItems(fakeClient(db), { planId }))!
    expect(effectivePicks(loaded).map((i) => i.headline)).toEqual(['pick 1'])
  })

  it('requires a backup id for a swap, and refuses a non-pick', async () => {
    const planId = await proposedPlan({ picks: [{}], backups: [{}] })
    const pick = byHeadline(planId, 'pick 1')
    const backup = byHeadline(planId, 'backup 1')

    expect(await setItemDecision(fakeClient(db), { itemId: String(pick.id), decision: 'swap', actorUserId: HUMAN }))
      .toEqual({ ok: false, reason: 'backup_required' })
    expect(await setItemDecision(fakeClient(db), { itemId: String(backup.id), decision: 'drop', actorUserId: HUMAN }))
      .toEqual({ ok: false, reason: 'not_a_pick' })
    expect(await setItemDecision(fakeClient(db), { itemId: 'nope', decision: 'drop', actorUserId: HUMAN }))
      .toEqual({ ok: false, reason: 'item_not_found' })
  })

  it('refuses a decision once the plan is no longer proposed', async () => {
    const planId = await proposedPlan({ picks: [{}] })
    await confirmPlan(fakeClient(db), { planId, kind: 'human', actorUserId: HUMAN, silenceCap: 3 })

    const pick = byHeadline(planId, 'pick 1')
    // Decisions on a confirmed plan are not decisions; they are edits to a record of what was decided.
    expect(await setItemDecision(fakeClient(db), { itemId: String(pick.id), decision: 'drop', actorUserId: HUMAN }))
      .toEqual({ ok: false, reason: 'plan_not_proposed' })
  })
})

describe('confirmPlan — silence', () => {
  it('HOLDS a risk-flagged pick instead of publishing it unread', async () => {
    // §7's narrowing, and the reason D5 was accepted at all. Deleting this behaviour makes an
    // unopened card publish a story the agent itself said it was unsure about.
    const planId = await proposedPlan({ picks: [{}, { risk_flag: true, risk_note: 'contradicted' }] })

    const result = await confirmPlan(fakeClient(db), { planId, kind: 'silence', silenceCap: 3 })
    expect(result.confirmed).toBe(true)
    if (!result.confirmed) throw new Error('unreachable')

    expect(result.queued.map((i) => i.headline)).toEqual(['pick 1'])
    expect(result.held.map((i) => i.headline)).toEqual(['pick 2'])
    expect(result.held[0].held_reason).toBe('risk_flagged_on_silence')
    expect(result.held[0].execution_status).toBe('held')
    expect(eventTypes(planId)).toContain('held')
    expect(eventTypes(planId)).toContain('confirmed_silence')
  })

  it('marks every unanswered pick auto_approved — that is the number §7 says will judge D5', async () => {
    const planId = await proposedPlan({ picks: [{}, {}] })
    const result = await confirmPlan(fakeClient(db), { planId, kind: 'silence', silenceCap: 3 })
    if (!result.confirmed) throw new Error('unreachable')

    expect(result.queued.every((i) => i.auto_approved)).toBe(true)
    expect(result.queued.every((i) => i.decision === 'keep')).toBe(true)
    expect(result.plan.confirmation_kind).toBe('silence')
    expect(result.plan.confirmed_by).toBeNull()
  })

  it('HOLDS the fourth piece when the silence cap is three', async () => {
    // The hard daily cap: a runaway plan must not post four pieces to an account nobody is watching.
    const planId = await proposedPlan({ picks: [{}, {}, {}, {}] })

    const result = await confirmPlan(fakeClient(db), { planId, kind: 'silence', silenceCap: 3 })
    if (!result.confirmed) throw new Error('unreachable')

    expect(result.queued.map((i) => i.headline)).toEqual(['pick 1', 'pick 2', 'pick 3'])
    expect(result.held.map((i) => i.headline)).toEqual(['pick 4'])
    expect(result.held[0].held_reason).toBe('silence_cap')
  })

  it('does not let a risk-held piece consume the cap', async () => {
    // The cap counts what silence PUBLISHES. Charging a held piece against it would hold a second
    // piece for a slot the first one never used.
    const planId = await proposedPlan({ picks: [{ risk_flag: true }, {}, {}] })

    const result = await confirmPlan(fakeClient(db), { planId, kind: 'silence', silenceCap: 2 })
    if (!result.confirmed) throw new Error('unreachable')

    expect(result.held.map((i) => i.headline)).toEqual(['pick 1'])
    expect(result.queued.map((i) => i.headline)).toEqual(['pick 2', 'pick 3'])
  })

  it('publishes nothing at all when the cap is zero', async () => {
    const planId = await proposedPlan({ picks: [{}, {}] })
    const result = await confirmPlan(fakeClient(db), { planId, kind: 'silence', silenceCap: 0 })
    if (!result.confirmed) throw new Error('unreachable')

    expect(result.queued).toHaveLength(0)
    expect(result.held.map((i) => i.held_reason)).toEqual(['silence_cap', 'silence_cap'])
  })
})

describe('confirmPlan — a human', () => {
  it('NEVER sets auto_approved', async () => {
    // A human tapped Confirm. Marking their picks auto-approved would corrupt the one measurement
    // §7 says will tell us whether D5 was the wrong call.
    const planId = await proposedPlan({ picks: [{}, {}] })
    const result = await confirmPlan(fakeClient(db), { planId, kind: 'human', actorUserId: HUMAN, silenceCap: 3 })
    if (!result.confirmed) throw new Error('unreachable')

    expect(result.queued.every((i) => i.auto_approved === false)).toBe(true)
    expect(result.queued.every((i) => i.decided_by === HUMAN)).toBe(true)
    expect(result.plan.confirmed_by).toBe(HUMAN)
    expect(result.plan.confirmation_kind).toBe('human')
    expect(eventTypes(planId)).toContain('confirmed_human')
  })

  it('queues a risk-flagged pick — the narrowing is about SILENCE, not about risk', async () => {
    const planId = await proposedPlan({ picks: [{ risk_flag: true }] })
    const result = await confirmPlan(fakeClient(db), { planId, kind: 'human', actorUserId: HUMAN, silenceCap: 3 })
    if (!result.confirmed) throw new Error('unreachable')

    expect(result.held).toHaveLength(0)
    expect(result.queued.map((i) => i.headline)).toEqual(['pick 1'])
  })

  it('ignores the silence cap — the human decided', async () => {
    const planId = await proposedPlan({ picks: [{}, {}, {}, {}] })
    const result = await confirmPlan(fakeClient(db), { planId, kind: 'human', actorUserId: HUMAN, silenceCap: 1 })
    if (!result.confirmed) throw new Error('unreachable')

    expect(result.queued).toHaveLength(4)
    expect(result.held).toHaveLength(0)
  })

  it('CANCELS a dropped pick', async () => {
    const planId = await proposedPlan({ picks: [{}, {}] })
    const dropped = byHeadline(planId, 'pick 2')
    await setItemDecision(fakeClient(db), { itemId: String(dropped.id), decision: 'drop', actorUserId: HUMAN })

    const result = await confirmPlan(fakeClient(db), { planId, kind: 'human', actorUserId: HUMAN, silenceCap: 3 })
    if (!result.confirmed) throw new Error('unreachable')

    expect(result.queued.map((i) => i.headline)).toEqual(['pick 1'])
    expect(dropped.execution_status).toBe('cancelled')
    expect(result.held).toHaveLength(0)
  })

  it('queues a swapped-in backup and cancels the pick it replaced', async () => {
    const planId = await proposedPlan({ picks: [{}], backups: [{}, {}] })
    const pick = byHeadline(planId, 'pick 1')
    const backup = byHeadline(planId, 'backup 1')
    const unusedBackup = byHeadline(planId, 'backup 2')

    await setItemDecision(fakeClient(db), {
      itemId: String(pick.id),
      decision: 'swap',
      actorUserId: HUMAN,
      swappedWithItemId: String(backup.id),
    })

    const result = await confirmPlan(fakeClient(db), { planId, kind: 'human', actorUserId: HUMAN, silenceCap: 3 })
    if (!result.confirmed) throw new Error('unreachable')

    expect(result.queued.map((i) => i.headline)).toEqual(['backup 1'])
    expect(pick.execution_status).toBe('cancelled')
    // An un-swapped backup can never be executed once decisions are locked; leaving it `pending`
    // would mean the plan never reaches `completed`.
    expect(unusedBackup.execution_status).toBe('cancelled')
  })

  it('leaves the rejection list alone — it is the audit surface, not a decision', async () => {
    const planId = await proposedPlan({ picks: [{}], rejected: [{}, {}] })
    await confirmPlan(fakeClient(db), { planId, kind: 'human', actorUserId: HUMAN, silenceCap: 3 })

    const rejected = itemsOf(planId).filter((i) => i.kind === 'rejected')
    expect(rejected).toHaveLength(2)
    expect(rejected.every((i) => i.execution_status === 'pending')).toBe(true)
  })
})

describe('confirmPlan — the CAS', () => {
  it('a second confirm loses and writes nothing', async () => {
    // A client tapping Confirm at 10:59:59 while the sweep runs. Exactly one of them may win, or
    // the day is confirmed twice with two different actors on the record.
    const planId = await proposedPlan({ picks: [{}] })

    const first = await confirmPlan(fakeClient(db), { planId, kind: 'human', actorUserId: HUMAN, silenceCap: 3 })
    expect(first.confirmed).toBe(true)

    const eventsBefore = eventTypes(planId).length
    const second = await confirmPlan(fakeClient(db), { planId, kind: 'silence', silenceCap: 0 })

    expect(second).toEqual({ confirmed: false, reason: 'not_proposed' })
    const plan = db.rows('daily_plans').find((p) => p.id === planId)!
    expect(plan.confirmation_kind).toBe('human')
    expect(plan.confirmed_by).toBe(HUMAN)
    // The refusal returns BEFORE touching any item, so the losing silence confirm cannot have
    // held the piece the human just queued.
    expect(byHeadline(planId, 'pick 1').execution_status).toBe('queued')
    expect(eventTypes(planId)).toHaveLength(eventsBefore)
  })

  it('re-running against a plan whose items were already moved does not re-decide them', async () => {
    // The plan flips before the item writes, so a crash in between leaves a confirmed plan with
    // pending items. Every item write CASes on `pending`, which makes a repair run safe.
    const planId = await proposedPlan({ picks: [{}] })
    await confirmPlan(fakeClient(db), { planId, kind: 'human', actorUserId: HUMAN, silenceCap: 3 })

    const item = byHeadline(planId, 'pick 1')
    await transitionItemExecution(fakeClient(db), {
      itemId: String(item.id),
      from: ['queued'],
      to: 'published',
      patch: { published_url: 'https://instagram.example/p/1' },
    })

    // Force the plan back to `proposed` the way only a bug or a manual edit could, then confirm again.
    db.rows('daily_plans').find((p) => p.id === planId)!.status = 'proposed'
    const again = await confirmPlan(fakeClient(db), { planId, kind: 'silence', silenceCap: 0 })
    expect(again.confirmed).toBe(true)

    // The published piece is untouched: it was not `pending`.
    expect(item.execution_status).toBe('published')
    expect(item.held_reason).toBeNull()
  })
})

describe('transitionItemExecution', () => {
  it('moves a row only from a state you named, and reports a no-op as null', async () => {
    const planId = await proposedPlan({ picks: [{}] })
    await confirmPlan(fakeClient(db), { planId, kind: 'human', actorUserId: HUMAN, silenceCap: 3 })
    const item = byHeadline(planId, 'pick 1')

    const moved = await transitionItemExecution(fakeClient(db), {
      itemId: String(item.id),
      from: ['queued'],
      to: 'making',
    })
    expect(moved?.execution_status).toBe('making')

    // The second sweep must be able to tell "I moved it" from "someone else already did", or it
    // charges for a second render.
    const again = await transitionItemExecution(fakeClient(db), {
      itemId: String(item.id),
      from: ['queued'],
      to: 'making',
    })
    expect(again).toBeNull()
  })

  it('refuses an empty `from` list rather than moving a row from anywhere', async () => {
    await expect(
      transitionItemExecution(fakeClient(db), { itemId: 'x', from: [], to: 'made' }),
    ).rejects.toThrow(/at least one/)
  })
})

describe('cancelUnexecutedItems', () => {
  it('cancels everything unfinished and leaves published, failed and cancelled alone', async () => {
    const planId = await proposedPlan({ picks: [{}, {}, {}] })
    await confirmPlan(fakeClient(db), { planId, kind: 'human', actorUserId: HUMAN, silenceCap: 3 })

    const published = byHeadline(planId, 'pick 1')
    const failed = byHeadline(planId, 'pick 2')
    await transitionItemExecution(fakeClient(db), { itemId: String(published.id), from: ['queued'], to: 'published' })
    await transitionItemExecution(fakeClient(db), { itemId: String(failed.id), from: ['queued'], to: 'failed' })

    const result = await cancelUnexecutedItems(fakeClient(db), planId, 'routine paused', { kind: 'human', userId: HUMAN })

    // A piece that already went out cannot be un-published by a status column, and recording it as
    // cancelled would make the weekly review under-count what the account actually posted.
    expect(published.execution_status).toBe('published')
    expect(failed.execution_status).toBe('failed')
    expect(byHeadline(planId, 'pick 3').execution_status).toBe('cancelled')
    expect(result.cancelledItems.map((i) => i.headline)).toEqual(['pick 3'])
    expect(result.plan?.status).toBe('cancelled')
    expect(eventTypes(planId)).toContain('cancelled')
  })
})
