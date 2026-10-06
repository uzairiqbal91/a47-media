import { describe, expect, it } from 'vitest'

import type { DailyPlanItemRow } from '@/types/database'

import { deriveStatus, runPlanCompletion } from '../plan-completion'
import { buildContext, buildDb, eventsOfType, itemRow, planRow, routineRow } from './world'

const item = (overrides: Record<string, unknown>) =>
  itemRow(overrides as never) as unknown as DailyPlanItemRow

const kept = (status: string, overrides: Record<string, unknown> = {}) =>
  item({ execution_status: status, decision: 'keep', ...overrides })

describe('the plan’s own status, derived from its items (ENG-534)', () => {
  it('is `executing` while anything is being carried', () => {
    expect(deriveStatus([kept('queued', { id: 'a' }), kept('making', { id: 'b' })])).toBe('executing')
    expect(deriveStatus([kept('publishing', { id: 'a' })])).toBe('executing')
  })

  it('leaves a confirmed day alone while everything is still queued', () => {
    // `confirmed` already says "decided, waiting for its first dispatch". Flipping to `executing`
    // before anything is being made would be a status that means nothing.
    expect(deriveStatus([kept('queued', { id: 'a' }), kept('queued', { id: 'b' })])).toBeNull()
  })

  it('is `completed` once every effective piece is terminal — and HELD counts', () => {
    // A held piece is waiting for a PERSON, not for this system. Treating it as in-flight would keep
    // a day `executing` until someone acted on it, which could be never.
    expect(deriveStatus([kept('published', { id: 'a' }), kept('held', { id: 'b' })])).toBe('completed')
    expect(deriveStatus([kept('failed', { id: 'a' }), kept('cancelled', { id: 'b' })])).toBe('completed')
  })

  it('ignores dropped picks and rejections when deciding', () => {
    const items = [
      kept('published', { id: 'a' }),
      item({ id: 'b', decision: 'drop', execution_status: 'cancelled' }),
      item({ id: 'c', kind: 'rejected', execution_status: 'pending' }),
      item({ id: 'd', kind: 'backup', swapped_from_item_id: null, execution_status: 'cancelled' }),
    ]
    expect(deriveStatus(items)).toBe('completed')
  })

  it('completes a day whose picks were all dropped', () => {
    // Nothing to make and nothing to wait for. Leaving it `confirmed` would keep it on the "still
    // running" list of every report that reads this table.
    expect(deriveStatus([item({ id: 'a', decision: 'drop', execution_status: 'cancelled' })])).toBe('completed')
  })

  it('flips a real plan to completed and records why', async () => {
    const db = buildDb({
      plans: [planRow({ status: 'executing', confirmation_kind: 'silence' })],
      items: [
        itemRow({ id: 'item-1', decision: 'keep', execution_status: 'published' } as never),
        itemRow({ id: 'item-2', position: 2, decision: 'keep', execution_status: 'held', held_reason: 'silence_cap' } as never),
      ],
    })

    const summary = await runPlanCompletion(await buildContext(db))

    expect(summary).toMatchObject({ considered: 1, completed: 1 })
    const plan = db.row('daily_plans', 'plan-1')
    expect(plan).toMatchObject({ status: 'completed' })
    expect(plan?.completed_at).toBeTruthy()
    expect(eventsOfType(db, 'completed')[0].payload).toMatchObject({ published: 1, held: 1 })
  })

  it('flips a confirmed plan to executing once a piece is in flight', async () => {
    const db = buildDb({
      plans: [planRow({ status: 'confirmed', confirmation_kind: 'silence' })],
      items: [itemRow({ id: 'item-1', decision: 'keep', execution_status: 'making' } as never)],
    })

    const summary = await runPlanCompletion(await buildContext(db))

    expect(summary).toMatchObject({ executing: 1, completed: 0 })
    expect(db.row('daily_plans', 'plan-1')).toMatchObject({ status: 'executing' })
  })

  it('does not touch a paused routine’s plan', async () => {
    // `cancelUnexecutedItems` already gave it a terminal status and a reason; deriving one here
    // would overwrite the reason that explains what happened to it.
    const db = buildDb({
      routines: [routineRow({ status: 'paused' })],
      plans: [planRow({ status: 'executing' })],
      items: [itemRow({ id: 'item-1', decision: 'keep', execution_status: 'published' } as never)],
    })

    const summary = await runPlanCompletion(await buildContext(db))

    expect(summary).toMatchObject({ considered: 0, unchanged: 1 })
    expect(db.row('daily_plans', 'plan-1')).toMatchObject({ status: 'executing' })
  })
})

describe('ENG-1072 — a made piece with no posting time waits for a person', () => {
  it('counts as finished, like held: no sweep will ever publish it', () => {
    expect(deriveStatus([kept('published', { id: 'a' }), kept('made', { id: 'b', slot_at: null })])).toBe('completed')
  })
  it('a made piece WITH a slot is still in flight', () => {
    expect(deriveStatus([kept('made', { id: 'a', slot_at: '2026-09-07T13:00:00.000Z' })])).toBe('executing')
  })
})
