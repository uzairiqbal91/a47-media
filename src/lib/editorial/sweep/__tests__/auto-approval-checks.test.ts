/**
 * ENG-892 — the morning plan's automatic approval is not a review, and it does not approve a piece
 * whose own checks failed.
 *
 * Prod, 28 Sep: runs dbb734e1 (a factually wrong Myco carousel), 2ca05a12, e38342dc and others were
 * stamped `approved` about three minutes after they finished, with `reviewed_by` = the workspace
 * owner, so they read as "approved by andreteow01" although nobody had looked.
 */
import { describe, expect, it, vi } from 'vitest'

import type { SupabaseClient } from '@supabase/supabase-js'

import { HELD_REASONS } from '@/lib/editorial/types'
import type { PublishHeadlessInput, PublishHeadlessResult } from '@/lib/social/publish-headless'

import { autoApprovalBlockers, isPlanStampedApproval, stampApprovalFromPlan } from '../approve-from-plan'
import { runPublishDispatch } from '../publish-dispatch'
import { OWNER, WS, buildContext, buildDb, eventsOfType, fakeClient, itemRow, planRow, routineRow } from './world'

const FLAGGED = {
  status: 'flagged',
  violations: [{ lessonId: 'l-1', lesson: 'Never use hashtags in the caption.', quote: '#AI' }],
}

/** The lesson FLAGGED broke, active in the workspace (ENG-892 lessons apply while active). */
const LESSON_ROW = {
  id: 'l-1', client_workspace_id: WS, status: 'applied', rule_text: 'Never use hashtags in the caption.',
  failure_signature: 'hashtags', targets: ['caption'], check_spec: { bans: [{ field: 'caption', pattern: 'hashtags' }] },
  hit_count: 1, last_seen_at: '2026-09-05T00:00:00.000Z',
}

function world(output: Record<string, unknown>, seed: { regulated?: boolean } = {}) {
  return buildDb({
    plans: [planRow({ status: 'executing', confirmation_kind: 'silence', confirmed_at: '2026-09-06T07:00:00.000Z' })],
    items: [itemRow({ execution_status: 'made', decision: 'keep', auto_approved: true, content_output_id: 'out-1' } as never)],
    contentOutputs: [{ id: 'out-1', client_workspace_id: WS, review_status: 'pending_review', ...output }],
    lessons: [{ ...LESSON_ROW }],
    ...seed,
  })
}

/** ENG-987 — a carousel whose CURRENT copy carries a figure its stored pool does not hold (the Saqib 45%). */
const INVENTED_COPY = {
  caption: 'Set the rules this week.',
  slides: [{ content: { headline: '45% of workers use AI their employer never approved.', body: '' } }],
  number_check: {
    version: 1,
    status: 'passed',
    pool: [
      { m: 55, b: 55, s: 1, u: '', p: true, w: ['employer', 'introduc', 'tool', 'user'] },
      { m: 45, b: 45, s: 1, u: '', p: true, w: ['busy', 'employee', 'result'] },
    ],
    allowedYears: [2026],
  },
}

const refusal = (code: 'approval_gate' | 'compliance_blocked', reason: string): PublishHeadlessResult => ({
  ok: false,
  refusal: { code, reason, gate: 'connection' },
})

async function stamp(db: ReturnType<typeof buildDb>) {
  return stampApprovalFromPlan(fakeClient(db), {
    plan: db.row('daily_plans', 'plan-1') as never,
    item: db.row('daily_plan_items', 'item-1') as never,
    routine: routineRow() as never,
    contentOutputId: 'out-1',
  })
}

