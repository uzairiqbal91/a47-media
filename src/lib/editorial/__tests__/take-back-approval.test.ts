/**
 * ENG-1862 — "Take back approval". Run against the editorial fake database, so the assertions are
 * about rows: what waits for a person, what was left alone, and what was refused.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const regulated = vi.hoisted(() => ({ value: false }))
vi.mock('@/lib/compliance/regulated', () => ({ isRegulatedWorkspace: async () => regulated.value }))

import { releaseHeldPiece } from '../held-piece-release'
import { transitionItemExecution } from '../plan-store'
import { clearTakenBackOnApprove, takeBackApproval } from '../take-back-approval'
import { HELD_REASONS, canTakeBackStory, isTakeBackable } from '../types'
import { FakeSupabase, fakeClient } from './fake-supabase'

const WS = 'ws-1'
const USER = '22222222-2222-4222-8222-222222222222'
const NOW = new Date('2026-11-03T06:40:00.000Z')

let db: FakeSupabase

function seed(over: {
  item?: Record<string, unknown> | null
  plan?: Record<string, unknown>
  output?: Record<string, unknown>
  outputs?: Record<string, unknown>[]
  posts?: Record<string, unknown>[]
  routineStatus?: string
} = {}) {
  db = new FakeSupabase({
    daily_plans: [{ id: 'plan-1', client_workspace_id: WS, status: 'executing', plan_date: '2026-11-03', timezone: 'Asia/Dubai', routine_id: 'routine-1', ...over.plan }],
    editorial_routines: [{ id: 'routine-1', status: over.routineStatus ?? 'active' }],
    daily_plan_items: over.item === null ? [] : [{
      id: 'item-1', plan_id: 'plan-1', client_workspace_id: WS, kind: 'pick', format: 'carousel', headline: 'Dubai opens a new metro line',
      execution_status: 'made', held_reason: null, content_output_id: 'out-1', slot_at: '2026-11-03T09:00:00+00:00',
      approval_taken_back_at: null, approval_taken_back_by: null, video_approved_at: null, video_approved_by: null,
      created_at: '2026-11-03T03:00:00.000Z', ...over.item,
    }],
    content_outputs: [
      { id: 'out-1', client_workspace_id: WS, review_status: 'approved', reviewed_by: null, reviewed_at: '2026-11-03T04:00:00.000Z', content: {}, ...over.output },
      ...(over.outputs ?? []),
    ],
    content_output_posts: over.posts ?? [],
    daily_plan_events: [],
  })
}

beforeEach(() => {
  regulated.value = false
  seed()
})

const takeBack = (by: { itemId?: string; contentOutputId?: string } = { itemId: 'item-1' }) =>
  takeBackApproval(fakeClient(db), { workspaceId: WS, actorUserId: USER, now: NOW, ...by })

describe('takeBackApproval — a Today story', () => {
  it('a made story is held for a person at once, its piece back in review, and nothing is remade', async () => {
    expect(await takeBack()).toEqual({ storyHeld: true, pieceReset: true, mayStillPost: false })
    expect(db.row('daily_plan_items', 'item-1')).toMatchObject({
      execution_status: 'held',
      held_reason: HELD_REASONS.approvalTakenBack,
      approval_taken_back_at: NOW.toISOString(),
      approval_taken_back_by: USER,
      content_output_id: 'out-1',
    })
    expect(db.row('content_outputs', 'out-1')).toMatchObject({ review_status: 'pending_review', reviewed_by: null, reviewed_at: null })
    expect(db.rows('daily_plan_events')).toEqual([
      expect.objectContaining({ event_type: 'approval_taken_back', actor_kind: 'human', actor_user_id: USER }),
    ])
  })

  it('a story still being made keeps going, marked, so it waits for a person once it is made', async () => {
    seed({ item: { execution_status: 'making', content_output_id: null } })
    expect(await takeBack()).toEqual({ storyHeld: true, pieceReset: false, mayStillPost: false })
    expect(db.row('daily_plan_items', 'item-1')).toMatchObject({ execution_status: 'making', held_reason: null, approval_taken_back_at: NOW.toISOString() })
  })

  it('a story held for something that may lift on its own (no usage left) keeps that hold, marked', async () => {
    seed({ item: { execution_status: 'held', held_reason: HELD_REASONS.clientOutOfUsage, content_output_id: null } })
    await takeBack()
    expect(db.row('daily_plan_items', 'item-1')).toMatchObject({ execution_status: 'held', held_reason: HELD_REASONS.clientOutOfUsage, approval_taken_back_by: USER })
  })

  it.each([
    ['being posted', { item: { execution_status: 'publishing' } }, 'already_going'],
    ['posted', { item: { execution_status: 'published' } }, 'already_going'],
    ['already taken back', { item: { execution_status: 'held', held_reason: HELD_REASONS.approvalTakenBack, approval_taken_back_at: '2026-11-03T06:00:00.000Z' } }, 'not_approved'],
    ['being posted by hand from the Library', { posts: [{ id: 'post-1', content_output_id: 'out-1', platform: 'instagram', status: 'uploading' }] }, 'already_going'],
    ['another newsroom’s', { item: { client_workspace_id: 'ws-other' } }, 'not_found'],
    ['whose piece nobody approved (its checks failed)', { output: { review_status: 'pending_review' } }, 'not_approved'],
    ['whose piece a person rejected', { output: { review_status: 'rejected' } }, 'not_approved'],
  ])('refuses a story %s and changes nothing', async (_why, over, code) => {
    seed(over as never)
    const item = { ...db.row('daily_plan_items', 'item-1') }
    const piece = { ...db.row('content_outputs', 'out-1') }
    await expect(takeBack()).rejects.toMatchObject({ code })
    if (item.id) expect(db.row('daily_plan_items', 'item-1')).toEqual(item)
    expect(db.row('content_outputs', 'out-1')).toEqual(piece)
  })

  it('a regulated client is refused: its approver is the compliance gate', async () => {
    regulated.value = true
    await expect(takeBack()).rejects.toMatchObject({ code: 'regulated' })
    expect(db.row('daily_plan_items', 'item-1')).toMatchObject({ execution_status: 'made' })
  })
})

describe('takeBackApproval — a video', () => {
  it('a made video waiting for its time goes back to waiting for "Approve video"', async () => {
    seed({ item: { format: 'clip_reel', video_approved_at: '2026-11-03T05:00:00.000Z', video_approved_by: USER } })
    db.rows('editorial_reels').push({ id: 'reel-1', plan_item_id: 'item-1', status: 'ready', content_output_id: 'out-1' })
    await takeBack()
    expect(db.row('daily_plan_items', 'item-1')).toMatchObject({
      execution_status: 'held',
      held_reason: HELD_REASONS.videoNotWatched,
      video_approved_at: null,
      video_approved_by: null,
    })
    expect(db.row('content_outputs', 'out-1')).toMatchObject({ review_status: 'pending_review' })
    // Who and when, for the card's line; "Approve video" clears it.
    expect(db.row('daily_plan_items', 'item-1')).toMatchObject({ approval_taken_back_by: USER, approval_taken_back_at: NOW.toISOString() })
  })

  it('a video already claimed for posting is refused and stays approved', async () => {
    seed({ item: { format: 'clip_reel', execution_status: 'publishing', video_approved_at: '2026-11-03T05:00:00.000Z' } })
    await expect(takeBack()).rejects.toMatchObject({ code: 'already_going' })
    expect(db.row('content_outputs', 'out-1')).toMatchObject({ review_status: 'approved' })
  })
})

describe('takeBackApproval — a Library piece', () => {
  it('a piece with no Today story only goes back to review', async () => {
    seed({ item: null })
    expect(await takeBack({ contentOutputId: 'out-1' })).toEqual({ storyHeld: false, pieceReset: true, mayStillPost: false })
    expect(db.row('content_outputs', 'out-1')).toMatchObject({ review_status: 'pending_review', reviewed_by: null })
  })

  it('a piece that is not approved has nothing to take back', async () => {
    seed({ item: null, output: { review_status: 'pending_review' } })
    await expect(takeBack({ contentOutputId: 'out-1' })).rejects.toMatchObject({ code: 'not_approved' })
  })

  it('a piece already posted from chat is refused', async () => {
    seed({ item: null, posts: [{ id: 'post-1', content_output_id: 'out-1', platform: 'instagram', status: 'completed' }] })
    await expect(takeBack({ contentOutputId: 'out-1' })).rejects.toMatchObject({ code: 'already_going' })
    expect(db.row('content_outputs', 'out-1')).toMatchObject({ review_status: 'approved' })
  })

  it('a piece on a made Today story holds that story too', async () => {
    await takeBack({ contentOutputId: 'out-1' })
    expect(db.row('daily_plan_items', 'item-1')).toMatchObject({ execution_status: 'held', held_reason: HELD_REASONS.approvalTakenBack })
  })

  it('a video carousel posts in its carousel’s slot (ENG-1234), so that story waits too', async () => {
    seed({ outputs: [{ id: 'vc-1', client_workspace_id: WS, review_status: 'approved', reviewed_by: USER, content: { kind: 'video_carousel', video_carousel_of: 'out-1' } }] })
    await takeBack({ contentOutputId: 'vc-1' })
    expect(db.row('content_outputs', 'vc-1')).toMatchObject({ review_status: 'pending_review' })
    expect(db.row('daily_plan_items', 'item-1')).toMatchObject({ execution_status: 'held', held_reason: HELD_REASONS.approvalTakenBack })
  })
})

describe('approving it again', () => {
  beforeEach(() => {
    seed({ item: { execution_status: 'held', held_reason: HELD_REASONS.approvalTakenBack, approval_taken_back_at: '2026-11-03T06:00:00.000Z', approval_taken_back_by: USER }, output: { review_status: 'pending_review', reviewed_at: null } })
  })

  it('"Looks right — post it" approves the piece as the person and the story posts at its slot', async () => {
    const out = await releaseHeldPiece(fakeClient(db), { workspaceId: WS, itemId: 'item-1', actorUserId: USER, now: NOW })
    expect(out.postsNow).toBe(false)
    expect(db.row('content_outputs', 'out-1')).toMatchObject({ review_status: 'approved', reviewed_by: USER })
    expect(db.row('daily_plan_items', 'item-1')).toMatchObject({ execution_status: 'made', held_reason: null, approval_taken_back_at: null, approval_taken_back_by: null })
  })

  it('"Looks right — post it" after its time has passed posts at once', async () => {
    const late = new Date('2026-11-03T10:00:00.000Z')
    const out = await releaseHeldPiece(fakeClient(db), { workspaceId: WS, itemId: 'item-1', actorUserId: USER, now: late })
    expect(out.postsNow).toBe(true)
  })

  it('Approve in the Library releases the story (after the approval itself has landed)', async () => {
    db.row('content_outputs', 'out-1')!.review_status = 'approved'
    expect(await clearTakenBackOnApprove(fakeClient(db), { workspaceId: WS, contentOutputId: 'out-1', actorUserId: USER, now: NOW })).toEqual({ released: true })
    expect(db.row('daily_plan_items', 'item-1')).toMatchObject({ execution_status: 'made', held_reason: null, approval_taken_back_at: null })
  })

  it('Approve in the Library on an older day’s card leaves the story held: last Monday never posts on Wednesday', async () => {
    seed({ plan: { plan_date: '2026-11-02' }, item: { execution_status: 'held', held_reason: HELD_REASONS.approvalTakenBack, approval_taken_back_at: '2026-11-02T06:00:00.000Z' } })
    expect(await clearTakenBackOnApprove(fakeClient(db), { workspaceId: WS, contentOutputId: 'out-1', actorUserId: USER, now: NOW })).toEqual({ released: false })
    expect(db.row('daily_plan_items', 'item-1')).toMatchObject({ execution_status: 'held' })
  })

  it('Approve on a story still being made only clears the mark: it is made and posted as normal', async () => {
    seed({ item: { execution_status: 'making', approval_taken_back_at: '2026-11-03T06:00:00.000Z', approval_taken_back_by: USER } })
    await clearTakenBackOnApprove(fakeClient(db), { workspaceId: WS, contentOutputId: 'out-1', actorUserId: USER, now: NOW })
    expect(db.row('daily_plan_items', 'item-1')).toMatchObject({ execution_status: 'making', approval_taken_back_at: null, approval_taken_back_by: null })
  })
})

describe('which stories show "Take back approval"', () => {
  const story = (over: Record<string, unknown>) => ({ execution_status: 'made', held_reason: null, content_output_id: 'out-1', format: 'carousel', approval_taken_back_at: null, ...over })

  it.each([
    ['queued', story({ execution_status: 'queued' }), true],
    ['being made', story({ execution_status: 'making' }), true],
    ['made, waiting for its time', story({}), true],
    ['held for no usage left', story({ execution_status: 'held', held_reason: HELD_REASONS.clientOutOfUsage }), true],
    ['being posted', story({ execution_status: 'publishing' }), false],
    ['posted', story({ execution_status: 'published' }), false],
    ['not yet confirmed', story({ execution_status: 'pending' }), false],
    ['already taken back', story({ approval_taken_back_at: '2026-11-03T06:00:00.000Z' }), false],
    ['waiting for a refresh approval', story({ execution_status: 'held', held_reason: HELD_REASONS.refreshAwaitingApproval }), false],
    ['a video (its video card has its own)', story({ format: 'clip_reel' }), false],
    ['ENG-2344: held for a blank in its caption (nothing would post it)', story({ execution_status: 'held', held_reason: HELD_REASONS.captionHasBlank }), false],
    ['held for a slide to look at (it waits on "Looks right — post it")', story({ execution_status: 'held', held_reason: HELD_REASONS.paintedWordsMismatch }), false],
  ])('%s → %s', (_why, item, expected) => {
    expect(canTakeBackStory(item as never)).toBe(expected)
  })

  it('the server still accepts a story held for a slide to look at (the Library asks for it)', () => {
    expect(isTakeBackable({ execution_status: 'held', held_reason: HELD_REASONS.paintedWordsMismatch })).toBe(true)
  })
})

describe('the guards on a take-back mark (transitionItemExecution)', () => {
  it('the publish claim refuses a marked story; a hold "while still taken back" refuses a cleared one', async () => {
    seed({ item: { approval_taken_back_at: '2026-11-03T06:00:00.000Z' } })
    expect(await transitionItemExecution(fakeClient(db), { itemId: 'item-1', from: ['made'], to: 'publishing', whereNull: ['approval_taken_back_at'] })).toBeNull()
    expect(db.row('daily_plan_items', 'item-1')).toMatchObject({ execution_status: 'made' })

    // A person approved it again (the mark cleared) after the sweep read it: its hold does not land.
    db.row('daily_plan_items', 'item-1')!.approval_taken_back_at = null
    expect(await transitionItemExecution(fakeClient(db), { itemId: 'item-1', from: ['made'], to: 'held', whereNotNull: ['approval_taken_back_at'] })).toBeNull()
    expect(db.row('daily_plan_items', 'item-1')).toMatchObject({ execution_status: 'made' })
  })
})
