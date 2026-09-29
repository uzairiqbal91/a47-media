import { describe, expect, it, vi } from 'vitest'

import type { AgentTurnOutcome, RunWorkspaceAgentTurnParams } from '@/lib/automation/agent-runner'
import { FAILURE_REASONS, HELD_REASONS } from '@/lib/editorial/types'

import type { ClipReelRunner } from '../clip-reel-port'
import { runExecutionDispatch } from '../execution-dispatch'
import { EXECUTION_DIRECTIVE, executionClientRequestId } from '../execution-directive'
import {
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

const refusingClipReel: ClipReelRunner = async () => ({
  ok: false,
  stage: 'download',
  reason: 'that clip is 4s — a reel needs at least 10s of footage',
})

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

  it('makes a clip reel inline and carries the plan’s decision onto the output', async () => {
    const db = buildDb({
      plans: [confirmed()],
      items: [
        queued({
          format: 'clip_reel',
          material: { footage: { status: 'candidate', source_post_url: 'https://www.instagram.com/gulfnews/reel/abc/' } },
        }),
      ],
      contentOutputs: [
        { id: 'out-1', run_id: 'run-1', client_workspace_id: WS, review_status: 'pending_review', is_current: true },
      ],
    })
    const clipReel: ClipReelRunner = async () => ({
      ok: true,
      contentOutputId: 'out-1',
      videoUrl: 'https://cdn.test/reel.mp4',
      durationSeconds: 18,
    })
    const runAgentTurn = turnRunner(okTurn)

    const summary = await runExecutionDispatch(await buildContext(db), { runAgentTurn, clipReel })

    expect(summary).toMatchObject({ clipReels: 1, dispatched: 0 })
    expect(runAgentTurn).not.toHaveBeenCalled()
    expect(db.row('daily_plan_items', 'item-1')).toMatchObject({
      execution_status: 'made',
      content_output_id: 'out-1',
      format_delivered: 'clip_reel',
    })
    // A reel never goes through an agent turn, so the settlement watch will never see it — the
    // approval has to be stamped here or the publish gate refuses it at its slot.
    // ENG-892 — stamped, but recorded as nobody's review; the decider rides the event.
    expect(db.row('content_outputs', 'out-1')).toMatchObject({
      review_status: 'approved',
      reviewed_by: null,
    })
    expect(eventsOfType(db, 'approved_from_plan')[0].payload).toMatchObject({
      stamped: true,
      decision_kind: 'silence',
      auto_approved: true,
      decided_by: OWNER,
    })
  })

  it('falls back to a carousel when the clip cannot be used, and RECORDS the swap', async () => {
    const db = buildDb({
      plans: [confirmed()],
      items: [queued({ format: 'clip_reel', material: { footage: { status: 'candidate', source_post_url: 'https://www.instagram.com/gulfnews/reel/abc/' } } })],
    })
    const runAgentTurn = turnRunner(okTurn)

    const summary = await runExecutionDispatch(await buildContext(db), {
      runAgentTurn,
      clipReel: refusingClipReel,
    })

    expect(summary).toMatchObject({ fallbacks: 1, dispatched: 1 })

    // The row keeps saying `clip_reel` — that is what was PLANNED. `format_delivered` records what
    // was actually made, at settlement.
    expect(db.row('daily_plan_items', 'item-1')).toMatchObject({
      format: 'clip_reel',
      execution_status: 'making',
      agent_task_id: okTurn.taskId,
    })

    const fallback = eventsOfType(db, 'format_fallback')
    expect(fallback).toHaveLength(1)
    expect(fallback[0].payload).toMatchObject({ from: 'clip_reel', to: 'carousel', stage: 'download' })

    // The client is told, in their own words, with the compositor's reason passed through.
    const told = notifications(db).find((row) => row.type === 'system')
    expect(String(told?.message)).toContain('at least 10s of footage')
    expect(String(told?.message)).toContain('made as a carousel instead')

    // And the agent was asked for a carousel, with the substitution stated in the instruction.
    const call = runAgentTurn.mock.calls[0][0]
    expect(call.instruction).toContain('a carousel with 7 slides')
    expect(call.instruction).toContain('could not be used')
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
