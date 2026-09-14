import { describe, expect, it, vi } from 'vitest'

import type { SupabaseClient } from '@supabase/supabase-js'

import type { AgentTurnOutcome, RunWorkspaceAgentTurnParams } from '@/lib/automation/agent-runner'
import type { PublishHeadlessInput, PublishHeadlessResult } from '@/lib/social/publish-headless'

import { runEditorialSweep } from '../index'
import { NOW, WS, buildDb, fakeClient, itemRow, planRow } from './world'

const okTurn: AgentTurnOutcome = {
  ok: true,
  status: 'queued',
  draftProduced: false,
  taskId: '55555555-5555-4555-8555-555555555555',
  conversationId: '66666666-6666-4666-8666-666666666666',
}

const okPublish: PublishHeadlessResult = {
  ok: true,
  status: 'uploading',
  postRowId: 'post-row-1',
  externalId: 'sp_abc',
  sourcesOmitted: false,
}

describe('one tick of the editorial sweep (ENG-534 + ENG-537)', () => {
  it('carries a day exactly ONE step per tick, in the day’s own order', async () => {
    // A piece moving all the way from queued to posted inside one tick would leave no observable
    // intermediate state — nothing on the card for a client refreshing it, and no compare-and-set
    // between two overlapping ticks and a double publish.
    const db = buildDb({
      plans: [planRow()],
      items: [itemRow({ id: 'item-1' } as never)],
      // The turn the dispatch will hand this piece to, still running. Without it the settlement
      // watch finds no task behind a `making` row and the reaper would close the piece in the same
      // tick that started it.
      agentTasks: [
        {
          id: okTurn.taskId,
          status: 'running',
          status_reason: null,
          last_error_message: null,
          error: null,
          finished_at: null,
          updated_at: NOW.toISOString(),
        },
      ],
    })
    const deps = {
      runAgentTurn: vi.fn(async (_params: RunWorkspaceAgentTurnParams) => okTurn),
      publish: vi.fn(async (_service: SupabaseClient, _input: PublishHeadlessInput) => okPublish),
    }

    // ONE tick, and the day moves exactly as far as the order allows: confirmed, queued,
    // dispatched, looked at — and NOT published, because the piece is not made yet.
    const first = await runEditorialSweep(fakeClient(db), { now: NOW, clock: () => 0, deps })
    expect(first.skipped_idle).toBe(false)
    expect(first.deadline).toMatchObject({ confirmed: 1, queued: 1 })
    expect(first.errors).toEqual([])

    // The execution sweep runs after the deadline sweep in the same tick, so the piece it just
    // queued IS dispatched — which is what makes an 11:00 confirmation start work at 11:00 rather
    // than at 11:01.
    expect(first.execution).toMatchObject({ dispatched: 1 })
    expect(db.row('daily_plan_items', 'item-1')).toMatchObject({ execution_status: 'making' })

    // The settlement watch looked and left it alone: `/api/cron/agent-reconcile` owns a live turn.
    expect(first.settlement).toMatchObject({ making: 1, waiting: 1, made: 0 })

    // Nothing was published: the piece is not `made` yet, and no gate was consulted.
    expect(deps.publish).not.toHaveBeenCalled()
    expect(first.publish).toMatchObject({ due: 0 })
    // And the plan is `executing`, not `completed`: a piece is still being carried.
    expect(db.row('daily_plans', 'plan-1')).toMatchObject({ status: 'executing' })
  })

  it('one failing sweep does not stop the others, and the tick says which broke', async () => {
    const db = buildDb({ plans: [planRow()], items: [itemRow({ id: 'item-1' } as never)] })
    const deps = {
      runAgentTurn: vi.fn(async (_params: RunWorkspaceAgentTurnParams) => {
        throw new Error('the durable runtime is down')
      }),
      publish: vi.fn(async (_service: SupabaseClient, _input: PublishHeadlessInput) => okPublish),
    }

    const summary = await runEditorialSweep(fakeClient(db), { now: NOW, clock: () => 0, deps })

    // A publish outage is not a reason for the deadline sweep to stop confirming days, or for
    // finished pieces to stay uncounted.
    expect(summary.deadline).toMatchObject({ confirmed: 1 })
    expect(summary.execution).toBeNull()
    expect(summary.completion).not.toBeNull()
    expect(summary.errors).toEqual([
      { sweep: 'execution', message: 'the durable runtime is down' },
    ])
  })

  it('reports how many routines it was scoped to, and spends nothing when there are none', async () => {
    const db = buildDb({ routines: [], plans: [], items: [] })
    const deps = { runAgentTurn: vi.fn(async (_params: RunWorkspaceAgentTurnParams) => okTurn), publish: vi.fn(async () => okPublish) }

    const summary = await runEditorialSweep(fakeClient(db), { now: NOW, clock: () => 0, deps })

    expect(summary.routines).toBe(0)
    expect(summary.skipped_idle).toBe(true)
    expect(summary.errors).toEqual([])
    expect(deps.runAgentTurn).not.toHaveBeenCalled()
    expect(deps.publish).not.toHaveBeenCalled()
    expect(db.rows('editorial_routine_runs')).toHaveLength(0)
  })

  it('skips idle minutes while a proposed card is still inside its silence window', async () => {
    // The expensive pending-item repair scan must not run just because picks are `pending` on a
    // card nobody has confirmed yet and whose deadline has not passed.
    const db = buildDb({
      plans: [planRow({ deadline_at: '2026-09-06T18:00:00.000Z' })],
      items: [itemRow({ id: 'item-1', execution_status: 'pending' } as never)],
    })
    const deps = {
      runAgentTurn: vi.fn(async (_params: RunWorkspaceAgentTurnParams) => okTurn),
      publish: vi.fn(async (_service: SupabaseClient, _input: PublishHeadlessInput) => okPublish),
    }

    const summary = await runEditorialSweep(fakeClient(db), { now: NOW, clock: () => 0, deps })

    expect(summary).toMatchObject({
      skipped_idle: true,
      routines: 0,
      deadline: null,
      execution: null,
      settlement: null,
      publish: null,
      publishSettlement: null,
      completion: null,
      errors: [],
    })
    expect(deps.runAgentTurn).not.toHaveBeenCalled()
    expect(deps.publish).not.toHaveBeenCalled()
    expect(db.row('daily_plans', 'plan-1')).toMatchObject({ status: 'proposed' })
    expect(db.rows('editorial_routine_runs')).toHaveLength(0)
  })

  it('skips idle minutes while a confirmed plan is waiting for a later slot', async () => {
    const db = buildDb({
      plans: [planRow({ status: 'confirmed', confirmation_kind: 'silence' })],
      items: [
        itemRow({
          id: 'item-1',
          execution_status: 'made',
          slot_at: '2026-09-06T18:00:00.000Z',
          decision: 'keep',
          auto_approved: true,
        } as never),
      ],
    })
    const deps = {
      runAgentTurn: vi.fn(async (_params: RunWorkspaceAgentTurnParams) => okTurn),
      publish: vi.fn(async (_service: SupabaseClient, _input: PublishHeadlessInput) => okPublish),
    }

    const summary = await runEditorialSweep(fakeClient(db), { now: NOW, clock: () => 0, deps })

    expect(summary.skipped_idle).toBe(true)
    expect(summary.deadline).toBeNull()
    expect(deps.runAgentTurn).not.toHaveBeenCalled()
    expect(deps.publish).not.toHaveBeenCalled()
    expect(db.row('daily_plan_items', 'item-1')).toMatchObject({ execution_status: 'made' })
  })

  it('does not idle-skip when a proposed plan is past its deadline', async () => {
    const db = buildDb({ plans: [planRow()], items: [itemRow({ id: 'item-1' } as never)] })
    const deps = {
      runAgentTurn: vi.fn(async (_params: RunWorkspaceAgentTurnParams) => okTurn),
      publish: vi.fn(async (_service: SupabaseClient, _input: PublishHeadlessInput) => okPublish),
    }

    const summary = await runEditorialSweep(fakeClient(db), { now: NOW, clock: () => 0, deps })

    expect(summary.skipped_idle).toBe(false)
    expect(summary.deadline).toMatchObject({ confirmed: 1 })
  })

  it('does not idle-skip publishing pieces even with no active routines', async () => {
    // Publish settlement must still finish posts handed to Post for Me before a pause/archive.
    const db = buildDb({
      routines: [],
      plans: [planRow({ status: 'cancelled' })],
      items: [
        itemRow({
          id: 'item-1',
          execution_status: 'publishing',
          decision: 'keep',
          auto_approved: true,
        } as never),
      ],
    })

    const summary = await runEditorialSweep(fakeClient(db), { now: NOW, clock: () => 0 })

    expect(summary.skipped_idle).toBe(false)
    expect(summary.publishSettlement).not.toBeNull()
  })

  it('closes its run rows even when a sweep threw', async () => {
    const db = buildDb({ plans: [planRow()], items: [itemRow({ id: 'item-1' } as never)] })
    await runEditorialSweep(fakeClient(db), {
      now: NOW,
      clock: () => 0,
      deps: {
        runAgentTurn: vi.fn(async (_params: RunWorkspaceAgentTurnParams) => {
          throw new Error('boom')
        }),
      },
    })

    // A row left `running` means the PROCESS died. A sweep that merely errored is not a dead
    // process, and leaving one open would make the weekly review read a healthy tick as a crash.
    const runs = db.rows('editorial_routine_runs')
    expect(runs.length).toBeGreaterThan(0)
    expect(runs.every((row) => row.status !== 'running')).toBe(true)
  })

  it('scopes every sweep to the workspace the plan belongs to', async () => {
    const db = buildDb({ plans: [planRow()], items: [itemRow({ id: 'item-1' } as never)] })
    const runAgentTurn = vi.fn(async (_params: RunWorkspaceAgentTurnParams) => okTurn)

    await runEditorialSweep(fakeClient(db), { now: NOW, clock: () => 0, deps: { runAgentTurn } })

    expect(runAgentTurn.mock.calls[0][0].workspaceId).toBe(WS)
  })
})
