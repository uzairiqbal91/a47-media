import { beforeEach, describe, expect, it } from 'vitest'

import {
  ITEM_COLUMNS,
  MAX_PLAN_ATTEMPTS,
  cancelUnexecutedItems,
  claimPlanForDate,
  confirmPlan,
  decideConfirmation,
  effectivePicks,
  getPlanWithItems,
  getTodayPlanForWorkspace,
  markPlanFailed,
  setItemDecision,
  transitionItemExecution,
  writeProposedPlan,
} from '../plan-store'
import { FakeSupabase, fakeClient, type FakeRow } from './fake-supabase'
import type { DailyPlanItemRow } from '@/types/database'

/**
 * ENG-531 — what confirmation actually does to a day.
 *
 * §6a collision 1: "A HUMAN ALWAYS APPROVES" was a written product decision whose implementation
 * was DELETED, with `auto-approve-removed.test.ts` pinning the absence. D5 reverses it on a
 * 2.5-hour clock, and §7 bought that reversal with two narrowings — a risk-flagged piece NOBODY
 * LOOKED AT is held on silence, and silence may publish no more than `silence_cap` pieces. Those
 * narrowings are the only thing standing between an unopened card and a client's live Instagram
 * account, so each of them gets a test that fails if it is removed.
 *
 * The client here is a small real database (`fake-supabase.ts`), not a mock returning canned rows:
 * every claim in this file is a compare-and-set, and a mock would agree with an implementation that
 * had dropped every `.eq()`.
 */

const WS = 'ws-1'
const ROUTINE = { id: 'routine-1', client_workspace_id: WS, timezone: 'Asia/Dubai' }
const HUMAN = '11111111-1111-4111-8111-111111111111'
const PLAN_DATE = '2026-09-07'
const DEADLINE = new Date('2026-09-07T07:00:00Z')

let db: FakeSupabase

