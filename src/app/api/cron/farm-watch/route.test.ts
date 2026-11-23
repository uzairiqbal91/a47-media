import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const reportOpsAlertMock = vi.fn()
vi.mock('@/lib/ops/report-ops-alert', () => ({
  reportOpsAlert: (...args: unknown[]) => reportOpsAlertMock(...args),
}))

const rpcMock = vi.fn()
vi.mock('@/lib/supabase/server', () => ({
  createServiceClient: async () => ({ rpc: (...args: unknown[]) => rpcMock(...args) }),
}))

import type { FarmWatchMetrics } from '@/lib/ops/farm-watch'

import { GET } from './route'

function cronRequest(query = '', secret = 'test-secret') {
  return new Request(`http://localhost/api/cron/farm-watch${query}`, {
    headers: { authorization: `Bearer ${secret}` },
  })
}

const QUIET: FarmWatchMetrics = {
  signups_24h: 4,
  unknown_domain_signups_24h: 1,
  repeated_names_24h: null,
  repeated_unknown_domains_24h: null,
  gate_failures: 0,
  alias_signups_24h: 0,
  new_account_videos_24h: 0,
  h3_videos_24h_all: 2,
  reused_reference_files_24h: null,
  banned_account_videos_24h: 0,
  new_free_spenders_24h: 1,
  event_free_spenders_24h: 0,
  event_free_spenders_by_event_24h: null,
}

function metrics(overrides: Partial<FarmWatchMetrics> = {}) {
  return { data: { ...QUIET, ...overrides }, error: null }
}

describe('farm-watch cron', () => {
  beforeEach(() => {
    vi.stubEnv('CRON_SECRET', 'test-secret')
    reportOpsAlertMock.mockReset().mockResolvedValue({ outcome: 'inserted' })
    rpcMock.mockReset().mockResolvedValue(metrics())
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('rejects a request without the cron secret', async () => {
    const response = await GET(cronRequest('', 'wrong'))
    expect(response.status).toBe(401)
    expect(rpcMock).not.toHaveBeenCalled()
  })

  it('stays quiet on a normal day', async () => {
    const response = await GET(cronRequest())
    expect(await response.json()).toMatchObject({ test: false, fired: [], alerted: false, metrics: { signups_24h: 4 } })
    expect(rpcMock).toHaveBeenCalledWith('farm_watch_metrics')
    expect(reportOpsAlertMock).not.toHaveBeenCalled()
  })

  it('stays quiet just under every threshold', async () => {
    rpcMock.mockResolvedValue(metrics({ unknown_domain_signups_24h: 9, alias_signups_24h: 2, new_account_videos_24h: 19, new_free_spenders_24h: 9, event_free_spenders_24h: 29 }))
    const response = await GET(cronRequest())
    expect(await response.json()).toMatchObject({ fired: [], alerted: false })
  })

  it.each<[Partial<FarmWatchMetrics>, string]>([
    [{ unknown_domain_signups_24h: 10 }, 'unknown email domains'],
    [{ repeated_names_24h: [{ nm: 'Ali Khan', n: 4 }] }, 'Ali Khan ×4'],
    [{ repeated_unknown_domains_24h: [{ dom: 'tmpmail.xyz', n: 7 }] }, 'tmpmail.xyz ×7'],
    [{ gate_failures: 1 }, 'fail the free-plan check'],
    [{ alias_signups_24h: 3 }, 'email aliases'],
    [{ new_account_videos_24h: 20 }, 'videos from new accounts'],
    [{ reused_reference_files_24h: [{ f: 'ref.png', accts: 5 }] }, 'ref.png (5 accounts)'],
    [{ banned_account_videos_24h: 1 }, 'banned farm accounts'],
    [{ new_free_spenders_24h: 10 }, '10 new free accounts already spending usage'],
    [{ event_free_spenders_24h: 30, event_free_spenders_by_event_24h: [{ ev: 'made-up', n: 30 }] }, '30 new free accounts from event links already spending usage (alert at 30): made-up ×30'],
  ])('raises the urgent alert when %o', async (overrides, expected) => {
    rpcMock.mockResolvedValue(metrics(overrides))
    const response = await GET(cronRequest())
    expect(await response.json()).toMatchObject({ alerted: true })
    expect(reportOpsAlertMock).toHaveBeenCalledTimes(1)
    const [, report] = reportOpsAlertMock.mock.calls[0]
    expect(report).toMatchObject({ kind: 'farm_watch', dedupeKey: 'farm_watch_daily', context: { test: false } })
    expect(report.message).toContain(expected)
    expect(report.message).toContain('Nothing has been blocked')
  })

  it('stays quiet on an event day like PIVOT: event sign-ups that spend leave the 10-account count (ENG-2293)', async () => {
    rpcMock.mockResolvedValue(metrics({ new_free_spenders_24h: 1, event_free_spenders_24h: 10, event_free_spenders_by_event_24h: [{ ev: 'pivot', n: 10 }] }))
    const response = await GET(cronRequest())
    expect(await response.json()).toMatchObject({ fired: [], alerted: false })
  })

  it('raises a marked test alert on its own row with ?test=1, even on a quiet day', async () => {
    const response = await GET(cronRequest('?test=1'))
    expect(await response.json()).toMatchObject({ test: true, fired: [], alerted: true })
    const [, report] = reportOpsAlertMock.mock.calls[0]
    expect(report).toMatchObject({ kind: 'farm_watch', dedupeKey: 'farm_watch_test', context: { test: true } })
    expect(report.message).toContain('TEST')
  })

  it('reports a failed check instead of treating it as a quiet day', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    rpcMock.mockResolvedValue({ data: null, error: { message: 'function farm_watch_metrics() does not exist' } })
    const response = await GET(cronRequest())
    expect(await response.json()).toMatchObject({ metrics: null, alerted: false })
    expect(reportOpsAlertMock).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ kind: 'farm_watch_probe', dedupeKey: 'farm_watch_probe_failed' }),
    )
  })
})
