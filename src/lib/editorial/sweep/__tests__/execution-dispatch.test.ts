import { describe, expect, it, vi } from 'vitest'

import type { AgentTurnOutcome, RunWorkspaceAgentTurnParams } from '@/lib/automation/agent-runner'
import { FAILURE_REASONS, HELD_REASONS } from '@/lib/editorial/types'

import { runExecutionDispatch } from '../execution-dispatch'
import { EXECUTION_DIRECTIVE, executionClientRequestId } from '../execution-directive'
import {
  CLIENT,
  OWNER,
  WS,
  buildContext,
  buildDb,
  eventsOfType,
  itemRow,
  notifications,
  planRow,
  routineRow,
} from './world'

const confirmed = () =>
  planRow({ status: 'confirmed', confirmation_kind: 'silence', confirmed_at: '2026-09-06T07:00:00.000Z' })

const queued = (overrides: Record<string, unknown> = {}) =>
  itemRow({ execution_status: 'queued', decision: 'keep', auto_approved: true, ...overrides } as never)

/** Typed so `mock.calls[0][0]` is the real parameter object rather than an empty tuple. */
function turnRunner(outcome: AgentTurnOutcome) {
  return vi.fn(async (_params: RunWorkspaceAgentTurnParams) => outcome)
}

const okTurn: AgentTurnOutcome = {
  ok: true,
  status: 'queued',
  draftProduced: false,
  taskId: '55555555-5555-4555-8555-555555555555',
  conversationId: '66666666-6666-4666-8666-666666666666',
}