describe('autoApprovalBlockers', () => {
  it('names a broken client lesson, a broken standing rule and a failed slide check', () => {
    const blockers = autoApprovalBlockers({
      lesson_check: FLAGGED,
      guideline_verdict: 'violated',
      carousel_copy: null,
    })
    // ENG-989 — a lesson still broken is its own reason (`lesson_review`).
    expect(blockers.map((b) => b.check)).toEqual(['lesson_review', 'guideline'])
    expect(blockers[0].detail).toContain('Never use hashtags in the caption.')
  })

  it('names only a lesson still active, and counts the unchecked ones (PR #1257 r2, #6)', () => {
    const record = {
      status: 'flagged',
      violations: [
        { lessonId: 'l-undone', lesson: 'An undone lesson.', quote: null },
        { lessonId: 'l-1', lesson: 'Never use hashtags in the caption.', quote: '#AI' },
      ],
    }
    const [named] = autoApprovalBlockers({ lesson_check: record }, new Set(['l-1']))
    expect(named.detail).toBe('It broke a lesson from this client\'s rejections: "Never use hashtags in the caption."')

    const unanswered = { status: 'unchecked', failureReason: 'lesson_check_incomplete', violations: [], uncheckedLessonIds: ['l-1', 'l-2', 'l-gone'] }
    const [counted] = autoApprovalBlockers({ lesson_check: unanswered }, new Set(['l-1', 'l-2']))
    expect(counted.detail).toBe("2 of this client's lessons could not be checked on this piece, so it is not approved unattended.")
  })

  it('says nothing about a check that never ran, or passed, or was repaired', () => {
    expect(autoApprovalBlockers({})).toEqual([])
    expect(autoApprovalBlockers({ lesson_check: { status: 'repaired' }, guideline_verdict: 'passed' })).toEqual([])
  })

  it('a lesson check that could not run is not a pass: it holds the unattended approval (finding 7)', () => {
    const blockers = autoApprovalBlockers({ lesson_check: { status: 'unchecked', failureReason: 'lessons_unavailable' } })
    expect(blockers).toEqual([{ check: 'lesson_check', detail: expect.stringContaining('could not be checked') }])
  })
})

describe('ENG-987 — a figure its sources do not hold', () => {
  it('is a blocker, named with the figure; a copy whose figures are all sourced, or with no record, is not', () => {
    const blockers = autoApprovalBlockers({ carousel_copy: INVENTED_COPY })
    expect(blockers).toEqual([{ check: 'invented_numbers', detail: 'A figure on it is not in its sources: "45%".' }])
    const sourced = { ...INVENTED_COPY, slides: [{ content: { headline: 'Tool choice', body: 'Among AI users, 55% said their most-used tool was introduced by their employer.' } }] }
    expect(autoApprovalBlockers({ carousel_copy: sourced })).toEqual([])
    expect(autoApprovalBlockers({ carousel_copy: { ...INVENTED_COPY, number_check: undefined } })).toEqual([])
  })

  it('the plan never stamps it, and the slot holds it under its own reason — never publishes it', async () => {
    const db = world({ carousel_copy: INVENTED_COPY })
    db.row('content_outputs', 'out-1')!.review_status = 'draft'
    expect(await stamp(db)).toMatchObject({ stamped: false, reason: 'checks_failed' })
    expect(db.row('content_outputs', 'out-1')).toMatchObject({ review_status: 'pending_review' })

    const publish = vi.fn(async (_s: SupabaseClient, _i: PublishHeadlessInput) => ({ ok: true }) as PublishHeadlessResult)
    const summary = await runPublishDispatch(await buildContext(db), { publish })
    expect(publish).not.toHaveBeenCalled()
    expect(summary).toMatchObject({ held: 1, dispatched: 0 })
    expect(db.row('daily_plan_items', 'item-1')).toMatchObject({ execution_status: 'held', held_reason: HELD_REASONS.inventedNumbers })
  })
})

