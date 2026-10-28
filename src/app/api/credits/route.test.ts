/**
 * @vitest-environment node
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  user: { id: 'user-1' } as { id: string; email?: string; email_confirmed_at?: string | null } | null,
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
      emailVerified: false,
      freeUsageBlock: null,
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

  it('ENG-1142 (b): says whether the email is confirmed, and never sends email itself (cron only)', async () => {
    mocks.user = { id: 'user-1', email: 'me@example.com', email_confirmed_at: '2026-10-01T00:00:00.000Z' }
    mocks.rpc.mockResolvedValue({ data: [{ ...SUMMARY, used_cents: 100 }], error: null })
    expect(await (await GET()).json()).toMatchObject({ usedCents: 100, emailVerified: true })
    // Only usage_summary is called: no email claim from a read (a temporary hold could look used up).
    expect(mocks.rpc.mock.calls.map(([name]) => name)).toEqual(['usage_summary'])

    mocks.user = { id: 'user-1', email_confirmed_at: null }
    expect(await (await GET()).json()).toMatchObject({ emailVerified: false })
  })

  it('ENG-1417: passes on why the free-plan gate gives nothing', async () => {
    mocks.rpc.mockResolvedValue({
      data: [{ ...SUMMARY, plan: 'none', weekly_limit_cents: 0, free_usage_block: 'email_domain' }],
      error: null,
    })
    expect(await (await GET()).json()).toMatchObject({ plan: 'none', freeUsageBlock: 'email_domain' })
  })
})
