/**
 * @vitest-environment node
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  user: { id: 'user-1' } as { id: string } | null,
  rpc: vi.fn(),
}))

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => ({ auth: { getUser: async () => ({ data: { user: mocks.user } }) } })),
  createServiceClient: vi.fn(async () => ({ rpc: mocks.rpc })),
}))

import { GET } from './route'

const SUMMARY = {
  plan: 'free',
  weekly_limit_cents: 100,
  used_cents: 40,
  period_start: '2026-10-01T00:00:00.000Z',
  resets_at: '2026-10-08T00:00:00.000Z',
  extra_cents: 1240,
  is_staff: false,
}

beforeEach(() => {
  mocks.user = { id: 'user-1' }
  mocks.rpc.mockReset()
})

describe('GET /api/credits — ENG-1142 usage in cents', () => {
  it('returns the weekly allowance, extra usage and staff flag from usage_summary', async () => {
    mocks.rpc.mockResolvedValue({ data: [SUMMARY], error: null })
    const res = await GET()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      plan: 'free',
      weeklyLimitCents: 100,
      usedCents: 40,
      resetsAt: '2026-10-08T00:00:00.000Z',
      extraCents: 1240,
      isStaff: false,
      balance: 1240,
    })
    // The service-role summary creates missing rows itself: no free-credit upsert any more.
    expect(mocks.rpc).toHaveBeenCalledWith('usage_summary', { p_publisher_id: 'user-1' })
  })

  it('reports staff as staff', async () => {
    mocks.rpc.mockResolvedValue({ data: [{ ...SUMMARY, is_staff: true, extra_cents: 0 }], error: null })
    const body = await (await GET()).json()
    expect(body).toMatchObject({ isStaff: true, extraCents: 0, balance: 0 })
  })

  it('refuses a signed-out caller without reading usage', async () => {
    mocks.user = null
    const res = await GET()
    expect(res.status).toBe(401)
    expect(mocks.rpc).not.toHaveBeenCalled()
  })

  it('answers 500 when the summary cannot be read', async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { message: 'boom' } })
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const res = await GET()
    expect(res.status).toBe(500)
  })
})