describe('ENG-990 — a note about its sources, meant for the reviewer', () => {
  const NOTE = 'The board approved the plan, but the supplied coverage does not say who voted.'
  const record = {
    version: 1, status: 'held', holdReason: 'reader_notes', checkedAt: '2026-10-02T00:00:00.000Z',
    found: [NOTE], cut: [], remaining: [NOTE], operatorWords: [], rewritten: null, failureReason: 'rewrite_failed',
  }
  const HELD_TEXT = { content: { body: `Officials met. ${NOTE}` }, quality_checks: { reader_note_check: record } }

  it('is a blocker while the note is on the text; edited out, or with no record, it is not', () => {
    expect(autoApprovalBlockers({ content: HELD_TEXT })).toEqual([{
      check: 'reader_notes',
      detail: `It still has a note about its sources meant for the reviewer, not the reader: "${NOTE}".`,
    }])
    expect(autoApprovalBlockers({ content: { ...HELD_TEXT, content: { body: 'Officials met.' } } })).toEqual([])
    expect(autoApprovalBlockers({ content: { content: { body: `Officials met. ${NOTE}` } } })).toEqual([])
  })

  it('the plan never stamps it, and the slot holds it for a person — never publishes it', async () => {
    const db = world({ content: HELD_TEXT })
    db.row('content_outputs', 'out-1')!.review_status = 'draft'
    expect(await stamp(db)).toMatchObject({ stamped: false, reason: 'checks_failed' })

    const publish = vi.fn(async (_s: SupabaseClient, _i: PublishHeadlessInput) => ({ ok: true }) as PublishHeadlessResult)
    const summary = await runPublishDispatch(await buildContext(db), { publish })
    expect(publish).not.toHaveBeenCalled()
    expect(summary).toMatchObject({ held: 1, dispatched: 0 })
    expect(db.row('daily_plan_items', 'item-1')).toMatchObject({ execution_status: 'held', held_reason: HELD_REASONS.checksNeedReview })
  })
})

describe('stampApprovalFromPlan (ENG-892)', () => {
  it('approves a clean piece without naming anyone as its reviewer', async () => {
    const db = world({})
    const outcome = await stamp(db)

    expect(outcome).toEqual({ stamped: true, decidedBy: OWNER })
    expect(db.row('content_outputs', 'out-1')).toMatchObject({ review_status: 'approved', reviewed_by: null })
    expect(eventsOfType(db, 'approved_from_plan')[0].payload).toMatchObject({
      stamped: true,
      decided_by: OWNER,
      reviewed_by: null,
    })
  })

  it('refuses to approve a piece whose lesson check failed: it waits for a person, with the reason', async () => {
    const db = world({ review_status: 'draft', lesson_check: FLAGGED })
    const outcome = await stamp(db)

    expect(outcome).toMatchObject({ stamped: false, reason: 'checks_failed' })
    expect(db.row('content_outputs', 'out-1')).toMatchObject({ review_status: 'pending_review' })
    const payload = eventsOfType(db, 'approved_from_plan')[0].payload as Record<string, unknown>
    expect(payload).toMatchObject({ stamped: false, skip_reason: 'checks_failed' })
    expect(JSON.stringify(payload.blockers)).toContain('Never use hashtags in the caption.')
  })

  it('leaves a piece a person already decided alone, whatever its checks say', async () => {
    const db = world({ review_status: 'rejected', lesson_check: FLAGGED })
    const outcome = await stamp(db)
    expect(outcome).toMatchObject({ stamped: false, reason: 'already_decided' })
    expect(db.row('content_outputs', 'out-1')).toMatchObject({ review_status: 'rejected' })
  })
})

describe('isPlanStampedApproval', () => {
  it('is true for the plan stamp, and false once a person approves after it', async () => {
    const db = world({})
    await stamp(db)
    const row = db.row('content_outputs', 'out-1') as { reviewed_at: string }
    await expect(
      isPlanStampedApproval(fakeClient(db), { contentOutputId: 'out-1', reviewStatus: 'approved', reviewedAt: row.reviewed_at }),
    ).resolves.toBe(true)
    await expect(
      isPlanStampedApproval(fakeClient(db), { contentOutputId: 'out-1', reviewStatus: 'approved', reviewedAt: '2099-01-01T00:00:00.000Z' }),
    ).resolves.toBe(false)
    await expect(
      isPlanStampedApproval(fakeClient(db), { contentOutputId: 'out-1', reviewStatus: 'pending_review', reviewedAt: null }),
    ).resolves.toBe(false)
  })
})

