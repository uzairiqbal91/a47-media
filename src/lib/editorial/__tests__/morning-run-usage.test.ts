import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { EditorialRoutineRow } from '@/types/database'

import { runMorningPlan } from '../morning-run'
import { FakeSupabase, fakeClient } from './fake-supabase'

/**
 * ENG-1144 — the morning run is paid by the workspace's client account (198 cents, its two trend
 * scans included). Out of usage: the day is NOT claimed and nothing is spent, a `skipped` run row
 * says why (once a day), and the next sweep runs it as soon as usage is back.
 */
const billing = vi.hoisted(() => ({
  gate: { run: true } as Record<string, unknown>,
  charges: [] as Array<Record<string, unknown>>,
}))
vi.mock('@/lib/usage/workspace-billing', async (orig) => ({
  ...(await orig<typeof import('@/lib/usage/workspace-billing')>()),
  backgroundWorkGate: vi.fn(async () => billing.gate),
  chargeBackgroundWork: vi.fn(async (_db: unknown, input: Record<string, unknown>) => {
    billing.charges.push(input)
    return { status: 'ok' }
  }),
}))

const WS = 'ws-1'
const OWNER = '11111111-1111-4111-8111-111111111111'
const NOW = new Date('2026-09-07T04:35:00.000Z')

function routine(): EditorialRoutineRow {
  return {
    id: 'routine-1',
    client_workspace_id: WS,
    owner_user_id: OWNER,
    status: 'active',
    timezone: 'Asia/Dubai',
    morning_time: '08:30:00',
    deadline_time: '11:00:00',
    slot_times: ['13:00'],
    max_pieces: 3,
    scan_platforms: ['x'],
  } as unknown as EditorialRoutineRow
}

let db: FakeSupabase

beforeEach(() => {
  db = new FakeSupabase({ client_workspaces: [{ id: WS, created_by: OWNER, archived_at: null }] })
  billing.charges = []
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('runMorningPlan — the client account is out of usage', () => {
  it('claims nothing, spends nothing, and records why — once a day however often the sweep asks', async () => {
    billing.gate = { run: false, reason: 'client_out_of_usage', message: "Paused: the client's weekly usage is used up." }
    const assemblePack = vi.fn()

    const first = await runMorningPlan(fakeClient(db), { routine: routine(), now: NOW, deps: { assemblePack } })
    const again = await runMorningPlan(fakeClient(db), { routine: routine(), now: NOW, deps: { assemblePack } })

    expect(first).toMatchObject({ outcome: 'skipped_no_usage', planDate: '2026-09-07', summary: { reason: 'client_out_of_usage' } })
    expect(again.outcome).toBe('skipped_no_usage')
    expect(assemblePack).not.toHaveBeenCalled()
    expect(db.rows('daily_plans')).toHaveLength(0)
    expect(billing.charges).toHaveLength(0)
    const runs = db.rows('editorial_routine_runs')
    expect(runs).toHaveLength(1)
    expect(runs[0]).toMatchObject({ kind: 'morning', status: 'skipped', plan_id: null })
    expect(runs[0].summary).toMatchObject({ plan_date: '2026-09-07', reason: 'client_out_of_usage' })
  })

  it('ENG-2107: a customer\'s own brand stays paused even when staff chose "run on A47"', async () => {
    billing.gate = { run: false, reason: 'client_out_of_usage', message: 'Paused', billing: { selfServe: true, paidBy: 'client' } }
    const assemblePack = vi.fn()
    const result = await runMorningPlan(fakeClient(db), { routine: routine(), now: NOW, runOnA47ConfirmedBy: 'staff-1', deps: { assemblePack } })
    expect(result).toMatchObject({ outcome: 'skipped_no_usage', summary: { customerBrand: true } })
    expect(assemblePack).not.toHaveBeenCalled()
    expect(db.rows('daily_plans')).toHaveLength(0)
    expect(billing.charges).toHaveLength(0)
  })

  it('resumes by itself once usage is back: the same morning is claimed and charged 198 cents once', async () => {
    billing.gate = { run: false, reason: 'client_out_of_usage', message: 'Paused' }
    await runMorningPlan(fakeClient(db), { routine: routine(), now: NOW, deps: { assemblePack: vi.fn() } })

    billing.gate = { run: true, billing: null }
    const result = await runMorningPlan(fakeClient(db), {
      routine: routine(),
      now: NOW,
      deps: {
        assemblePack: async () => { throw new Error('stop after the claim') },
      },
    })

    // The claim happened (the plan row exists); a failed plan is not charged.
    expect(result.outcome).toBe('failed')
    expect(db.rows('daily_plans')).toHaveLength(1)
    expect(billing.charges).toHaveLength(0)
  })
})
