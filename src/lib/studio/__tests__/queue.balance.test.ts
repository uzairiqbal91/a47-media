/**
 * ENG-728 — the running Higgsfield balance is the confirmed console figure minus every job that
 * was, or still may be, charged since that confirmation. ENG-835 moved the sum into SQL
 * (`studio_spent_since`: no 1000-row page limit, jobs counted from when they were sent); the SQL
 * itself is checked against the staging database, this file pins how the app uses it.
 */
import { describe, expect, it, vi } from 'vitest'
import { higgsfieldBalance, type StudioSettings } from '../queue'

function service(result: { data: unknown; error: { message: string } | null }) {
  const rpc = vi.fn(async () => result)
  return { client: { rpc } as never, rpc }
}

const BASE: StudioSettings = {
  perPersonMaxActive: 4,
  maxConcurrent: 20,
  higgsfieldBalanceUsd: 194.85,
  higgsfieldBalanceConfirmedAt: '2026-09-18T08:40:00.000Z',
  submitPausedUntil: null,
  updatedAt: '',
}

describe('higgsfieldBalance', () => {
  it('is null until an admin has confirmed a figure, so the chip stays hidden', async () => {
    const { client, rpc } = service({ data: 0, error: null })
    expect(await higgsfieldBalance(client, { ...BASE, higgsfieldBalanceUsd: null })).toBeNull()
    expect(await higgsfieldBalance(client, { ...BASE, higgsfieldBalanceConfirmedAt: null })).toBeNull()
    expect(rpc).not.toHaveBeenCalled()
  })

  it('subtracts the SQL total of charged jobs since the confirmation', async () => {
    const { client, rpc } = service({ data: 4.809, error: null })
    const balance = await higgsfieldBalance(client, BASE)
    expect(rpc).toHaveBeenCalledWith('studio_spent_since', { p_since: '2026-09-18T08:40:00.000Z' })
    expect(balance).toEqual({ confirmedUsd: 194.85, confirmedAt: '2026-09-18T08:40:00.000Z', spentSinceUsd: 4.81, estimatedUsd: 190.04 })
  })

  it('goes negative rather than clamping — a negative figure is the signal to top up and re-confirm', async () => {
    const { client } = service({ data: 9.24, error: null })
    const balance = await higgsfieldBalance(client, { ...BASE, higgsfieldBalanceUsd: 1.36 })
    expect(balance?.estimatedUsd).toBe(-7.88)
  })

  it('hides the chip rather than show the unspent figure when the total cannot be read', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { client } = service({ data: null, error: { message: 'function studio_spent_since does not exist' } })
    expect(await higgsfieldBalance(client, BASE)).toBeNull()
  })
})