describe('the execution run (ENG-534)', () => {
  it('dispatches a carousel with the plan’s own headline, angle and sources', async () => {
    const db = buildDb({ plans: [confirmed()], items: [queued()] })
    const runAgentTurn = turnRunner(okTurn)

    const summary = await runExecutionDispatch(await buildContext(db), { runAgentTurn })

    expect(summary).toMatchObject({ queued: 1, dispatched: 1, failed: 0 })
    expect(runAgentTurn).toHaveBeenCalledTimes(1)
    const call = runAgentTurn.mock.calls[0][0]
    expect(call.workspaceId).toBe(WS)
    // The routine's owner, never the client who confirmed: this is the account that spends.
    expect(call.ownerUserId).toBe(OWNER)
    expect(call.clientRequestId).toBe(executionClientRequestId('item-1'))
    expect(call.instruction).toContain('Dubai port fees rise 12 percent')
    expect(call.instruction).toContain('https://www.thenationalnews.com/business/port-fees')
    expect(call.instruction).toContain(EXECUTION_DIRECTIVE)

    expect(db.row('daily_plan_items', 'item-1')).toMatchObject({
      execution_status: 'making',
      agent_task_id: okTurn.taskId,
    })
    expect(eventsOfType(db, 'making')).toHaveLength(1)
  })

  it('starts at most ONE piece per workspace per tick', async () => {
    // Three compute slots per workspace, SHARED WITH LIVE CHAT. A routine that dispatched its whole
    // day at 11:00 would put the client's own chat behind their carousels.
    const db = buildDb({
      plans: [confirmed()],
      items: [
        queued({ id: 'item-1', position: 1, slot_at: '2026-09-06T09:00:00.000Z' }),
        queued({ id: 'item-2', position: 2, slot_at: '2026-09-06T13:00:00.000Z', headline: 'Second' }),
      ],
    })
    const runAgentTurn = turnRunner(okTurn)

    const summary = await runExecutionDispatch(await buildContext(db), { runAgentTurn })

    expect(summary).toMatchObject({ dispatched: 1, busy: 1 })
    expect(runAgentTurn).toHaveBeenCalledTimes(1)
    // The EARLIER slot went first — the day's order, not the row order.
    expect(db.row('daily_plan_items', 'item-1')).toMatchObject({ execution_status: 'making' })
    expect(db.row('daily_plan_items', 'item-2')).toMatchObject({ execution_status: 'queued' })
  })

  it('starts nothing for a workspace that already has a piece in flight', async () => {
    const db = buildDb({
      plans: [confirmed()],
      items: [
        itemRow({ id: 'item-0', execution_status: 'making', agent_task_id: okTurn.taskId } as never),
        queued({ id: 'item-1' }),
      ],
    })
    const runAgentTurn = turnRunner(okTurn)

    const summary = await runExecutionDispatch(await buildContext(db), { runAgentTurn })

    expect(summary).toMatchObject({ dispatched: 0, busy: 1 })
    expect(runAgentTurn).not.toHaveBeenCalled()
  })

  it('claims the row BEFORE the agent call, so a second tick cannot dispatch it twice', async () => {
    const db = buildDb({ plans: [confirmed()], items: [queued()] })
    const seen: string[] = []
    const runAgentTurn = vi.fn(async (_params: RunWorkspaceAgentTurnParams) => {
      seen.push(String(db.row('daily_plan_items', 'item-1')?.execution_status))
      return okTurn
    })

    await runExecutionDispatch(await buildContext(db), { runAgentTurn })
    // Mutation that kills this: moving the `queued -> making` CAS after the dispatch. Two ticks
    // would then both read `queued`, both dispatch, and the pick would be generated (and charged
    // for) twice.
    expect(seen).toEqual(['making'])
  })

  it('ENG-1032 — releases a video PREPARED in the morning and approved by a person: nothing is made at the slot', async () => {
    const db = buildDb({
      plans: [confirmed()],
      items: [queued({ format: 'clip_reel', content_output_id: 'out-1', video_approved_at: '2026-09-06T06:00:00.000Z', video_approved_by: OWNER })],
      contentOutputs: [{ id: 'out-1', run_id: 'run-1', client_workspace_id: WS, review_status: 'approved', is_current: true, video_url: 'https://cdn/v1.mp4' }],
      reels: [{ id: 'reel-1', plan_item_id: 'item-1', status: 'ready', content_output_id: 'out-1', video_url: 'https://cdn/v1.mp4' }],
    })
    const runAgentTurn = turnRunner(okTurn)

    const summary = await runExecutionDispatch(await buildContext(db), { runAgentTurn })

    expect(summary).toMatchObject({ clipReels: 1, dispatched: 0 })
    expect(runAgentTurn).not.toHaveBeenCalled()
    expect(db.row('daily_plan_items', 'item-1')).toMatchObject({ execution_status: 'made', content_output_id: 'out-1', format_delivered: 'clip_reel' })
    // The person's approval stands; the plan never stamps a video.
    expect(db.row('content_outputs', 'out-1')).toMatchObject({ review_status: 'approved' })
    expect(eventsOfType(db, 'approved_from_plan')).toHaveLength(0)
  })

  it('ENG-1032 — a queued video with no prepared reel or no approval is HELD, never made blind at the slot', async () => {
    const db = buildDb({
      plans: [confirmed()],
      items: [queued({ format: 'clip_reel', material: { footage: { status: 'candidate', source_post_url: 'https://www.instagram.com/gulfnews/reel/abc/' } } })],
    })
    const runAgentTurn = turnRunner(okTurn)

    await runExecutionDispatch(await buildContext(db), { runAgentTurn })

    expect(runAgentTurn).not.toHaveBeenCalled()
    expect(db.row('daily_plan_items', 'item-1')).toMatchObject({ execution_status: 'held', held_reason: HELD_REASONS.videoNotWatched })
  })

  it.each([
    ['the piece is not approved', { review_status: 'pending_review' }, { status: 'ready' }],
    ['the reel failed after the story was linked', { review_status: 'approved' }, { status: 'failed' }],
    ['the reel names another piece', { review_status: 'approved' }, { status: 'ready', content_output_id: 'out-other' }],
    ['the piece carries a different video than the one approved', { review_status: 'approved', video_url: 'https://cdn/v2.mp4' }, { status: 'ready' }],
  ])('ENG-1032 review — an approved item is still HELD, not failed at its slot, when %s', async (_why, output, reel) => {
    const db = buildDb({
      plans: [confirmed()],
      items: [queued({ format: 'clip_reel', content_output_id: 'out-1', video_approved_at: '2026-09-06T06:00:00.000Z', video_approved_by: OWNER })],
      contentOutputs: [{ id: 'out-1', run_id: 'run-1', client_workspace_id: WS, is_current: true, video_url: 'https://cdn/v1.mp4', ...output }],
      reels: [{ id: 'reel-1', plan_item_id: 'item-1', content_output_id: 'out-1', video_url: 'https://cdn/v1.mp4', ...reel }],
    })
    await runExecutionDispatch(await buildContext(db), { runAgentTurn: turnRunner(okTurn) })
    expect(db.row('daily_plan_items', 'item-1')).toMatchObject({ execution_status: 'held', held_reason: HELD_REASONS.videoNotWatched })
  })

  it('ENG-1373 — released by a person approving the video carousel of its clip: made for the slot, the reel itself never approved', async () => {
    const db = buildDb({
      plans: [confirmed()],
      items: [queued({
        format: 'clip_reel', content_output_id: 'out-1', video_approved_at: '2026-09-06T06:00:00.000Z', video_approved_by: CLIENT,
        material: { video_carousel: { accepted_by: CLIENT, accepted_at: 'x', candidate_id: 'cand-1', started_at: 'y', styled_reel_id: 'req-1' } },
      })],
      contentOutputs: [
        { id: 'out-1', run_id: 'run-1', client_workspace_id: WS, review_status: 'pending_review', is_current: true, video_url: 'https://cdn/v1.mp4' },
        { id: 'vc-1', client_workspace_id: WS, review_status: 'approved', reviewed_by: CLIENT, video_status: 'completed', created_at: '2026-09-06T05:00:00.000Z', content: { kind: 'styled_video', format: 'carousel', plan_status: 'made', styled_reel_id: 'req-1' } },
      ],
      reels: [{ id: 'reel-1', plan_item_id: 'item-1', status: 'ready', content_output_id: 'out-1', video_url: 'https://cdn/v1.mp4' }],
    })
    await runExecutionDispatch(await buildContext(db), { runAgentTurn: turnRunner(okTurn) })
    expect(db.row('daily_plan_items', 'item-1')).toMatchObject({ execution_status: 'made', format_delivered: 'clip_reel' })
    expect(db.row('content_outputs', 'out-1')).toMatchObject({ review_status: 'pending_review' })
  })

  it('records a fallback when the plan named no format at all', async () => {
    const db = buildDb({ plans: [confirmed()], items: [queued({ format: null })] })
    const runAgentTurn = turnRunner(okTurn)

    await runExecutionDispatch(await buildContext(db), { runAgentTurn })

    // The client confirmed a STORY, not a shape. Dropping their pick over a missing enum is the
    // worse answer — so it is made, and the substitution is recorded rather than guessed silently.
    expect(eventsOfType(db, 'format_fallback')[0].payload).toMatchObject({ from: 'none', to: 'carousel' })
    expect(runAgentTurn).toHaveBeenCalledTimes(1)
  })

  it('HOLDS a produced-video brief and writes the brief onto the item', async () => {
    const db = buildDb({ plans: [confirmed()], items: [queued({ format: 'video_brief' })] })
    const runAgentTurn = turnRunner(okTurn)

    const summary = await runExecutionDispatch(await buildContext(db), { runAgentTurn })

    expect(summary).toMatchObject({ held: 1, dispatched: 0 })
    expect(runAgentTurn).not.toHaveBeenCalled()
    const item = db.row('daily_plan_items', 'item-1')
    expect(item).toMatchObject({
      execution_status: 'held',
      held_reason: HELD_REASONS.videoBriefForHuman,
    })
    expect((item?.material as { brief?: { headline?: string } }).brief).toMatchObject({
      headline: 'Dubai port fees rise 12 percent',
    })
    expect(notifications(db).some((row) => row.type === 'morning_card_held')).toBe(true)
  })

  it('a held piece does not take the workspace out of play for the tick', async () => {
    // Holding a brief spends no compute, so the day's real piece still gets its turn.
    const db = buildDb({
      plans: [confirmed()],
      items: [
        queued({ id: 'item-1', position: 1, format: 'video_brief', slot_at: '2026-09-06T09:00:00.000Z' }),
        queued({ id: 'item-2', position: 2, slot_at: '2026-09-06T09:30:00.000Z', headline: 'Second' }),
      ],
    })
    const runAgentTurn = turnRunner(okTurn)

    const summary = await runExecutionDispatch(await buildContext(db), { runAgentTurn })
    expect(summary).toMatchObject({ held: 1, dispatched: 1, busy: 0 })
  })

  it('FAILS a pick with no source link rather than letting the run search for one', async () => {
    const db = buildDb({ plans: [confirmed()], items: [queued({ sources: [] })] })
    const runAgentTurn = turnRunner(okTurn)

    const summary = await runExecutionDispatch(await buildContext(db), { runAgentTurn })

    expect(summary).toMatchObject({ failed: 1, dispatched: 0 })
    expect(runAgentTurn).not.toHaveBeenCalled()
    expect(String(db.row('daily_plan_items', 'item-1')?.failure_reason)).toContain(
      FAILURE_REASONS.noSources,
    )
    expect(eventsOfType(db, 'execution_failed')).toHaveLength(1)
  })

  it('puts a piece BACK on the queue when the runtime is busy, and fails it when the client is not live', async () => {
    const busy = buildDb({ plans: [confirmed()], items: [queued()] })
    await runExecutionDispatch(await buildContext(busy), {
      runAgentTurn: turnRunner({ ok: false, reason: 'concurrency_limit', message: 'all slots busy' }),
    })
    // Infrastructure is not the piece's fault. The same `client_request_id` means the retry is
    // handed whatever task this attempt may already have created, never a second one.
    expect(busy.row('daily_plan_items', 'item-1')).toMatchObject({ execution_status: 'queued' })

    const notLive = buildDb({ plans: [confirmed()], items: [queued()] })
    await runExecutionDispatch(await buildContext(notLive), {
      runAgentTurn: turnRunner({ ok: false, reason: 'not_onboarded', message: 'not gone live yet' }),
    })
    expect(notLive.row('daily_plan_items', 'item-1')).toMatchObject({ execution_status: 'failed' })
  })

  it('ENG-1292 — a piece whose agent task waits for a person is held, never requeued, and never blocks the next piece', async () => {
    const db = buildDb({ plans: [confirmed()], items: [queued({ slot_at: '2026-09-06T18:00:00.000Z' }), queued({ id: 'item-2', slot_at: '2026-09-06T19:00:00.000Z' })] })
    const runAgentTurn = vi.fn()
      .mockResolvedValueOnce({ ok: false, reason: 'task_needs_attention', message: 'Its agent task (t-1) needs a person: needs_reconciliation.', taskId: 't-1' })
      .mockResolvedValueOnce({ ok: true, status: 'queued', draftProduced: false, taskId: 'task-2', conversationId: 'conv-2' })
    const summary = await runExecutionDispatch(await buildContext(db), { runAgentTurn } as never)

    expect(summary).toMatchObject({ held: 1, requeued: 0, dispatched: 1 })
    expect(db.row('daily_plan_items', 'item-1')).toMatchObject({ execution_status: 'held', held_reason: HELD_REASONS.agentTaskNeedsAttention, agent_task_id: 't-1' })
    expect(db.row('daily_plan_items', 'item-2')).toMatchObject({ execution_status: 'making', agent_task_id: 'task-2' })
  })

  describe('ENG-1144 — the client account is out of usage', () => {
    const outOfUsage = () => turnRunner({ ok: false, reason: 'out_of_usage', message: 'Paused' })
    const paused = async () => ({ run: false as const, billing: {} as never, reason: 'client_out_of_usage' as const, message: 'Paused' })
    const canPay = async () => ({ run: true as const, billing: null })

    it('holds the piece with the reason on its card, rather than re-queuing it every minute', async () => {
      const db = buildDb({ plans: [confirmed()], items: [queued({ slot_at: '2026-09-06T18:00:00.000Z' })] })
      const summary = await runExecutionDispatch(await buildContext(db), { runAgentTurn: outOfUsage(), usageGate: paused })

      expect(summary).toMatchObject({ held: 1, requeued: 0 })
      expect(db.row('daily_plan_items', 'item-1')).toMatchObject({
        execution_status: 'held',
        held_reason: HELD_REASONS.clientOutOfUsage,
      })
      expect(eventsOfType(db, 'held')).toHaveLength(1)
    })

    it('looks again only after an hour, then sends it back to the queue once usage is back', async () => {
      const heldAt = '2026-09-06T11:30:00.000Z'
      const db = buildDb({
        plans: [confirmed()],
        items: [itemRow({ execution_status: 'held', held_reason: HELD_REASONS.clientOutOfUsage, updated_at: heldAt, slot_at: '2026-09-06T18:00:00.000Z' } as never)],
      })
      const gate = vi.fn(canPay)

      // 30 minutes after the hold: not looked at yet.
      await runExecutionDispatch(await buildContext(db), { runAgentTurn: turnRunner(okTurn), usageGate: gate })
      expect(gate).not.toHaveBeenCalled()
      expect(db.row('daily_plan_items', 'item-1')).toMatchObject({ execution_status: 'held' })

      // An hour on, usage is back: queued again, and dispatched on the same tick.
      const runAgentTurn = turnRunner(okTurn)
      await runExecutionDispatch(await buildContext(db, new Date('2026-09-06T12:31:00.000Z')), { runAgentTurn, usageGate: gate })
      expect(gate).toHaveBeenCalledTimes(1)
      expect(runAgentTurn).toHaveBeenCalledTimes(1)
      expect(db.row('daily_plan_items', 'item-1')).toMatchObject({ execution_status: 'making', held_reason: null })
    })

    it('still out of usage: it keeps waiting, re-checked an hour later', async () => {
      const db = buildDb({
        plans: [confirmed()],
        items: [itemRow({ execution_status: 'held', held_reason: HELD_REASONS.clientOutOfUsage, updated_at: '2026-09-06T10:00:00.000Z', slot_at: '2026-09-06T18:00:00.000Z' } as never)],
      })
      await runExecutionDispatch(await buildContext(db), { runAgentTurn: turnRunner(okTurn), usageGate: paused })
      const row = db.row('daily_plan_items', 'item-1')
      expect(row).toMatchObject({ execution_status: 'held', held_reason: HELD_REASONS.clientOutOfUsage })
      // Touched, so the next look is an hour from now.
      expect(row?.updated_at).not.toBe('2026-09-06T10:00:00.000Z')
    })

    it('a paused routine\'s held piece is never released, even when usage is back', async () => {
      const db = buildDb({
        routines: [routineRow({ status: 'paused' })],
        plans: [confirmed()],
        items: [itemRow({ execution_status: 'held', held_reason: HELD_REASONS.clientOutOfUsage, updated_at: '2026-09-06T09:00:00.000Z', slot_at: '2026-09-06T18:00:00.000Z' } as never)],
      })
      await runExecutionDispatch(await buildContext(db), { runAgentTurn: turnRunner(okTurn), usageGate: canPay })
      expect(db.row('daily_plan_items', 'item-1')).toMatchObject({ execution_status: 'held', held_reason: HELD_REASONS.clientOutOfUsage })
    })

    it('a held piece with no slot time is closed after 48 hours', async () => {
      const db = buildDb({
        plans: [{ ...confirmed(), created_at: '2026-09-04T06:00:00.000Z' } as never],
        items: [itemRow({ execution_status: 'held', held_reason: HELD_REASONS.clientOutOfUsage, updated_at: '2026-09-06T09:00:00.000Z', slot_at: null } as never)],
      })
      await runExecutionDispatch(await buildContext(db), { runAgentTurn: turnRunner(okTurn), usageGate: canPay })
      expect(db.row('daily_plan_items', 'item-1')).toMatchObject({ execution_status: 'failed' })
    })

    it('a piece whose slot passed while waiting is closed, never made late', async () => {
      const db = buildDb({
        plans: [confirmed()],
        items: [itemRow({ execution_status: 'held', held_reason: HELD_REASONS.clientOutOfUsage, updated_at: '2026-09-06T09:00:00.000Z', slot_at: '2026-09-06T11:00:00.000Z' } as never)],
      })
      const runAgentTurn = turnRunner(okTurn)
      await runExecutionDispatch(await buildContext(db), { runAgentTurn, usageGate: canPay })

      expect(runAgentTurn).not.toHaveBeenCalled()
      const row = db.row('daily_plan_items', 'item-1')
      expect(row).toMatchObject({ execution_status: 'failed', held_reason: null })
      expect(String(row?.failure_reason)).toContain(FAILURE_REASONS.clientOutOfUsage)
    })
  })

  it('touches nothing for a paused routine', async () => {
    const db = buildDb({
      routines: [routineRow({ status: 'paused' })],
      plans: [confirmed()],
      items: [queued()],
    })
    const runAgentTurn = turnRunner(okTurn)

    const summary = await runExecutionDispatch(await buildContext(db), { runAgentTurn })

    expect(summary).toMatchObject({ queued: 0, dispatched: 0 })
    expect(runAgentTurn).not.toHaveBeenCalled()
    expect(db.row('daily_plan_items', 'item-1')).toMatchObject({ execution_status: 'queued' })
  })
})
