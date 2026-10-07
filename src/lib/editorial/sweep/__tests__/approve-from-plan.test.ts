/**
 * ENG-635 — withdraw a plan stamp, and refuse publish while that stamp still stands.
 *
 * Settlement-watch already proves `stampApprovalFromPlan`. These cases are the reverse CAS and the
 * cancelled-plan publish guard, which settlement never calls.
 */
import { describe, expect, it } from 'vitest'

import {
  PLAN_CANCELLED_PUBLISH_MESSAGE,
  blockedByCancelledPlanItem,
  stampApprovalFromPlan,
  withdrawApprovalFromPlan,
} from '../approve-from-plan'
import {
  CLIENT,
  WS,
  buildDb,
  eventsOfType,
  fakeClient,
  itemRow,
  planRow,
  routineRow,
} from './world'
import type { DailyPlanItemRow, DailyPlanRow, EditorialRoutineRow } from '@/types/database'

const OUTPUT = 'out-1'
const STAMP_AT = '2026-09-06T09:30:01.000Z'
const REVIEWED_WITH_STAMP = '2026-09-06T09:30:00.000Z'
const LATER_LIBRARY_APPROVE = '2026-09-06T10:15:00.000Z'

function seedPlanStamped(overrides: {
  reviewStatus?: string
  reviewedAt?: string
  executionStatus?: string
  withStamp?: boolean
} = {}) {
  const db = buildDb({
    plans: [planRow({ status: 'confirmed', confirmation_kind: 'human', confirmed_by: CLIENT })],
    items: [
      itemRow({
        content_output_id: OUTPUT,
        execution_status: overrides.executionStatus ?? 'made',
        decision: 'keep',
        decided_by: CLIENT,
      }),
    ],
    contentOutputs: [
      {
        id: OUTPUT,
        client_workspace_id: WS,
        review_status: overrides.reviewStatus ?? 'approved',
        reviewed_by: CLIENT,
        reviewed_at: overrides.reviewedAt ?? REVIEWED_WITH_STAMP,
      },
    ],
  })
  if (overrides.withStamp !== false) {
    db.rows('daily_plan_events').push({
      id: 'evt-stamp',
      plan_id: 'plan-1',
      item_id: 'item-1',
      client_workspace_id: WS,
      event_type: 'approved_from_plan',
      actor_kind: 'system',
      payload: { content_output_id: OUTPUT, stamped: true, reviewed_by: CLIENT },
      created_at: STAMP_AT,
    })
  }
  return db
}

function withdraw(db: ReturnType<typeof buildDb>) {
  return withdrawApprovalFromPlan(fakeClient(db), {
    planId: 'plan-1',
    itemId: 'item-1',
    workspaceId: WS,
    contentOutputId: OUTPUT,
    actorUserId: CLIENT,
  })
}

describe('withdrawApprovalFromPlan', () => {
  it('CAS-updates a plan-stamped approved piece to draft', async () => {
    const db = seedPlanStamped()

    const outcome = await withdraw(db)

    expect(outcome).toEqual({ withdrawn: true })
    expect(db.row('content_outputs', OUTPUT)).toMatchObject({ review_status: 'draft' })
    expect(eventsOfType(db, 'withdrawn_from_plan')[0].payload).toMatchObject({
      content_output_id: OUTPUT,
      withdrawn: true,
    })
  })

  it('does not write when there is no output (drop before make)', async () => {
    const db = buildDb({
      plans: [planRow({ status: 'confirmed' })],
      items: [itemRow({ content_output_id: null, execution_status: 'queued' })],
    })
    const writesBefore = db.writeLog.filter((w) => w.table === 'content_outputs').length

    const outcome = await withdrawApprovalFromPlan(fakeClient(db), {
      planId: 'plan-1',
      itemId: 'item-1',
      workspaceId: WS,
      contentOutputId: OUTPUT,
      actorUserId: CLIENT,
    })

    expect(outcome).toMatchObject({ withdrawn: false, reason: 'not_found' })
    expect(db.writeLog.filter((w) => w.table === 'content_outputs').length).toBe(writesBefore)
    expect(eventsOfType(db, 'withdrawn_from_plan')[0].payload).toMatchObject({
      withdrawn: false,
      skip_reason: 'not_found',
    })
  })

  it('leaves a later Library Approve approved', async () => {
    const db = seedPlanStamped({ reviewedAt: LATER_LIBRARY_APPROVE })

    const outcome = await withdraw(db)

    expect(outcome).toMatchObject({ withdrawn: false, reason: 'later_human_approve' })
    expect(db.row('content_outputs', OUTPUT)).toMatchObject({ review_status: 'approved' })
    expect(eventsOfType(db, 'withdrawn_from_plan')[0].payload).toMatchObject({
      skip_reason: 'later_human_approve',
    })
  })

  it('never touches an already-published output', async () => {
    const db = seedPlanStamped({ reviewStatus: 'published' })

    const outcome = await withdraw(db)

    expect(outcome).toMatchObject({ withdrawn: false, reason: 'already_left' })
    expect(db.row('content_outputs', OUTPUT)).toMatchObject({ review_status: 'published' })
  })

  it('does not revert a human-only approve (no plan stamp)', async () => {
    const db = seedPlanStamped({ withStamp: false })

    const outcome = await withdraw(db)

    expect(outcome).toMatchObject({ withdrawn: false, reason: 'not_plan_stamped' })
    expect(db.row('content_outputs', OUTPUT)).toMatchObject({ review_status: 'approved' })
  })
})

