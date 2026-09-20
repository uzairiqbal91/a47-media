import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import vercelConfig from '../../../../../vercel.json'

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  reportOpsAlert: vi.fn(async () => ({ outcome: 'inserted', alertId: 'alert-1', context: {} })),
}))

vi.mock('@/lib/supabase/server', () => ({
  createServiceClient: async () => ({ rpc: mocks.rpc }),
}))
vi.mock('@/lib/ops/report-ops-alert', () => ({ reportOpsAlert: mocks.reportOpsAlert }))

import { GET } from './route'

const SECRET = 'cron-secret'

function request(authHeader: string | null) {
  return { headers: { get: (name: string) => (name === 'authorization' ? authHeader : null) } } as never
}

function result(
  deleted: number,
  skippedActive: number,
  anomalous: number,
  remainingEligible: number,
) {
  return { data: [{ deleted, skippedActive, anomalous, remainingEligible }], error: null }
}

beforeEach(() => {
  vi.clearAllMocks()
  process.env.CRON_SECRET = SECRET
})

afterEach(() => {
  delete process.env.CRON_SECRET
})

describe('GET /api/cron/mission-control-preview-cleanup', () => {
  it('fails closed when CRON_SECRET is unset or the bearer is wrong', async () => {
    delete process.env.CRON_SECRET
    expect((await GET(request(`Bearer ${SECRET}`))).status).toBe(401)
    process.env.CRON_SECRET = SECRET
    expect((await GET(request(null))).status).toBe(401)
    expect((await GET(request('Bearer wrong'))).status).toBe(401)
    expect(mocks.rpc).not.toHaveBeenCalled()
  })

  it('aggregates bounded batches and stops when no eligible sessions remain', async () => {
    mocks.rpc
      .mockResolvedValueOnce(result(100, 1, 0, 25))
      .mockResolvedValueOnce(result(25, 0, 0, 0))

    const response = await GET(request(`Bearer ${SECRET}`))

    expect(response.status).toBe(200)
    expect(mocks.rpc).toHaveBeenCalledTimes(2)
    expect(mocks.rpc).toHaveBeenNthCalledWith(1, 'cleanup_mission_control_preview', { p_limit: 100 })
    expect(mocks.rpc).toHaveBeenNthCalledWith(2, 'cleanup_mission_control_preview', { p_limit: 100 })
    await expect(response.json()).resolves.toEqual({
      deleted: 125,
      skippedActive: 1,
      anomalous: 0,
      remainingEligible: 0,
      iterations: 2,
    })
    expect(mocks.reportOpsAlert).not.toHaveBeenCalled()
  })

  it('stops after ten batches and raises a deduplicated alert for a remaining backlog', async () => {
    mocks.rpc.mockResolvedValue(result(100, 0, 0, 1))

    const response = await GET(request(`Bearer ${SECRET}`))
    const body = await response.json()

    expect(mocks.rpc).toHaveBeenCalledTimes(10)
    expect(body).toEqual({
      deleted: 1000,
      skippedActive: 0,
      anomalous: 0,
      remainingEligible: 1,
      iterations: 10,
    })
    expect(mocks.reportOpsAlert).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        kind: 'mission_control_preview_cleanup',
        dedupeKey: 'retention_drift',
        context: expect.objectContaining({ remainingEligible: 1, iterations: 10 }),
      }),
    )
  })

  it('raises an alert when effect-ledger evidence makes a session anomalous', async () => {
    mocks.rpc.mockResolvedValue(result(0, 2, 1, 0))

    const response = await GET(request(`Bearer ${SECRET}`))

    expect(response.status).toBe(200)
    expect(mocks.reportOpsAlert).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        kind: 'mission_control_preview_cleanup',
        context: expect.objectContaining({ anomalous: 1, skippedActive: 2 }),
      }),
    )
  })

  it('returns 500 for an RPC error or malformed cleanup result', async () => {
    mocks.rpc.mockResolvedValueOnce({ data: null, error: { message: 'database unavailable' } })
    expect((await GET(request(`Bearer ${SECRET}`))).status).toBe(500)

    mocks.rpc.mockResolvedValueOnce({
      data: [{ deleted: -1, skippedActive: 0, anomalous: 0, remainingEligible: 0 }],
      error: null,
    })
    expect((await GET(request(`Bearer ${SECRET}`))).status).toBe(500)
    expect(mocks.reportOpsAlert).not.toHaveBeenCalled()
  })

  it('is registered as an hourly Vercel cron', () => {
    expect(vercelConfig.crons).toContainEqual({
      path: '/api/cron/mission-control-preview-cleanup',
      schedule: '0 * * * *',
    })
  })
})
