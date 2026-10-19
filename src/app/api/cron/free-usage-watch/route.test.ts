import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const reportOpsAlertMock = vi.fn()
vi.mock('@/lib/ops/report-ops-alert', () => ({
  reportOpsAlert: (...args: unknown[]) => reportOpsAlertMock(...args),
}))

const rpcMock = vi.fn()
vi.mock('@/lib/supabase/server', () => ({
  createServiceClient: async () => ({ rpc: (...args: unknown[]) => rpcMock(...args) }),
}))

import { GET } from './route'

function cronRequest(secret = 'test-secret') {
  return new Request('http://localhost/api/cron/free-usage-watch', {
    headers: { authorization: `Bearer ${secret}` },
  })
}

function spendResult(usd: number, users = 3) {
  return { data: { usd, users, top: [{ user_id: 'u-1', usd }] }, error: null }
}

describe('free-usage-watch cron', () => {
  beforeEach(() => {
    vi.stubEnv('CRON_SECRET', 'test-secret')
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-10-19T10:55:00Z'))
    reportOpsAlertMock.mockReset().mockResolvedValue({ outcome: 'inserted' })
    rpcMock.mockReset()
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllEnvs()
  })

  it('rejects a request without the cron secret', async () => {
    const response = await GET(cronRequest('wrong'))
    expect(response.status).toBe(401)
    expect(rpcMock).not.toHaveBeenCalled()
  })

  it('stays quiet on a normal day and still prunes old signup rows', async () => {
    rpcMock.mockImplementation((name: string) =>
      name === 'free_tier_vendor_spend' ? spendResult(3.27) : { data: 2, error: null },
    )
    const response = await GET(cronRequest())
    expect(await response.json()).toMatchObject({ usd: 3.27, alerted: false, pruned: 2 })
    expect(reportOpsAlertMock).not.toHaveBeenCalled()
    expect(rpcMock).toHaveBeenCalledWith('free_tier_vendor_spend', {
      p_since: '2026-10-19T00:00:00.000Z',
      p_until: '2026-10-19T10:55:00.000Z',
    })
    expect(rpcMock).toHaveBeenCalledWith('prune_signup_events')
  })

  it('raises the urgent alert at $20 of free usage in one UTC day', async () => {
    rpcMock.mockImplementation((name: string) =>
      name === 'free_tier_vendor_spend' ? spendResult(24, 60) : { data: 0, error: null },
    )
    const response = await GET(cronRequest())
    expect(await response.json()).toMatchObject({ usd: 24, users: 60, alerted: true })
    expect(reportOpsAlertMock).toHaveBeenCalledTimes(1)
    const [, report] = reportOpsAlertMock.mock.calls[0]
    expect(report).toMatchObject({
      kind: 'free_tier_spend',
      dedupeKey: 'free_tier_spend_daily',
      context: { day: '2026-10-19', usd: 24, users: 60, thresholdUsd: 20, topUsers: [{ userId: 'u-1', usd: 24 }] },
    })
    expect(report.message).toContain('$24.00')
    expect(report.message).toContain('Nothing has been blocked')
  })

  it('reports a failed measurement instead of treating it as a quiet day', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    rpcMock.mockImplementation((name: string) =>
      name === 'free_tier_vendor_spend' ? { data: null, error: { message: 'timeout' } } : { data: 0, error: null },
    )
    const response = await GET(cronRequest())
    expect(await response.json()).toMatchObject({ usd: null, alerted: false })
    expect(reportOpsAlertMock).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ kind: 'free_tier_spend_probe', dedupeKey: 'free_tier_spend_probe_failed' }),
    )
  })
})