function seed(): FakeSupabase {
  return new FakeSupabase({
    client_workspaces: [{ id: WS, created_by: HUMAN, archived_at: null }],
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
        deadline_silence_action: 'publish',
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

async function proposedPlan(options: {
  picks: Record<string, unknown>[]
  backups?: Record<string, unknown>[]
  rejected?: Record<string, unknown>[]
}): Promise<string> {
  const claim = await claimPlanForDate(fakeClient(db), {
    routine: ROUTINE,
    planDate: PLAN_DATE,
    deadlineAt: DEADLINE,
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

/** A minimal item row for the pure-function tests. Only the fields the rules actually read. */
function item(overrides: Partial<DailyPlanItemRow> & { id: string }): DailyPlanItemRow {
  return {
    kind: 'pick',
    position: 1,
    decision: null,
    swapped_from_item_id: null,
    swapped_with_item_id: null,
    decided_by: null,
    risk_flag: false,
    execution_status: 'pending',
    ...overrides,
  } as DailyPlanItemRow
}

beforeEach(() => {
  db = seed()
})

describe('claimPlanForDate', () => {
  it('inserts first and reads a 23505 as ALREADY CLAIMED', async () => {
    const first = await claimPlanForDate(fakeClient(db), { routine: ROUTINE, planDate: PLAN_DATE, deadlineAt: DEADLINE })
    expect(first.claimed).toBe(true)

    const second = await claimPlanForDate(fakeClient(db), { routine: ROUTINE, planDate: PLAN_DATE, deadlineAt: DEADLINE })
    // Two Vercel cron sweeps in one minute is a normal event, not a fault. Both must not write.
    expect(second.claimed).toBe(false)
    if (second.claimed) throw new Error('unreachable')
    expect(second.existing.id).toBe(first.claimed ? first.plan.id : '')
    expect(db.rows('daily_plans')).toHaveLength(1)
  })

  it('lands as `planning` on attempt 1, which renders no card', async () => {
    const claim = await claimPlanForDate(fakeClient(db), { routine: ROUTINE, planDate: PLAN_DATE, deadlineAt: DEADLINE })
    if (!claim.claimed) throw new Error('unreachable')
    expect(claim.plan.status).toBe('planning')
    expect(claim.plan.attempt).toBe(1)
    expect(claim.reclaimed).toBe(false)
  })

  it('writes the RESOLVED timezone, and records what was asked for when it fell back', async () => {
    // A typo'd zone stored on the plan makes every later reader fall back to UTC independently,
    // with nothing anywhere saying the day boundary moved four hours.
    const claim = await claimPlanForDate(fakeClient(db), {
      routine: { ...ROUTINE, timezone: 'Mars/Olympus_Mons' },
      planDate: PLAN_DATE,
      deadlineAt: DEADLINE,
    })
    if (!claim.claimed) throw new Error('unreachable')
    expect(claim.plan.timezone).toBe('UTC')
    expect(claim.plan.context).toEqual({ timezone_requested: 'Mars/Olympus_Mons' })
  })

  it('leaves `context` empty when the zone was fine', async () => {
    const claim = await claimPlanForDate(fakeClient(db), { routine: ROUTINE, planDate: PLAN_DATE, deadlineAt: DEADLINE })
    if (!claim.claimed) throw new Error('unreachable')
    expect(claim.plan.context).toEqual({})
  })

  it('RECLAIMS a failed morning run, so a crash costs an attempt and not the day', async () => {
    // `(routine_id, plan_date)` UNIQUE is permanent, so without the reclaim a crashed 08:30 run
    // means the client simply gets no card, ever, for that date.
    const first = await claimPlanForDate(fakeClient(db), { routine: ROUTINE, planDate: PLAN_DATE, deadlineAt: DEADLINE })
    if (!first.claimed) throw new Error('unreachable')
    await markPlanFailed(fakeClient(db), first.plan.id, 'the model timed out')

    const second = await claimPlanForDate(fakeClient(db), { routine: ROUTINE, planDate: PLAN_DATE, deadlineAt: DEADLINE })
    expect(second.claimed).toBe(true)
    if (!second.claimed) throw new Error('unreachable')
    expect(second.reclaimed).toBe(true)
    expect(second.plan.status).toBe('planning')
    expect(second.plan.attempt).toBe(2)
    expect(second.plan.failure_reason).toBeNull()
    expect(db.rows('daily_plans')).toHaveLength(1)
  })

  it('gives up after three attempts rather than burning a scan every minute', async () => {
    let planId = ''
    for (let attempt = 1; attempt <= MAX_PLAN_ATTEMPTS; attempt += 1) {
      const claim = await claimPlanForDate(fakeClient(db), { routine: ROUTINE, planDate: PLAN_DATE, deadlineAt: DEADLINE })
      if (!claim.claimed) throw new Error(`attempt ${attempt} should have claimed`)
      planId = claim.plan.id
      await markPlanFailed(fakeClient(db), planId, 'broke again')
    }

    const fourth = await claimPlanForDate(fakeClient(db), { routine: ROUTINE, planDate: PLAN_DATE, deadlineAt: DEADLINE })
    expect(fourth.claimed).toBe(false)
    if (fourth.claimed) throw new Error('unreachable')
    expect(fourth.existing.attempt).toBe(MAX_PLAN_ATTEMPTS)
    expect(fourth.existing.status).toBe('failed')
  })

  it('never reclaims a plan that already showed a card', async () => {
    // Its items carry decisions. Re-running the morning would overwrite what the client chose.
    const planId = await proposedPlan({ picks: [{}] })
    db.row('daily_plans', planId)!.status = 'failed'

    const again = await claimPlanForDate(fakeClient(db), { routine: ROUTINE, planDate: PLAN_DATE, deadlineAt: DEADLINE })
    expect(again.claimed).toBe(false)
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

  it('MERGES its context onto the claim’s, keeping the timezone record', async () => {
    const claim = await claimPlanForDate(fakeClient(db), {
      routine: { ...ROUTINE, timezone: 'Nope/Nope' },
      planDate: PLAN_DATE,
      deadlineAt: DEADLINE,
    })
    if (!claim.claimed) throw new Error('unreachable')

    const written = await writeProposedPlan(fakeClient(db), claim.plan.id, {
      picks: [draft('pick 1')],
      backups: [],
      rejected: [],
      parked: [],
      context: { candidate_count: 12 },
    })
    if (!written.written) throw new Error('unreachable')

    expect(written.plan.context).toEqual({ timezone_requested: 'Nope/Nope', candidate_count: 12 })
  })

  it('writes a `proposed` event with the counts and the attempt', async () => {
    const planId = await proposedPlan({ picks: [{}, {}], backups: [{}], rejected: [{}, {}, {}] })
    const event = db.rows('daily_plan_events').find((e) => e.event_type === 'proposed')!
    expect(event.payload).toMatchObject({ picks: 2, backups: 1, rejected: 3, thin_day: false, attempt: 1 })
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
    expect(effectivePicks(loaded).map((i) => i.headline)).toEqual(['pick 1', 'backup 1'])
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

  it('is IDEMPOTENT for the same swap submitted twice', async () => {
    // A double tap, or a retried request. Re-claiming the backup would fail its own
    // `swapped_from_item_id IS NULL` predicate and tell the client the backup they already chose is
    // unavailable.
    const planId = await proposedPlan({ picks: [{}], backups: [{}] })
    const pick = byHeadline(planId, 'pick 1')
    const backup = byHeadline(planId, 'backup 1')
    const args = {
      itemId: String(pick.id),
      decision: 'swap' as const,
      actorUserId: HUMAN,
      swappedWithItemId: String(backup.id),
    }

    expect((await setItemDecision(fakeClient(db), args)).ok).toBe(true)
    const second = await setItemDecision(fakeClient(db), args)

    expect(second.ok).toBe(true)
    if (!second.ok) throw new Error('unreachable')
    expect(second.swappedIn?.id).toBe(backup.id)
    expect(backup.swapped_from_item_id).toBe(pick.id)
    const loaded = (await getPlanWithItems(fakeClient(db), { planId }))!
    expect(effectivePicks(loaded).map((i) => i.headline)).toEqual(['backup 1'])
  })

  it('refuses to swap in a backup that another pick already claimed', async () => {
    const planId = await proposedPlan({ picks: [{}, {}], backups: [{}] })
    const [pickOne, pickTwo] = [byHeadline(planId, 'pick 1'), byHeadline(planId, 'pick 2')]
    const backup = byHeadline(planId, 'backup 1')

    const first = await setItemDecision(fakeClient(db), {
      itemId: String(pickOne.id), decision: 'swap', actorUserId: HUMAN, swappedWithItemId: String(backup.id),
    })
    const second = await setItemDecision(fakeClient(db), {
      itemId: String(pickTwo.id), decision: 'swap', actorUserId: HUMAN, swappedWithItemId: String(backup.id),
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
      itemId: String(pick.id), decision: 'swap', actorUserId: HUMAN, swappedWithItemId: String(backup.id),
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
    await confirmPlan(fakeClient(db), { planId, kind: 'human', actorUserId: HUMAN, silenceCap: 3, silenceAction: 'publish' })

    const pick = byHeadline(planId, 'pick 1')
    // Decisions on a confirmed plan are not decisions; they are edits to a record of what was decided.
    expect(await setItemDecision(fakeClient(db), { itemId: String(pick.id), decision: 'drop', actorUserId: HUMAN }))
      .toEqual({ ok: false, reason: 'plan_not_proposed' })
  })

  it('cannot corrupt a QUEUED row when a tap lands after the confirm', async () => {
    // The defect this test exists for: the plan read said `proposed`, the confirm then ran, and the
    // late write landed anyway — producing `decision: 'drop'` on a row carrying
    // `execution_status: 'queued'` and `auto_approved: true`. A piece the client had just dropped,
    // on its way to their account, with the record saying they dropped it.
    const planId = await proposedPlan({ picks: [{}] })
    const pick = byHeadline(planId, 'pick 1')

    // The race, staged precisely: the plan still reads `proposed` (so the pre-check passes), while
    // the confirm has already settled the ITEM. Only the item CAS can catch this.
    pick.execution_status = 'queued'
    pick.auto_approved = true
    db.row('daily_plans', planId)!.status = 'proposed'

    const result = await setItemDecision(fakeClient(db), {
      itemId: String(pick.id), decision: 'drop', actorUserId: HUMAN,
    })

    expect(result).toEqual({ ok: false, reason: 'plan_not_proposed' })
    expect(pick.decision).toBeNull()
    expect(pick.execution_status).toBe('queued')
  })

  it('releases a claimed backup when the pick write loses that same race', async () => {
    const planId = await proposedPlan({ picks: [{}], backups: [{}] })
    const pick = byHeadline(planId, 'pick 1')
    const backup = byHeadline(planId, 'backup 1')
    pick.execution_status = 'queued'

    const result = await setItemDecision(fakeClient(db), {
      itemId: String(pick.id), decision: 'swap', actorUserId: HUMAN, swappedWithItemId: String(backup.id),
    })

    expect(result).toEqual({ ok: false, reason: 'plan_not_proposed' })
    // Left attached, the backup would be effective for a decision that never landed.
    expect(backup.swapped_from_item_id).toBeNull()
    expect(backup.slot_at).toBeNull()
  })
})

describe('decideConfirmation — ENG-1030 a video posts only once a person approved the finished video', () => {
  const APPROVED = { video_approved_at: '2026-10-07T02:00:00Z', video_approved_by: HUMAN }

  it.each([
    ['silence', 'publish', null],
    ['silence', 'publish', 'keep'],
    ['silence', 'hold', 'keep'],
    ['silence', 'hold', null],
    ['human', 'publish', 'keep'],
  ] as const)('%s confirmation, routine set to %s, pick decision %s, video not approved → held "nobody watched"', (kind, action, decision) => {
    const video = item({ id: 'v', position: 1, format: 'clip_reel', decision, decided_by: decision ? HUMAN : null, video_approved_at: null })
    const [d] = decideConfirmation([video], kind, 3, action)
    expect(d).toMatchObject({ itemId: 'v', target: 'held', heldReason: 'video_not_watched' })
  })

  it.each([
    ['silence', 'publish'],
    ['silence', 'hold'],
    ['human', 'publish'],
  ] as const)('%s confirmation, routine set to %s, video approved → goes out, counted as a person\'s approval', (kind, action) => {
    const video = item({ id: 'v', position: 1, format: 'clip_reel', ...APPROVED })
    const [d] = decideConfirmation([video], kind, 3, action)
    expect(d.target).toBe('queued')
    expect(d.patch.auto_approved).toBe(false)
  })

  it('an approved video spends no silence slot, so the cap of 3 stays for carousels', () => {
    const items = [
      item({ id: 'v1', position: 1, format: 'clip_reel', ...APPROVED }),
      item({ id: 'v2', position: 2, format: 'clip_reel' }),
      item({ id: 'a', position: 3, format: 'carousel' }),
      item({ id: 'b', position: 4, format: 'carousel' }),
      item({ id: 'c', position: 5, format: 'carousel' }),
      item({ id: 'd', position: 6, format: 'carousel' }),
    ]
    const decisions = decideConfirmation(items, 'silence', 3, 'publish')
    expect(decisions.map((d) => [d.itemId, d.target, d.heldReason])).toEqual([
      ['v1', 'queued', null],
      ['v2', 'held', 'video_not_watched'],
      ['a', 'queued', null],
      ['b', 'queued', null],
      ['c', 'queued', null],
      ['d', 'held', 'silence_cap'],
    ])
  })

  it('an already-queued video from a crashed run does not eat a slot either', () => {
    const items = [
      item({ id: 'v', position: 1, format: 'clip_reel', execution_status: 'queued', ...APPROVED }),
      item({ id: 'a', position: 2, format: 'carousel' }),
    ]
    expect(decideConfirmation(items, 'silence', 1, 'publish').map((d) => d.target)).toEqual(['queued'])
  })

  it('a risk-flagged approved video is not held for silence — a person watched it', () => {
    const video = item({ id: 'v', position: 1, format: 'clip_reel', risk_flag: true, ...APPROVED })
    expect(decideConfirmation([video], 'silence', 3, 'publish')[0].target).toBe('queued')
  })

  it('carousels keep today\'s rules exactly', () => {
    const c = item({ id: 'c', position: 1, format: 'carousel' })
    expect(decideConfirmation([c], 'silence', 3, 'hold')[0].heldReason).toBe('no_approval')
    expect(decideConfirmation([c], 'silence', 3, 'publish')[0].target).toBe('queued')
  })
})

describe('decideConfirmation (pure)', () => {
  it('previews silence at fixed inputs — what the card can promise before 11:00', () => {
    const items = [
      item({ id: 'a', position: 1 }),
      item({ id: 'b', position: 2, risk_flag: true }),
      item({ id: 'c', position: 3 }),
      item({ id: 'd', position: 4 }),
    ]
    const decisions = decideConfirmation(items, 'silence', 2, 'publish')

    expect(decisions.map((d) => [d.itemId, d.target, d.heldReason])).toEqual([
      ['a', 'queued', null],
      ['b', 'held', 'risk_flagged_on_silence'],
      ['c', 'queued', null],
      ['d', 'held', 'silence_cap'],
    ])
  })

  it('sets decision + auto_approved on PICKS only', () => {
    // A swapped-in backup is not the thing that was decided — the pick it replaced is — so stamping
    // `keep`/`auto_approved` on it would record a HUMAN's swap as an unattended approval.
    const pick = item({ id: 'p', position: 1, decision: 'swap', decided_by: HUMAN, swapped_with_item_id: 'b' })
    const backup = item({ id: 'b', kind: 'backup', position: 1, swapped_from_item_id: 'p' })
    const decisions = decideConfirmation([pick, backup], 'silence', 3, 'publish')

    const backupDecision = decisions.find((d) => d.itemId === 'b')!
    expect(backupDecision.patch.decision).toBeUndefined()
    expect(backupDecision.patch.auto_approved).toBeUndefined()
    expect(backupDecision.target).toBe('queued')
  })

  it('does NOT hold a risk-flagged pick the client explicitly kept', () => {
    // Andre's rule: the narrowing exists because nobody looked at the card. A pick the client kept
    // has been looked at, so the flag has already been considered by a person.
    const touched = item({ id: 'kept', position: 1, risk_flag: true, decision: 'keep', decided_by: HUMAN })
    const untouched = item({ id: 'unread', position: 2, risk_flag: true })
    const decisions = decideConfirmation([touched, untouched], 'silence', 3, 'publish')

    expect(decisions.find((d) => d.itemId === 'kept')!.target).toBe('queued')
    expect(decisions.find((d) => d.itemId === 'unread')!.target).toBe('held')
  })

  it('does NOT hold a risk-flagged backup a human swapped in', () => {
    const pick = item({ id: 'p', position: 1, decision: 'swap', decided_by: HUMAN, swapped_with_item_id: 'b' })
    const backup = item({ id: 'b', kind: 'backup', position: 1, risk_flag: true, swapped_from_item_id: 'p' })
    const decisions = decideConfirmation([pick, backup], 'silence', 3, 'publish')

    expect(decisions.find((d) => d.itemId === 'b')!.target).toBe('queued')
  })

  it('counts already-settled pieces against the cap, so a repair cannot over-queue', () => {
    // The half-confirmed plan: two queued before the crash, cap of three. Only one more may go.
    const items = [
      item({ id: 'a', position: 1, execution_status: 'queued', decision: 'keep' }),
      item({ id: 'b', position: 2, execution_status: 'published', decision: 'keep' }),
      item({ id: 'c', position: 3 }),
      item({ id: 'd', position: 4 }),
    ]
    const decisions = decideConfirmation(items, 'silence', 3, 'publish')

    expect(decisions.map((d) => [d.itemId, d.target])).toEqual([
      ['c', 'queued'],
      ['d', 'held'],
    ])
  })

  it('ignores the cap and the risk rule for a human confirm', () => {
    const items = [
      item({ id: 'a', position: 1, risk_flag: true }),
      item({ id: 'b', position: 2 }),
      item({ id: 'c', position: 3 }),
    ]
    const decisions = decideConfirmation(items, 'human', 1, 'publish')

    expect(decisions.every((d) => d.target === 'queued')).toBe(true)
    expect(decisions.every((d) => d.patch.auto_approved === false)).toBe(true)
  })
})

describe('confirmPlan — silence', () => {
  it('HOLDS a risk-flagged pick nobody looked at instead of publishing it unread', async () => {
    const planId = await proposedPlan({ picks: [{}, { risk_flag: true, risk_note: 'contradicted' }] })

    const result = await confirmPlan(fakeClient(db), { planId, kind: 'silence', silenceCap: 3, silenceAction: 'publish' })
    expect(result.confirmed).toBe(true)
    if (!result.confirmed) throw new Error('unreachable')

    expect(result.queued.map((i) => i.headline)).toEqual(['pick 1'])
    expect(result.held.map((i) => i.headline)).toEqual(['pick 2'])
    expect(result.held[0].held_reason).toBe('risk_flagged_on_silence')
    expect(result.repaired).toBe(false)
    expect(eventTypes(planId)).toContain('held')
    expect(eventTypes(planId)).toContain('confirmed_silence')
  })

  it('marks every unanswered pick auto_approved — the number §7 says will judge D5', async () => {
    const planId = await proposedPlan({ picks: [{}, {}] })
    const result = await confirmPlan(fakeClient(db), { planId, kind: 'silence', silenceCap: 3, silenceAction: 'publish' })
    if (!result.confirmed) throw new Error('unreachable')

    expect(result.queued.every((i) => i.auto_approved)).toBe(true)
    expect(result.queued.every((i) => i.decision === 'keep')).toBe(true)
    expect(result.plan.confirmation_kind).toBe('silence')
    expect(result.plan.confirmed_by).toBeNull()
  })

  it('HOLDS the fourth piece when the silence cap is three', async () => {
    const planId = await proposedPlan({ picks: [{}, {}, {}, {}] })
    const result = await confirmPlan(fakeClient(db), { planId, kind: 'silence', silenceCap: 3, silenceAction: 'publish' })
    if (!result.confirmed) throw new Error('unreachable')

    expect(result.queued.map((i) => i.headline)).toEqual(['pick 1', 'pick 2', 'pick 3'])
    expect(result.held.map((i) => i.headline)).toEqual(['pick 4'])
    expect(result.held[0].held_reason).toBe('silence_cap')
  })

  it('does not let a risk-held piece consume the cap', async () => {
    const planId = await proposedPlan({ picks: [{ risk_flag: true }, {}, {}] })
    const result = await confirmPlan(fakeClient(db), { planId, kind: 'silence', silenceCap: 2, silenceAction: 'publish' })
    if (!result.confirmed) throw new Error('unreachable')

    expect(result.held.map((i) => i.headline)).toEqual(['pick 1'])
    expect(result.queued.map((i) => i.headline)).toEqual(['pick 2', 'pick 3'])
  })

  it('publishes nothing at all when the cap is zero', async () => {
    const planId = await proposedPlan({ picks: [{}, {}] })
    const result = await confirmPlan(fakeClient(db), { planId, kind: 'silence', silenceCap: 0, silenceAction: 'publish' })
    if (!result.confirmed) throw new Error('unreachable')

    expect(result.queued).toHaveLength(0)
    expect(result.held.map((i) => i.held_reason)).toEqual(['silence_cap', 'silence_cap'])
  })

  it('ENG-1007 — on a "don\'t post it" routine, holds EVERY pick nobody approved and approves none', async () => {
    const planId = await proposedPlan({ picks: [{}, { risk_flag: true }, {}] })
    // A Keep tap is not an approval of the day: kept, it is still held.
    const kept = byHeadline(planId, 'pick 3')
    await setItemDecision(fakeClient(db), { itemId: String(kept.id), decision: 'keep', actorUserId: HUMAN })

    const result = await confirmPlan(fakeClient(db), { planId, kind: 'silence', silenceCap: 3, silenceAction: 'hold' })
    if (!result.confirmed) throw new Error('unreachable')

    expect(result.queued).toHaveLength(0)
    expect(result.held.map((i) => [i.headline, i.held_reason])).toEqual([
      ['pick 1', 'no_approval'],
      ['pick 2', 'no_approval'],
      ['pick 3', 'no_approval'],
    ])
    // Nothing is recorded as approved — not by a person, not automatically.
    expect(result.held.every((i) => i.auto_approved === false)).toBe(true)
    expect(byHeadline(planId, 'pick 1').decision).toBeNull()
    expect(result.plan.confirmation_kind).toBe('silence')
    const confirmed = db.rows('daily_plan_events').find((e) => e.plan_id === planId && e.event_type === 'confirmed_silence')!
    expect(confirmed.payload).toMatchObject({ queued: 0, held: 3, silence_action: 'hold' })
  })

  it('ENG-1007 — a dropped pick is still cancelled, not held, on a "don\'t post it" routine', () => {
    const items = [item({ id: 'a', position: 1 }), item({ id: 'b', position: 2, decision: 'drop', decided_by: HUMAN })]
    const decisions = decideConfirmation(items, 'silence', 3, 'hold')

    expect(decisions.map((d) => [d.itemId, d.target, d.heldReason])).toEqual([
      ['a', 'held', 'no_approval'],
      ['b', 'cancelled', null],
    ])
    expect(decisions[0].patch).toEqual({ execution_status: 'held', held_reason: 'no_approval' })
  })

  it('ENG-1007 — a person who confirms is never held by the "don\'t post it" setting', () => {
    const items = [item({ id: 'a', position: 1 }), item({ id: 'b', position: 2, risk_flag: true })]
    const decisions = decideConfirmation(items, 'human', 3, 'hold')

    expect(decisions.every((d) => d.target === 'queued')).toBe(true)
  })

  it('queues a risk-flagged pick the client kept before going quiet', async () => {
    const planId = await proposedPlan({ picks: [{ risk_flag: true }] })
    const pick = byHeadline(planId, 'pick 1')
    await setItemDecision(fakeClient(db), { itemId: String(pick.id), decision: 'keep', actorUserId: HUMAN })

    const result = await confirmPlan(fakeClient(db), { planId, kind: 'silence', silenceCap: 3, silenceAction: 'publish' })
    if (!result.confirmed) throw new Error('unreachable')

    expect(result.held).toHaveLength(0)
    expect(result.queued.map((i) => i.headline)).toEqual(['pick 1'])
    // A pick the client answered is not an auto-approval, even when the sweep locked the day.
    expect(result.queued[0].auto_approved).toBe(false)
  })
})

describe('confirmPlan — a human', () => {
  it('NEVER sets auto_approved', async () => {
    const planId = await proposedPlan({ picks: [{}, {}] })
    const result = await confirmPlan(fakeClient(db), { planId, kind: 'human', actorUserId: HUMAN, silenceCap: 3, silenceAction: 'publish' })
    if (!result.confirmed) throw new Error('unreachable')

    expect(result.queued.every((i) => i.auto_approved === false)).toBe(true)
    expect(result.queued.every((i) => i.decided_by === HUMAN)).toBe(true)
    expect(result.plan.confirmed_by).toBe(HUMAN)
    expect(result.plan.confirmation_kind).toBe('human')
    expect(eventTypes(planId)).toContain('confirmed_human')
  })

  it('queues a risk-flagged pick — the narrowing is about SILENCE, not about risk', async () => {
    const planId = await proposedPlan({ picks: [{ risk_flag: true }] })
    const result = await confirmPlan(fakeClient(db), { planId, kind: 'human', actorUserId: HUMAN, silenceCap: 3, silenceAction: 'publish' })
    if (!result.confirmed) throw new Error('unreachable')

    expect(result.held).toHaveLength(0)
    expect(result.queued.map((i) => i.headline)).toEqual(['pick 1'])
  })

  it('ignores the silence cap — the human decided', async () => {
    const planId = await proposedPlan({ picks: [{}, {}, {}, {}] })
    const result = await confirmPlan(fakeClient(db), { planId, kind: 'human', actorUserId: HUMAN, silenceCap: 1, silenceAction: 'publish' })
    if (!result.confirmed) throw new Error('unreachable')

    expect(result.queued).toHaveLength(4)
    expect(result.held).toHaveLength(0)
  })

  it('CANCELS a dropped pick', async () => {
    const planId = await proposedPlan({ picks: [{}, {}] })
    const dropped = byHeadline(planId, 'pick 2')
    await setItemDecision(fakeClient(db), { itemId: String(dropped.id), decision: 'drop', actorUserId: HUMAN })

    const result = await confirmPlan(fakeClient(db), { planId, kind: 'human', actorUserId: HUMAN, silenceCap: 3, silenceAction: 'publish' })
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
      itemId: String(pick.id), decision: 'swap', actorUserId: HUMAN, swappedWithItemId: String(backup.id),
    })

    const result = await confirmPlan(fakeClient(db), { planId, kind: 'human', actorUserId: HUMAN, silenceCap: 3, silenceAction: 'publish' })
    if (!result.confirmed) throw new Error('unreachable')

    expect(result.queued.map((i) => i.headline)).toEqual(['backup 1'])
    expect(pick.execution_status).toBe('cancelled')
    // An un-swapped backup can never be executed once decisions are locked; leaving it `pending`
    // would mean the plan never reaches `completed`.
    expect(unusedBackup.execution_status).toBe('cancelled')
    // And it is NOT stamped with a decision — the pick it replaced carries the human's choice.
    expect(backup.decision).toBeNull()
    expect(backup.auto_approved).toBe(false)
  })

  it('leaves the rejection list alone — it is the audit surface, not a decision', async () => {
    const planId = await proposedPlan({ picks: [{}], rejected: [{}, {}] })
    await confirmPlan(fakeClient(db), { planId, kind: 'human', actorUserId: HUMAN, silenceCap: 3, silenceAction: 'publish' })

    const rejected = itemsOf(planId).filter((i) => i.kind === 'rejected')
    expect(rejected).toHaveLength(2)
    expect(rejected.every((i) => i.execution_status === 'pending')).toBe(true)
  })

  it('writes every audit event in ONE insert', async () => {
    const planId = await proposedPlan({ picks: [{}, {}, {}] })
    const before = db.writeLog.filter((w) => w.table === 'daily_plan_events').length

    await confirmPlan(fakeClient(db), { planId, kind: 'human', actorUserId: HUMAN, silenceCap: 3, silenceAction: 'publish' })

    const inserts = db.writeLog.filter((w) => w.table === 'daily_plan_events').slice(before)
    expect(inserts).toHaveLength(1)
    expect(inserts[0].count).toBe(4) // confirmed_human + three execution_queued
  })
})

describe('confirmPlan — the CAS and the repair', () => {
  it('a second confirm loses and writes nothing', async () => {
    // A client tapping Confirm at 10:59:59 while the sweep runs. Exactly one of them may win, or
    // the day is confirmed twice with two different actors on the record.
    const planId = await proposedPlan({ picks: [{}] })

    const first = await confirmPlan(fakeClient(db), { planId, kind: 'human', actorUserId: HUMAN, silenceCap: 3, silenceAction: 'publish' })
    expect(first.confirmed).toBe(true)

    const eventsBefore = eventTypes(planId).length
    const second = await confirmPlan(fakeClient(db), { planId, kind: 'silence', silenceCap: 0, silenceAction: 'publish' })

    expect(second).toEqual({ confirmed: false, reason: 'not_proposed' })
    const plan = db.row('daily_plans', planId)!
    expect(plan.confirmation_kind).toBe('human')
    expect(plan.confirmed_by).toBe(HUMAN)
    expect(byHeadline(planId, 'pick 1').execution_status).toBe('queued')
    expect(eventTypes(planId)).toHaveLength(eventsBefore)
  })

  it('REPAIRS a confirmation that died between the plan flip and its item writes', async () => {
    // The crash window. Without this branch the CAS refuses the plan forever and the client's day is
    // confirmed, decided, and going nowhere — with no error anywhere.
    const planId = await proposedPlan({ picks: [{}, {}] })
    const plan = db.row('daily_plans', planId)!
    plan.status = 'confirmed'
    plan.confirmation_kind = 'human'
    plan.confirmed_by = HUMAN
    plan.confirmed_at = '2026-09-07T06:00:00.000Z'

    const result = await confirmPlan(fakeClient(db), { planId, kind: 'silence', silenceCap: 0, silenceAction: 'publish' })

    expect(result.confirmed).toBe(true)
    if (!result.confirmed) throw new Error('unreachable')
    expect(result.repaired).toBe(true)
    expect(result.queued).toHaveLength(2)
    expect(result.held).toHaveLength(0)

    // The STORED confirmation governs, not the caller's. The sweep arrived with silence and a cap of
    // zero; applying those would have held both pieces the client had already approved.
    expect(plan.confirmation_kind).toBe('human')
    expect(plan.confirmed_by).toBe(HUMAN)
    expect(plan.confirmed_at).toBe('2026-09-07T06:00:00.000Z')
    expect(result.queued.every((i) => i.auto_approved === false)).toBe(true)
    expect(result.queued.every((i) => i.decided_by === HUMAN)).toBe(true)
  })

  it('does not "repair" a confirmed plan whose items are all settled', async () => {
    const planId = await proposedPlan({ picks: [{}] })
    await confirmPlan(fakeClient(db), { planId, kind: 'human', actorUserId: HUMAN, silenceCap: 3, silenceAction: 'publish' })

    const again = await confirmPlan(fakeClient(db), { planId, kind: 'human', actorUserId: HUMAN, silenceCap: 3, silenceAction: 'publish' })
    expect(again).toEqual({ confirmed: false, reason: 'not_proposed' })
  })

  it('a repair does not re-decide the items the crashed run already settled', async () => {
    const planId = await proposedPlan({ picks: [{}, {}, {}] })
    const plan = db.row('daily_plans', planId)!
    plan.status = 'confirmed'
    plan.confirmation_kind = 'silence'
    plan.confirmed_by = null

    // The crashed run got as far as queuing two of the three.
    const first = byHeadline(planId, 'pick 1')
    first.execution_status = 'published'
    first.published_url = 'https://instagram.example/p/1'
    byHeadline(planId, 'pick 2').execution_status = 'queued'

    const result = await confirmPlan(fakeClient(db), { planId, kind: 'silence', silenceCap: 3, silenceAction: 'publish' })
    if (!result.confirmed) throw new Error('unreachable')

    expect(result.repaired).toBe(true)
    expect(first.execution_status).toBe('published')
    expect(first.held_reason).toBeNull()
    expect(result.queued.map((i) => i.headline)).toEqual(['pick 3'])
  })

  it('a repair under silence respects the cap the crashed run already spent', async () => {
    // Two queued before the crash, cap of three: exactly one more may go out, not three.
    const planId = await proposedPlan({ picks: [{}, {}, {}, {}] })
    const plan = db.row('daily_plans', planId)!
    plan.status = 'confirmed'
    plan.confirmation_kind = 'silence'
    byHeadline(planId, 'pick 1').execution_status = 'queued'
    byHeadline(planId, 'pick 2').execution_status = 'queued'

    const result = await confirmPlan(fakeClient(db), { planId, kind: 'silence', silenceCap: 3, silenceAction: 'publish' })
    if (!result.confirmed) throw new Error('unreachable')

    expect(result.queued.map((i) => i.headline)).toEqual(['pick 3'])
    expect(result.held.map((i) => i.held_reason)).toEqual(['silence_cap'])
  })
})

describe('transitionItemExecution', () => {
  it('moves a row only from a state you named, and reports a no-op as null', async () => {
    const planId = await proposedPlan({ picks: [{}] })
    await confirmPlan(fakeClient(db), { planId, kind: 'human', actorUserId: HUMAN, silenceCap: 3, silenceAction: 'publish' })
    const it_ = byHeadline(planId, 'pick 1')

    const moved = await transitionItemExecution(fakeClient(db), {
      itemId: String(it_.id), from: ['queued'], to: 'making',
    })
    expect(moved?.execution_status).toBe('making')

    // The second sweep must be able to tell "I moved it" from "someone else already did", or it
    // charges for a second render.
    const again = await transitionItemExecution(fakeClient(db), {
      itemId: String(it_.id), from: ['queued'], to: 'making',
    })
    expect(again).toBeNull()
  })

  it('refuses an empty `from` list rather than moving a row from anywhere', async () => {
    await expect(
      transitionItemExecution(fakeClient(db), { itemId: 'x', from: [], to: 'made' }),
    ).rejects.toThrow(/at least one/)
  })
})

describe('getTodayPlanForWorkspace', () => {
  it('finds today by the routine’s own local date', async () => {
    const planId = await proposedPlan({ picks: [{}] })
    const today = await getTodayPlanForWorkspace(fakeClient(db), WS, new Date('2026-09-07T05:00:00Z'))

    expect(today?.planDate).toBe(PLAN_DATE)
    expect(today?.today?.plan.id).toBe(planId)
    expect(today?.fromFallback).toBe(false)
  })

  it('falls back to the LIVE plan when a timezone change moved the date under it', async () => {
    // Change the zone across a date boundary at 10:00 and the date lookup asks for a day no plan
    // has — so the live card, with a deadline an hour away, disappears and the day auto-confirms
    // unseen.
    const planId = await proposedPlan({ picks: [{}] })
    db.row('editorial_routines', ROUTINE.id)!.timezone = 'Pacific/Kiritimati' // UTC+14

    const today = await getTodayPlanForWorkspace(fakeClient(db), WS, new Date('2026-09-07T18:00:00Z'))

    expect(today?.today?.plan.id).toBe(planId)
    expect(today?.planDate).toBe(PLAN_DATE) // the plan's own date, so the heading matches the card
    expect(today?.fromFallback).toBe(true)
  })

  it('does NOT resurrect a terminal plan as the live one', async () => {
    const planId = await proposedPlan({ picks: [{}] })
    await cancelUnexecutedItems(fakeClient(db), planId, 'routine paused', { kind: 'human', userId: HUMAN })

    const today = await getTodayPlanForWorkspace(fakeClient(db), WS, new Date('2026-09-09T05:00:00Z'))
    expect(today?.today).toBeNull()
    expect(today?.fromFallback).toBe(false)
  })

  it('returns a routine with a null plan before the morning run — not null', async () => {
    // "The routine exists and has not run yet" is a state the card renders. Collapsing it into null
    // would offer the setup interview to a client who already completed it.
    const today = await getTodayPlanForWorkspace(fakeClient(db), WS, new Date('2026-09-07T05:00:00Z'))
    expect(today?.routine.id).toBe(ROUTINE.id)
    expect(today?.today).toBeNull()
  })

  it('returns null only when the workspace has no routine at all', async () => {
    expect(await getTodayPlanForWorkspace(fakeClient(db), 'ws-none', new Date())).toBeNull()
  })
})

describe('cancelUnexecutedItems', () => {
  it('cancels unfinished picks and leaves published, failed and cancelled alone', async () => {
    const planId = await proposedPlan({ picks: [{}, {}, {}] })
    await confirmPlan(fakeClient(db), { planId, kind: 'human', actorUserId: HUMAN, silenceCap: 3, silenceAction: 'publish' })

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

  it('LEAVES a piece already being posted, and says so in the event', async () => {
    // ENG-534. A `publishing` row was claimed by `try_claim_post_upload` and `createPost` may already
    // have been called, so the post may be live on the client's account this second. Recording it as
    // `cancelled` would be a FALSE RECORD — and it would strand the submission, because
    // `runPublishSettlement` only ever looks at `publishing` rows.
    const planId = await proposedPlan({ picks: [{}, {}] })
    await confirmPlan(fakeClient(db), { planId, kind: 'human', actorUserId: HUMAN, silenceCap: 3, silenceAction: 'publish' })

    const inFlight = byHeadline(planId, 'pick 1')
    await transitionItemExecution(fakeClient(db), { itemId: String(inFlight.id), from: ['queued'], to: 'publishing' })

    const result = await cancelUnexecutedItems(fakeClient(db), planId, 'routine paused', { kind: 'human', userId: HUMAN })

    // Mutation that kills this: dropping `publishing` from `UNCANCELLABLE_EXECUTION_STATUSES`.
    expect(byHeadline(planId, 'pick 1').execution_status).toBe('publishing')
    expect(byHeadline(planId, 'pick 1').failure_reason).toBeNull()
    expect(byHeadline(planId, 'pick 2').execution_status).toBe('cancelled')

    expect(result.cancelledItems.map((i) => i.headline)).toEqual(['pick 2'])
    expect(result.inFlightItems.map((i) => i.headline)).toEqual(['pick 1'])

    // The audit row carries BOTH halves. "We stopped one and one was already going out" is the whole
    // event, and a reader six weeks later cannot reconstruct the second half from the first.
    const cancelled = db.rows('daily_plan_events').filter((row) => row.event_type === 'cancelled')
    expect(cancelled[cancelled.length - 1].payload).toMatchObject({
      items_cancelled: 1,
      items_still_publishing: 1,
    })
  })

  it('never touches the rejection or parked lists', async () => {
    // "Cancelled" says nothing true about a story we passed over, and the card would start showing
    // the audit list in a state that implies it was once going to run.
    const planId = await proposedPlan({ picks: [{}], rejected: [{}, {}] })
    await cancelUnexecutedItems(fakeClient(db), planId, 'routine paused', { kind: 'human', userId: HUMAN })

    const rejected = itemsOf(planId).filter((i) => i.kind === 'rejected')
    expect(rejected.every((i) => i.execution_status === 'pending')).toBe(true)
    expect(rejected.every((i) => i.failure_reason === null)).toBe(true)
  })

  it('never overwrites a plan’s existing failure_reason', async () => {
    // A plan that failed for its own reason and is then swept up by a pause must keep the reason
    // that explains what happened to it.
    const claim = await claimPlanForDate(fakeClient(db), { routine: ROUTINE, planDate: PLAN_DATE, deadlineAt: DEADLINE })
    if (!claim.claimed) throw new Error('unreachable')
    await markPlanFailed(fakeClient(db), claim.plan.id, 'the model timed out')

    const result = await cancelUnexecutedItems(fakeClient(db), claim.plan.id, 'routine paused', { kind: 'system' })

    // A terminal plan is not re-cancelled either — the status predicate excludes it.
    expect(result.plan?.failure_reason).toBe('the model timed out')
    expect(result.plan?.status).toBe('failed')
  })
})

describe('ITEM_COLUMNS — every daily_plan_items column is actually read', () => {
  it('names every field of a full item row (a column missing here reads as undefined everywhere)', async () => {
    // ENG-1039 review: video_approved_at was added to the type but not to this list, so every
    // approved video would have read as unapproved. The fixture is a COMPLETE row (tsc enforces it).
    const { item: fullItem } = await import('@/components/workspace/today/__tests__/today-fixtures')
    const listed = new Set(ITEM_COLUMNS.split(',').map((c) => c.trim()).filter(Boolean))
    const missing = Object.keys(fullItem({ id: 'x' })).filter((key) => !listed.has(key))
    expect(missing).toEqual([])
  })
})