describe('blockedByCancelledPlanItem', () => {
  it('refuses a cancelled item that is still plan-stamped approved', async () => {
    const db = seedPlanStamped({ executionStatus: 'cancelled' })

    await expect(blockedByCancelledPlanItem(fakeClient(db), OUTPUT)).resolves.toBe(
      PLAN_CANCELLED_PUBLISH_MESSAGE,
    )
  })

  it('allows a later Library Approve even though the plan item is cancelled', async () => {
    const db = seedPlanStamped({
      executionStatus: 'cancelled',
      reviewedAt: LATER_LIBRARY_APPROVE,
    })

    await expect(blockedByCancelledPlanItem(fakeClient(db), OUTPUT)).resolves.toBeNull()
  })

  it('allows an already-published output', async () => {
    const db = seedPlanStamped({ executionStatus: 'cancelled', reviewStatus: 'published' })

    await expect(blockedByCancelledPlanItem(fakeClient(db), OUTPUT)).resolves.toBeNull()
  })

  it('allows when no plan item is cancelled', async () => {
    const db = seedPlanStamped({ executionStatus: 'made' })

    await expect(blockedByCancelledPlanItem(fakeClient(db), OUTPUT)).resolves.toBeNull()
  })

  it('fails open when the client cannot query', async () => {
    await expect(blockedByCancelledPlanItem({} as never, OUTPUT)).resolves.toBeNull()
  })
})

describe('ENG-893 — the client\'s own copy with a claim no source supports is never plan-approved', () => {
  function stamp(contentClass: string) {
    const plan = planRow({ status: 'confirmed', confirmation_kind: 'silence' })
    const item = itemRow({ content_output_id: OUTPUT, execution_status: 'making' })
    const db = buildDb({
      plans: [plan],
      items: [item],
      contentOutputs: [{ id: OUTPUT, client_workspace_id: WS, review_status: 'pending_review', content_class: contentClass }],
    })
    const outcome = stampApprovalFromPlan(fakeClient(db), {
      plan: plan as unknown as DailyPlanRow,
      item: item as unknown as DailyPlanItemRow,
      routine: routineRow() as unknown as EditorialRoutineRow,
      contentOutputId: OUTPUT,
    })
    return { db, outcome }
  }

  it('own_copy_unsupported: not stamped, recorded, left for a person', async () => {
    const { db, outcome } = stamp('own_copy_unsupported')
    expect(await outcome).toEqual({ stamped: false, reason: 'claims_need_review' })
    expect(db.row('content_outputs', OUTPUT)).toMatchObject({ review_status: 'pending_review' })
    expect(eventsOfType(db, 'approved_from_plan')[0].payload).toMatchObject({
      content_output_id: OUTPUT,
      stamped: false,
      skip_reason: 'claims_need_review',
    })
  })

  it('own_copy (nothing flagged) is stamped like any other piece', async () => {
    const { db, outcome } = stamp('own_copy')
    expect(await outcome).toMatchObject({ stamped: true })
    expect(db.row('content_outputs', OUTPUT)).toMatchObject({ review_status: 'approved' })
  })
})

describe('ENG-1030 — a video is never plan-approved; only a person watching it approves it', () => {
  it('a kept clip reel is not stamped, whatever the story decision, and the refusal is recorded', async () => {
    const plan = planRow({ status: 'confirmed', confirmation_kind: 'human' })
    const item = itemRow({ content_output_id: OUTPUT, execution_status: 'making', format: 'clip_reel', decision: 'keep' })
    const db = buildDb({
      plans: [plan],
      items: [item],
      contentOutputs: [{ id: OUTPUT, client_workspace_id: WS, review_status: 'pending_review', content_class: null }],
    })
    const outcome = await stampApprovalFromPlan(fakeClient(db), {
      plan: plan as unknown as DailyPlanRow,
      item: item as unknown as DailyPlanItemRow,
      routine: routineRow() as unknown as EditorialRoutineRow,
      contentOutputId: OUTPUT,
    })
    expect(outcome).toEqual({ stamped: false, reason: 'video_needs_person' })
    expect(db.row('content_outputs', OUTPUT)).toMatchObject({ review_status: 'pending_review' })
    expect(eventsOfType(db, 'approved_from_plan')[0].payload).toMatchObject({ stamped: false, skip_reason: 'video_needs_person' })
  })
})

describe('ENG-1030 review — a clip reel whose clip failed is made as a carousel, and that carousel is approved', () => {
  it('deliveredFormat carousel: stamped like any carousel', async () => {
    const plan = planRow({ status: 'confirmed', confirmation_kind: 'silence' })
    const item = itemRow({ content_output_id: OUTPUT, execution_status: 'making', format: 'clip_reel' })
    const db = buildDb({
      plans: [plan],
      items: [item],
      contentOutputs: [{ id: OUTPUT, client_workspace_id: WS, review_status: 'pending_review', content_class: null }],
    })
    const outcome = await stampApprovalFromPlan(fakeClient(db), {
      plan: plan as unknown as DailyPlanRow,
      item: item as unknown as DailyPlanItemRow,
      routine: routineRow() as unknown as EditorialRoutineRow,
      contentOutputId: OUTPUT,
      deliveredFormat: 'carousel',
    })
    expect(outcome).toMatchObject({ stamped: true })
    expect(db.row('content_outputs', OUTPUT)).toMatchObject({ review_status: 'approved' })
  })
})
