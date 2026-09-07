import { describe, expect, it } from 'vitest'

import {
  EDITORIAL_SWEEP_BUDGET_MS,
  SWEEP_SLICES,
  buildSweepPlan,
  loadSweepItems,
  sliceSpent,
  type SweepName,
} from '../sweep-context'
import {
  OWNER,
  ROUTINE,
  WS,
  buildContext,
  buildDb,
  itemRow,
  planRow,
  routineRow,
} from './world'

describe('what every sweep shares (ENG-534)', () => {
  it('divides the tick without overrunning it', () => {
    const total = Object.values(SWEEP_SLICES).reduce((sum, ms) => sum + ms, 0)
    // Mutation that kills this: adding a slice without taking the time from somewhere else. The
    // function would then be killed mid-tick with a piece half-dispatched.
    expect(total).toBe(EDITORIAL_SWEEP_BUDGET_MS)
  })

  it('gives each sweep a cumulative deadline, capped at the tick’s own', () => {
    const plan = buildSweepPlan(1_000)
    expect(plan.deadline).toBe(1_000 + SWEEP_SLICES.deadline)
    expect(plan.execution).toBe(1_000 + SWEEP_SLICES.deadline + SWEEP_SLICES.execution)
    expect(plan.completion).toBe(1_000 + EDITORIAL_SWEEP_BUDGET_MS)

    // A smaller budget clamps every slice, so a short tick cannot promise time it does not have.
    const short = buildSweepPlan(0, 10_000)
    for (const name of Object.keys(SWEEP_SLICES) as SweepName[]) {
      expect(short[name]).toBeLessThanOrEqual(10_000)
    }
  })

  it('a spent slice stops new work but never abandons work already started', async () => {
    const db = buildDb()
    const ctx = await buildContext(db)
    expect(sliceSpent(ctx, 'deadline')).toBe(false)

    // The clock is the only input: the check is made BEFORE each unit of work, never during one.
    const spent = { ...ctx, clock: () => EDITORIAL_SWEEP_BUDGET_MS + 1 }
    expect(sliceSpent(spent, 'deadline')).toBe(true)
    expect(sliceSpent(spent, 'completion')).toBe(true)
  })

  it('indexes only ACTIVE routines on non-archived workspaces', async () => {
    const active = await buildContext(buildDb())
    expect([...active.routines.keys()]).toEqual([ROUTINE])

    const paused = await buildContext(buildDb({ routines: [routineRow({ status: 'paused' })] }))
    expect(paused.routines.size).toBe(0)

    const archived = await buildContext(
      buildDb({ workspaces: [{ id: WS, archived_at: '2026-09-01T00:00:00.000Z', created_by: OWNER }] }),
    )
    // The routine still says `active`; the INNER join on `archived_at IS NULL` is what drops it.
    expect(archived.routines.size).toBe(0)
  })

  it('drops an item whose routine is not in the index — once, here, not in six sweeps', async () => {
    const db = buildDb({
      routines: [routineRow({ status: 'paused' })],
      plans: [planRow({ status: 'confirmed' })],
      items: [itemRow({ execution_status: 'queued' } as never)],
    })
    const ctx = await buildContext(db)

    expect(await loadSweepItems(ctx, { statuses: ['queued'] })).toEqual([])
  })

  it('drops an item whose plan is gone rather than acting on it', async () => {
    const db = buildDb({
      plans: [],
      items: [itemRow({ execution_status: 'queued' } as never)],
    })
    const ctx = await buildContext(db)
    expect(await loadSweepItems(ctx, { statuses: ['queued'] })).toEqual([])
  })

  it('never sweeps up a piece with NO slot time when filtering on the slot', async () => {
    // A NULL `slot_at` must not match `slot_at <= now`: Postgres compares nothing to NULL and
    // answers unknown. A piece with no slot handed to the publisher would post at an hour nobody
    // chose.
    const db = buildDb({
      plans: [planRow({ status: 'executing' })],
      items: [
        itemRow({ id: 'item-1', execution_status: 'made', slot_at: null } as never),
        itemRow({ id: 'item-2', execution_status: 'made' } as never),
      ],
    })
    const ctx = await buildContext(db)

    const due = await loadSweepItems(ctx, { statuses: ['made'], slotAtOnOrBefore: ctx.now })
    expect(due.map((entry) => entry.item.id)).toEqual(['item-2'])
  })

  it('opens a run row on first use and closes it once', async () => {
    const db = buildDb()
    const ctx = await buildContext(db)
    const key = { routineId: ROUTINE, workspaceId: WS, planId: 'plan-1', kind: 'execution' as const }

    await ctx.ledger.note(key, 'dispatched')
    await ctx.ledger.note(key, 'dispatched')
    await ctx.ledger.note(key, 'failed', { failed: true })

    // One row for the routine, not one per piece.
    expect(db.rows('editorial_routine_runs')).toHaveLength(1)
    expect(db.rows('editorial_routine_runs')[0]).toMatchObject({ status: 'running' })

    await ctx.ledger.closeAll()
    const row = db.rows('editorial_routine_runs')[0]
    // Any failure makes the RUN failed: a tick that could not make a piece did not succeed, whatever
    // else it managed.
    expect(row).toMatchObject({ status: 'failed', kind: 'execution' })
    expect(row.summary).toMatchObject({ dispatched: 2, failed: 1 })
    expect(row.finished_at).toBeTruthy()
  })

  it('keeps one row per sweep KIND for the same routine', async () => {
    const db = buildDb()
    const ctx = await buildContext(db)
    await ctx.ledger.note({ routineId: ROUTINE, workspaceId: WS, kind: 'execution' }, 'dispatched')
    await ctx.ledger.note({ routineId: ROUTINE, workspaceId: WS, kind: 'publish' }, 'dispatched')
    await ctx.ledger.closeAll()

    expect(db.rows('editorial_routine_runs').map((row) => row.kind).sort()).toEqual([
      'execution',
      'publish',
    ])
  })
})
