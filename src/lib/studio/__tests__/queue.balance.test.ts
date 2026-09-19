/**
 * ENG-728 — the running Higgsfield balance is the confirmed console figure minus every job that
 * was, or still may be, charged since that confirmation. The status set and the clock are the
 * whole contract: a job that failed drops out (Higgsfield refunds it), and a job created before
 * the confirmation is already inside the figure the admin typed.
 */
import { describe, expect, it } from 'vitest'
import { higgsfieldBalance, type StudioSettings } from '../queue'

interface Query {
  gte: [string, string] | null
  in: [string, string[]] | null
}

function service(rows: { cost_estimate_usd: number | null }[], seen: Query) {
  const chain = {
    select: () => chain,
    gte: (column: string, value: string) => {
      seen.gte = [column, value]
      return chain
    },
    in: async (column: string, values: string[]) => {
      seen.in = [column, values]
      return { data: rows }
    },
  }
  return { from: () => chain } as never
}

const BASE: StudioSettings = {
  dailyCapUsd: 50,
  perPersonMaxActive: 4,
  maxConcurrent: 20,
  higgsfieldBalanceUsd: 194.85,
  higgsfieldBalanceConfirmedAt: '2026-09-18T08:40:00.000Z',
  updatedAt: '',
}

describe('higgsfieldBalance', () => {
  it('is null until an admin has confirmed a figure, so the chip stays hidden', async () => {
    const seen: Query = { gte: null, in: null }
    expect(await higgsfieldBalance(service([], seen), { ...BASE, higgsfieldBalanceUsd: null })).toBeNull()
    expect(await higgsfieldBalance(service([], seen), { ...BASE, higgsfieldBalanceConfirmedAt: null })).toBeNull()
    expect(seen.gte).toBeNull()
  })

  it('subtracts only jobs created after the confirmation, in the statuses Higgsfield charges', async () => {
    const seen: Query = { gte: null, in: null }
    const balance = await higgsfieldBalance(service([{ cost_estimate_usd: 4.62 }, { cost_estimate_usd: 0.189 }, { cost_estimate_usd: null }], seen), BASE)
    expect(seen.gte).toEqual(['created_at', '2026-09-18T08:40:00.000Z'])
    expect(seen.in).toEqual(['status', ['waiting', 'rendering', 'saving', 'ready']])
    expect(balance).toEqual({ confirmedUsd: 194.85, confirmedAt: '2026-09-18T08:40:00.000Z', spentSinceUsd: 4.81, estimatedUsd: 190.04 })
  })

  it('goes negative rather than clamping — a negative figure is the signal to top up and re-confirm', async () => {
    const seen: Query = { gte: null, in: null }
    const balance = await higgsfieldBalance(service([{ cost_estimate_usd: 9.24 }], seen), { ...BASE, higgsfieldBalanceUsd: 1.36 })
    expect(balance?.estimatedUsd).toBe(-7.88)
  })
})
