/**
 * ENG-728 — the Higgsfield balance is confirmed, not synced. The property that matters is that a
 * save WITHOUT the balance field leaves the last confirmation untouched (so editing the daily cap
 * never silently "re-confirms" a stale figure), and a save WITH it stamps the confirmation time.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const mocks = vi.hoisted(() => ({
  requireStudioStaff: vi.fn(),
  loadSettings: vi.fn(),
}))

vi.mock('@/lib/studio/auth', () => ({ requireStudioStaff: mocks.requireStudioStaff }))
vi.mock('@/lib/studio/queue', () => ({ loadSettings: mocks.loadSettings }))

let updates: Record<string, unknown>[] = []

function actor(isAdmin: boolean) {
  return {
    actor: {
      isAdmin,
      user: { id: 'admin-1' },
      service: {
        from: () => ({
          update: (payload: Record<string, unknown>) => {
            updates.push(payload)
            return { eq: async () => ({ error: null }) }
          },
        }),
      },
    },
    error: null,
  }
}

function put(body: unknown) {
  return new NextRequest('https://a47media.com/api/studio/settings', { method: 'PUT', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } })
}

const KNOBS = { dailyCapUsd: 50, perPersonMaxActive: 4, maxConcurrent: 20 }

describe('PUT /api/studio/settings', () => {
  beforeEach(() => {
    updates = []
    mocks.requireStudioStaff.mockReset().mockResolvedValue(actor(true))
    mocks.loadSettings.mockReset().mockResolvedValue({ ...KNOBS, higgsfieldBalanceUsd: null, higgsfieldBalanceConfirmedAt: null, updatedAt: '' })
  })

  it('leaves the last balance confirmation alone when the field is not sent', async () => {
    const { PUT } = await import('../route')
    const res = await PUT(put(KNOBS))
    expect(res.status).toBe(200)
    expect(updates).toHaveLength(1)
    expect(updates[0]).not.toHaveProperty('higgsfield_balance_usd')
    expect(updates[0]).not.toHaveProperty('higgsfield_balance_confirmed_at')
  })

  it('treats an empty string the same as not sent — the dialog leaves the field blank to keep the old figure', async () => {
    const { PUT } = await import('../route')
    const res = await PUT(put({ ...KNOBS, higgsfieldBalanceUsd: '' }))
    expect(res.status).toBe(200)
    expect(updates[0]).not.toHaveProperty('higgsfield_balance_usd')
  })

  it('re-confirms the balance as of now when a figure is sent', async () => {
    const before = Date.now()
    const { PUT } = await import('../route')
    const res = await PUT(put({ ...KNOBS, higgsfieldBalanceUsd: 194.849 }))
    expect(res.status).toBe(200)
    expect(updates[0].higgsfield_balance_usd).toBe(194.85)
    const confirmedAt = new Date(String(updates[0].higgsfield_balance_confirmed_at)).getTime()
    expect(confirmedAt).toBeGreaterThanOrEqual(before)
    expect(confirmedAt).toBeLessThanOrEqual(Date.now())
    expect(updates[0].updated_at).toBe(updates[0].higgsfield_balance_confirmed_at)
  })

  it('refuses a balance that is negative or not a number, without touching the row', async () => {
    const { PUT } = await import('../route')
    expect((await PUT(put({ ...KNOBS, higgsfieldBalanceUsd: -1 }))).status).toBe(400)
    expect((await PUT(put({ ...KNOBS, higgsfieldBalanceUsd: 'lots' }))).status).toBe(400)
    expect(updates).toHaveLength(0)
  })

  it('is admin-only', async () => {
    mocks.requireStudioStaff.mockResolvedValue(actor(false))
    const { PUT } = await import('../route')
    expect((await PUT(put({ ...KNOBS, higgsfieldBalanceUsd: 10 }))).status).toBe(403)
    expect(updates).toHaveLength(0)
  })
})
