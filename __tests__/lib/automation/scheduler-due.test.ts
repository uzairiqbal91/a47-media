/**
 * ENG-2351: a daily automation due at 21:55 Asia/Karachi is selected when that local time arrives.
 * Staging never ticks Vercel crons, so this is the due-selection the cron would have used.
 */
import { describe, expect, it } from 'vitest'
import { getDueAutomations } from '@/lib/automation/scheduler'

const AUTOMATION = '4a91eba6-0000-4000-8000-000000000001'

function stubScheduler(rows: unknown[]) {
  const client = {
    from(table: string) {
      if (table !== 'automations') throw new Error(`unexpected table ${table}`)
      const b: Record<string, unknown> = {}
      Object.assign(b, {
        select: () => b,
        eq: () => b,
        is: () => b,
        then: (onOk: (v: unknown) => unknown) => Promise.resolve(onOk({ data: rows, error: null })),
      })
      return b
    },
  }
  return client as never
}

function daily(over: Record<string, unknown> = {}) {
  return {
    id: AUTOMATION,
    status: 'active',
    schedule_type: 'daily',
    schedule_time: '21:55',
    timezone: 'Asia/Karachi',
    last_run_at: null,
    client_workspaces: { archived_at: null },
    ...over,
  }
}

describe('ENG-2351 daily due selection', () => {
  it('picks a 21:55 Asia/Karachi automation at 21:55 PKT, not a minute early', async () => {
    const client = stubScheduler([daily()])
    const atTime = new Date('2026-11-25T16:55:00.000Z')
    const before = new Date('2026-11-25T16:54:00.000Z')

    expect(await getDueAutomations(client, atTime)).toEqual([expect.objectContaining({ id: AUTOMATION })])
    expect(await getDueAutomations(client, before)).toEqual([])
  })

  it('picks a 22:08 Asia/Karachi automation at 22:08 PKT', async () => {
    const client = stubScheduler([daily({ schedule_time: '22:08' })])
    expect(await getDueAutomations(client, new Date('2026-11-25T17:08:00.000Z'))).toHaveLength(1)
    expect(await getDueAutomations(client, new Date('2026-11-25T17:07:00.000Z'))).toEqual([])
  })

  it('ENG-2438: a Run now more than an hour earlier the same day does not cancel the slot', async () => {
    const client = stubScheduler([daily({ last_run_at: '2026-11-25T15:30:00.000Z' })])
    expect(await getDueAutomations(client, new Date('2026-11-25T16:55:00.000Z'))).toHaveLength(1)
  })

  it('ENG-2475: a Run now in the hour before the slot takes it', async () => {
    const client = stubScheduler([daily({ last_run_at: '2026-11-25T16:00:00.000Z' })])
    expect(await getDueAutomations(client, new Date('2026-11-25T16:55:00.000Z'))).toEqual([])
  })

  it('does not pick one already run since its slot began', async () => {
    const client = stubScheduler([daily({ last_run_at: '2026-11-25T16:55:40.000Z' })])
    expect(await getDueAutomations(client, new Date('2026-11-25T16:56:00.000Z'))).toEqual([])
  })

  it('does not use a client account: A47-paid rows are still due', async () => {
    const client = stubScheduler([daily({ charge_to: null })])
    expect(await getDueAutomations(client, new Date('2026-11-25T16:55:00.000Z'))).toHaveLength(1)
  })
})
