/**
 * ENG-1712 — a person releases a piece its slot held for them to look at. Run against the editorial
 * fake database, so the assertions are about rows.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const regulated = vi.hoisted(() => ({ value: false }))
vi.mock('@/lib/compliance/regulated', () => ({ isRegulatedWorkspace: async () => regulated.value }))

import { releaseHeldPiece } from '../held-piece-release'
import { HELD_REASONS, isReleasableHold } from '../types'
import { FakeSupabase, fakeClient } from './fake-supabase'

const WS = 'ws-1'
const USER = '22222222-2222-4222-8222-222222222222'
const NOW = new Date('2026-10-26T10:40:00.000Z')

let db: FakeSupabase

function seed(over: { item?: Record<string, unknown>; plan?: Record<string, unknown>; output?: Record<string, unknown>; routineStatus?: string } = {}) {
  db = new FakeSupabase({
    daily_plans: [{ id: 'plan-1', client_workspace_id: WS, status: 'executing', plan_date: '2026-10-26', timezone: 'Asia/Dubai', routine_id: 'routine-1', ...over.plan }],
    editorial_routines: [{ id: 'routine-1', status: over.routineStatus ?? 'active' }],
    daily_plan_items: [{
      id: 'item-1', plan_id: 'plan-1', kind: 'pick', format: 'carousel', headline: 'Dubai awards Dh3 billion for new stormwater drains',
      execution_status: 'held', held_reason: HELD_REASONS.paintedWordsMismatch, content_output_id: 'out-1', slot_at: '2026-10-26T05:00:00+00:00', ...over.item,
    }],
    content_outputs: [{ id: 'out-1', client_workspace_id: WS, review_status: 'approved', reviewed_by: null, reviewed_at: '2026-10-26T03:09:43.369Z', ...over.output }],
    daily_plan_events: [],
  })
}

beforeEach(() => {
  regulated.value = false
  seed()
})

const release = () => releaseHeldPiece(fakeClient(db), { workspaceId: WS, itemId: 'item-1', actorUserId: USER, now: NOW })

describe('releaseHeldPiece', () => {
  it('approves the piece as the person and puts it back to made; a passed slot posts on the next tick', async () => {
    const out = await release()
    expect(out).toEqual({ slotAt: '2026-10-26T05:00:00+00:00', postsNow: true })
    expect(db.row('content_outputs', 'out-1')).toMatchObject({ review_status: 'approved', reviewed_by: USER, reviewed_at: NOW.toISOString() })
    expect(db.row('daily_plan_items', 'item-1')).toMatchObject({ execution_status: 'made', held_reason: null })
    expect(db.rows('daily_plan_events')).toEqual([expect.objectContaining({ event_type: 'hold_released', actor_kind: 'human', actor_user_id: USER })])
  })

  it('a slot still ahead waits for it', async () => {
    seed({ item: { slot_at: '2026-10-26T13:00:00+00:00' } })
    expect((await release()).postsNow).toBe(false)
  })

  it('reopens today’s card when the rest of it had finished', async () => {
    seed({ plan: { status: 'completed' } })
    await release()
    expect(db.row('daily_plans', 'plan-1')).toMatchObject({ status: 'executing' })
  })

  it('a carousel whose slide check failed outright is refused, never released to fail at its slot', async () => {
    seed({ output: { carousel_copy: { slides: [{ headline: 'a' }, { headline: 'b' }], render_metadata: { renderer: 'ai_reference', qa_snapshot: { status: 'failed', renderedCount: 2, expectedCount: 2, reasonCodes: [] } } } } })
    await expect(release()).rejects.toMatchObject({ code: 'slides_failed' })
    expect(db.row('daily_plan_items', 'item-1')).toMatchObject({ execution_status: 'held' })
  })

  it.each([
    ['the plan is another newsroom’s', { plan: { client_workspace_id: 'ws-other' } }, 'not_found'],
    ['the hold waits for something else (no Instagram)', { item: { held_reason: HELD_REASONS.noConnection } }, 'not_releasable'],
    ['ENG-2344: the caption has a blank, which looking at it does not fill in', { item: { held_reason: HELD_REASONS.captionHasBlank } }, 'not_releasable'],
    ['ENG-2344: the same on a clip reel', { item: { held_reason: HELD_REASONS.captionHasBlank, format: 'clip_reel' } }, 'not_releasable'],
    ['a video waits for its own Approve video', { item: { held_reason: HELD_REASONS.videoNotWatched } }, 'not_releasable'],
    ['the story is not held', { item: { execution_status: 'made', held_reason: null } }, 'not_releasable'],
    ['the card is an older day’s', { plan: { plan_date: '2026-10-25' } }, 'too_late'],
    ['the routine is paused', { routineStatus: 'paused' }, 'paused'],
    ['the piece was rejected', { output: { review_status: 'rejected' } }, 'changed'],
    ['the piece was re-rendered since (back to draft)', { output: { review_status: 'draft' } }, 'changed'],
    ['the plan withheld its approval for its checks (the card names nothing to look at)', { item: { held_reason: HELD_REASONS.checksNeedReview } }, 'not_releasable'],
    ['the story is a video (its own Approve video does that)', { item: { format: 'clip_reel' } }, 'not_releasable'],
  ])('refuses when %s', async (_why, over, code) => {
    seed(over as never)
    const before = { ...db.row('daily_plan_items', 'item-1') }
    await expect(release()).rejects.toMatchObject({ code })
    expect(db.row('daily_plan_items', 'item-1')).toEqual(before)
    expect(db.rows('daily_plan_events')).toHaveLength(0)
  })

  it('refuses a regulated client (their compliance approver decides) and approves nothing', async () => {
    regulated.value = true
    await expect(release()).rejects.toMatchObject({ code: 'regulated' })
    expect(db.row('content_outputs', 'out-1')).toMatchObject({ reviewed_by: null })
  })
})

describe('releaseHeldPiece — a race', () => {
  it('the piece changes between the read and the approval: the story is held again, as it was', async () => {
    const client = fakeClient(db) as unknown as { from: (table: string) => unknown }
    const realFrom = client.from.bind(client)
    let outputReads = 0
    client.from = (table: string) => {
      if (table === 'content_outputs' && ++outputReads === 2) db.row('content_outputs', 'out-1')!.review_status = 'draft'
      return realFrom(table)
    }
    await expect(releaseHeldPiece(client as never, { workspaceId: WS, itemId: 'item-1', actorUserId: USER, now: NOW })).rejects.toMatchObject({ code: 'changed' })
    expect(db.row('daily_plan_items', 'item-1')).toMatchObject({ execution_status: 'held', held_reason: HELD_REASONS.paintedWordsMismatch })
    expect(db.row('content_outputs', 'out-1')).toMatchObject({ reviewed_by: null })
  })
})

describe('isReleasableHold', () => {
  it('only a held story with a piece, waiting for a person to look', () => {
    const held = { execution_status: 'held', held_reason: HELD_REASONS.paintedWordsMismatch, content_output_id: 'out-1' }
    expect(isReleasableHold(held)).toBe(true)
    expect(isReleasableHold({ ...held, held_reason: HELD_REASONS.inventedNumbers })).toBe(true)
    expect(isReleasableHold({ ...held, content_output_id: null })).toBe(false)
    expect(isReleasableHold({ ...held, held_reason: HELD_REASONS.noApproval })).toBe(false)
    expect(isReleasableHold({ ...held, execution_status: 'made' })).toBe(false)
    expect(isReleasableHold({ ...held, held_reason: HELD_REASONS.checksNeedReview })).toBe(false)
    expect(isReleasableHold({ ...held, format: 'clip_reel' })).toBe(false)
  })
})