describe('the publish dispatch holds a piece the plan would not approve', () => {
  const ok: PublishHeadlessResult = { ok: true, status: 'uploading', postRowId: 'p', externalId: 'x', sourcesOmitted: false }

  it('holds it for a person (not failed) when its checks failed and nobody has approved it', async () => {
    const db = world({ guideline_verdict: 'violated' })
    const publish = vi.fn(async (_s: SupabaseClient, _i: PublishHeadlessInput) => ok)

    const summary = await runPublishDispatch(await buildContext(db), { publish })

    expect(publish).not.toHaveBeenCalled()
    expect(summary).toMatchObject({ held: 1, dispatched: 0 })
    expect(db.row('daily_plan_items', 'item-1')).toMatchObject({
      execution_status: 'held',
      held_reason: HELD_REASONS.checksNeedReview,
    })
  })

  it('ENG-989 — a client lesson still broken is held as lesson_review, never published', async () => {
    const db = world({ lesson_check: FLAGGED })
    const publish = vi.fn(async (_s: SupabaseClient, _i: PublishHeadlessInput) => ok)

    const summary = await runPublishDispatch(await buildContext(db), { publish })

    expect(publish).not.toHaveBeenCalled()
    expect(summary).toMatchObject({ held: 1, dispatched: 0 })
    expect(db.row('daily_plan_items', 'item-1')).toMatchObject({ execution_status: 'held', held_reason: HELD_REASONS.lessonReview })
  })

  it('ENG-989 — a figure the sources do not hold is named first when a lesson is broken too', async () => {
    const db = world({ lesson_check: FLAGGED, carousel_copy: INVENTED_COPY })
    const publish = vi.fn(async (_s: SupabaseClient, _i: PublishHeadlessInput) => ok)
    await runPublishDispatch(await buildContext(db), { publish })
    expect(db.row('daily_plan_items', 'item-1')).toMatchObject({ execution_status: 'held', held_reason: HELD_REASONS.inventedNumbers })
  })

  it('holds an unchecked piece too — the stamp refuses it and the slot holds it (finding 7)', async () => {
    const db = world({ lesson_check: { status: 'unchecked', failureReason: 'lesson_check_failed', violations: [] } })
    const outcome = await stamp(db)
    expect(outcome).toMatchObject({ stamped: false, reason: 'checks_failed' })

    const publish = vi.fn(async (_s: SupabaseClient, _i: PublishHeadlessInput) => ok)
    const summary = await runPublishDispatch(await buildContext(db), { publish })
    expect(publish).not.toHaveBeenCalled()
    expect(summary).toMatchObject({ held: 1 })
    expect(db.row('daily_plan_items', 'item-1')).toMatchObject({ held_reason: HELD_REASONS.checksNeedReview })
  })

  it('an UNDO lifts the hold: the slot stamps the piece the plan withheld, and it publishes (round 2, #4)', async () => {
    const db = world({ review_status: 'draft', lesson_check: FLAGGED })
    expect(await stamp(db)).toMatchObject({ stamped: false, reason: 'checks_failed' })
    // The client undoes the lesson the piece broke.
    db.row('workspace_learning_rules', 'l-1')!.status = 'reverted'

    const publish = vi.fn(async (_s: SupabaseClient, _i: PublishHeadlessInput) => ok)
    const summary = await runPublishDispatch(await buildContext(db), { publish })

    expect(publish).toHaveBeenCalledOnce()
    expect(summary).toMatchObject({ dispatched: 1, held: 0 })
    expect(db.row('content_outputs', 'out-1')).toMatchObject({ review_status: 'approved', reviewed_by: null })
    expect(eventsOfType(db, 'approved_from_plan').map((event) => (event.payload as { stamped: boolean }).stamped)).toEqual([false, true])
  })

  it('an unchecked record holds only while a lesson it could not judge is active (round 2, #4)', async () => {
    const unchecked = { status: 'unchecked', failureReason: 'lesson_check_failed', judgedLessonIds: ['l-1'], violations: [] }
    const db = world({ review_status: 'draft', lesson_check: unchecked })
    expect(await stamp(db)).toMatchObject({ stamped: false, reason: 'checks_failed' })
    db.row('workspace_learning_rules', 'l-1')!.status = 'reverted'
    const publish = vi.fn(async (_s: SupabaseClient, _i: PublishHeadlessInput) => ok)
    await runPublishDispatch(await buildContext(db), { publish })
    expect(publish).toHaveBeenCalledOnce()
  })

  it('a REGULATED piece whose lesson check could not run goes to its compliance approver, not a checks hold (round 2, #7)', async () => {
    const db = world({ review_status: 'draft', lesson_check: { status: 'unchecked', failureReason: 'lessons_unavailable', violations: [] } }, { regulated: true })
    expect(await stamp(db)).toMatchObject({ stamped: false, reason: 'regulated' })

    const publish = vi.fn(async (_s: SupabaseClient, _i: PublishHeadlessInput) =>
      refusal('compliance_blocked', 'This content requires an independent approval before publishing.'))
    await runPublishDispatch(await buildContext(db), { publish })

    expect(publish).toHaveBeenCalledOnce()
    expect(db.row('daily_plan_items', 'item-1')).toMatchObject({
      execution_status: 'held',
      held_reason: HELD_REASONS.complianceApprovalRequired,
    })
  })

  it('a piece that broke a standing rule is HELD for a person, never "refused" by the approval gate (round 3, #7)', async () => {
    const db = world({ review_status: 'draft', guideline_verdict: 'violated' })
    expect(await stamp(db)).toMatchObject({ stamped: false, reason: 'checks_failed', blockers: [{ check: 'guideline' }] })

    const publish = vi.fn(async (_s: SupabaseClient, _i: PublishHeadlessInput) =>
      refusal('approval_gate', 'This content requires approval before publishing.'))
    const summary = await runPublishDispatch(await buildContext(db), { publish })

    expect(publish).not.toHaveBeenCalled()
    expect(summary).toMatchObject({ held: 1, failed: 0 })
    expect(db.row('daily_plan_items', 'item-1')).toMatchObject({
      execution_status: 'held',
      held_reason: HELD_REASONS.checksNeedReview,
    })
  })

  it('a failed slide check the plan would not approve waits for a person — never "refused" when nobody refused it', async () => {
    const failedQa = { render_metadata: { qa_snapshot: { status: 'failed', renderedCount: 3, expectedCount: 3, reasonCodes: ['copy_overflow'], safeSummary: 'A slide overflowed.' } } }
    const db = world({ review_status: 'draft', carousel_copy: failedQa })
    expect(await stamp(db)).toMatchObject({ stamped: false, reason: 'checks_failed', blockers: [{ check: 'carousel_qa' }] })

    const publish = vi.fn(async (_s: SupabaseClient, _i: PublishHeadlessInput) => ok)
    await runPublishDispatch(await buildContext(db), { publish })
    expect(publish).not.toHaveBeenCalled()
    expect(db.row('daily_plan_items', 'item-1')).toMatchObject({ held_reason: HELD_REASONS.checksNeedReview })
  })

  it('publishes it once a person has approved it', async () => {
    const db = world({ review_status: 'approved', lesson_check: FLAGGED })
    const publish = vi.fn(async (_s: SupabaseClient, _i: PublishHeadlessInput) => ok)

    const summary = await runPublishDispatch(await buildContext(db), { publish })

    expect(publish).toHaveBeenCalledOnce()
    expect(summary).toMatchObject({ dispatched: 1 })
  })
})
