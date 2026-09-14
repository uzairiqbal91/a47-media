import { describe, expect, it } from 'vitest'

import { FakeSupabase, fakeClient } from '@/lib/editorial/__tests__/fake-supabase'

import { hasEditorialSweepWork } from '../idle-probe'
import { NOW, itemRow, planRow } from './world'

describe('hasEditorialSweepWork (ENG-621 / ENG-624)', () => {
  it('is false for an empty database', async () => {
    const db = new FakeSupabase()
    expect(await hasEditorialSweepWork(fakeClient(db), NOW)).toBe(false)
  })

  it('is false for a proposed plan still inside its silence window', async () => {
    const db = new FakeSupabase({
      daily_plans: [planRow({ deadline_at: '2026-09-06T18:00:00.000Z' })],
      daily_plan_items: [itemRow({ execution_status: 'pending' } as never)],
    })
    expect(await hasEditorialSweepWork(fakeClient(db), NOW)).toBe(false)
  })

  it('is true for a proposed plan past its deadline', async () => {
    const db = new FakeSupabase({
      daily_plans: [planRow()],
      daily_plan_items: [itemRow({ execution_status: 'pending' } as never)],
    })
    expect(await hasEditorialSweepWork(fakeClient(db), NOW)).toBe(true)
  })

  it('is true for confirmed plans with pending picks (half-finished confirm repair)', async () => {
    const db = new FakeSupabase({
      daily_plans: [planRow({ status: 'confirmed', confirmation_kind: 'silence' })],
      daily_plan_items: [itemRow({ execution_status: 'pending' } as never)],
    })
    expect(await hasEditorialSweepWork(fakeClient(db), NOW)).toBe(true)
  })

  it('is false for a confirmed plan whose made pieces are not due this minute', async () => {
    const db = new FakeSupabase({
      daily_plans: [planRow({ status: 'confirmed', confirmation_kind: 'silence' })],
      daily_plan_items: [
        itemRow({
          execution_status: 'made',
          slot_at: '2026-09-06T18:00:00.000Z',
        } as never),
      ],
    })
    expect(await hasEditorialSweepWork(fakeClient(db), NOW)).toBe(false)
  })

  it('is true for a made piece whose slot has arrived', async () => {
    const db = new FakeSupabase({
      daily_plans: [planRow({ status: 'executing' })],
      daily_plan_items: [
        itemRow({
          execution_status: 'made',
          slot_at: '2026-09-06T09:00:00.000Z',
        } as never),
      ],
    })
    expect(await hasEditorialSweepWork(fakeClient(db), NOW)).toBe(true)
  })

  it('is true when published picks leave only unused pending backups (completion due)', async () => {
    const db = new FakeSupabase({
      daily_plans: [planRow({ status: 'executing' })],
      daily_plan_items: [
        itemRow({ id: 'item-1', kind: 'pick', execution_status: 'published', decision: 'keep' } as never),
        itemRow({
          id: 'item-2',
          kind: 'backup',
          position: 2,
          execution_status: 'pending',
          swapped_from_item_id: null,
        } as never),
      ],
    })
    expect(await hasEditorialSweepWork(fakeClient(db), NOW)).toBe(true)
  })

  it('is true when an open plan has only terminal items (completion due)', async () => {
    const db = new FakeSupabase({
      daily_plans: [planRow({ status: 'executing' })],
      daily_plan_items: [itemRow({ execution_status: 'published' } as never)],
    })
    expect(await hasEditorialSweepWork(fakeClient(db), NOW)).toBe(true)
  })

  it('is true for publishing items even without an open plan', async () => {
    const db = new FakeSupabase({
      daily_plans: [planRow({ status: 'cancelled' })],
      daily_plan_items: [itemRow({ execution_status: 'publishing' } as never)],
    })
    expect(await hasEditorialSweepWork(fakeClient(db), NOW)).toBe(true)
  })
})
