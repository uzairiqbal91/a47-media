/**
 * ENG-298 U5 — the watchdog's alarm rules and its Linear reconciliation.
 *
 * The rules matter more than the plumbing: an alarm that fires on a two-article day trains everyone
 * to ignore it, and one that stays quiet through a low-volume regression is the four-month silence
 * this whole plan exists to end. Every arm below is one of those two mistakes, made deliberately.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

const reportOpsAlertMock = vi.fn()
vi.mock('@/lib/ops/report-ops-alert', () => ({
  reportOpsAlert: (...args: unknown[]) => reportOpsAlertMock(...args),
}))

const fileLinearIssueMock = vi.fn()
const readLinearIssueStateMock = vi.fn()
const reopenLinearIssueMock = vi.fn()
/**
 * ENG-433 — writes are permitted by default here so every test below keeps measuring the
 * file/reopen/leave-alone reconcile logic it was written for. The environment guard itself is
 * proven in `src/lib/ops/linear-issues.test.ts`, against the real implementation; the one arm in
 * this file that exercises the refusal sets this mock explicitly.
 */
const linearWriteRefusalMock = vi.fn<() => string | null>(() => null)
vi.mock('@/lib/ops/linear-issues', () => ({
  fileLinearIssue: (...args: unknown[]) => fileLinearIssueMock(...args),
  readLinearIssueState: (...args: unknown[]) => readLinearIssueStateMock(...args),
  reopenLinearIssue: (...args: unknown[]) => reopenLinearIssueMock(...args),
  linearWriteRefusal: () => linearWriteRefusalMock(),
}))

let newsRows: { created_at: string; sources: unknown }[] = []
let newsError: { message: string } | null = null
const alertUpdates: Record<string, unknown>[] = []

vi.mock('@/lib/supabase/server', () => ({
  createServiceClient: async () => ({
    from(table: string) {
      const chain: Record<string, unknown> = {}
      const self = () => chain
      chain.select = self
      chain.eq = (..._args: unknown[]) => chain
      chain.gte = self
      chain.order = self
      chain.limit = () => Promise.resolve({ data: newsError ? null : newsRows, error: newsError })
      chain.update = (patch: Record<string, unknown>) => {
        if (table === 'ops_alerts') alertUpdates.push(patch)
        return { eq: () => Promise.resolve({ error: null }) }
      }
      return chain
    },
  }),
}))

import { GET } from './route'

const SECRET = 'cron-secret-298'
const SOURCED = [{ url: 'https://reuters.com/a' }]

function request(auth = `Bearer ${SECRET}`) {
  return new Request('https://example.com/api/cron/editorial-source-watchdog', {
    headers: auth ? { authorization: auth } : {},
  })
}

function arrivals(spec: { hoursAgo: number; sourced: boolean }[]) {
  return spec.map((s) => ({
    created_at: new Date(Date.now() - s.hoursAgo * 60 * 60 * 1000).toISOString(),
    sources: s.sourced ? SOURCED : [],
  }))
}

const alarmKinds = () => reportOpsAlertMock.mock.calls.map((c) => (c[1] as { dedupeKey: string }).dedupeKey)

beforeEach(() => {
  process.env.CRON_SECRET = SECRET
  newsRows = []
  newsError = null
  alertUpdates.length = 0
  reportOpsAlertMock.mockReset()
  reportOpsAlertMock.mockResolvedValue({ outcome: 'inserted', alertId: 'alert-1', context: {} })
  linearWriteRefusalMock.mockReset()
  linearWriteRefusalMock.mockReturnValue(null)
  fileLinearIssueMock.mockReset()
  fileLinearIssueMock.mockResolvedValue({
    ok: true,
    data: { id: 'lin-1', identifier: 'ENG-999', url: 'https://linear.app/x/issue/ENG-999' },
  })
  readLinearIssueStateMock.mockReset()
  readLinearIssueStateMock.mockResolvedValue({ ok: true, data: { closed: false, stateName: 'Todo' } })
  reopenLinearIssueMock.mockReset()
  reopenLinearIssueMock.mockResolvedValue({ ok: true, data: { stateName: 'Todo' } })
})

describe('auth', () => {
  it('401s without the bearer token', async () => {
    expect((await GET(request(''))).status).toBe(401)
  })

  it('401s on the wrong token', async () => {
    expect((await GET(request('Bearer nope'))).status).toBe(401)
  })

  it('401s when CRON_SECRET is unset — never open by default', async () => {
    delete process.env.CRON_SECRET
    expect((await GET(request('Bearer '))).status).toBe(401)
  })
})

describe('R4 alarm arms', () => {
  it('AE4: 10 arrivals with 3 sourced raises the sourcing-drop alert and files a Linear ticket', async () => {
    newsRows = arrivals([
      ...Array.from({ length: 3 }, () => ({ hoursAgo: 2, sourced: true })),
      ...Array.from({ length: 7 }, () => ({ hoursAgo: 3, sourced: false })),
    ])

    const body = await (await GET(request())).json()

    expect(body.alarms).toContain('daily_share')
    expect(alarmKinds()).toContain('editorial_sourced_share_24h')
    expect(fileLinearIssueMock).toHaveBeenCalled()
    expect(body.linear.daily_share).toBe('filed:ENG-999')
  })

  it('AE5: zero arrivals raises the zero-ingest alert', async () => {
    newsRows = []
    const body = await (await GET(request())).json()
    expect(body.alarms).toEqual(['zero_ingest'])
    expect(alarmKinds()).toEqual(['editorial_zero_ingest'])
  })

  it('AE10: 2 unsourced arrivals fire NEITHER alarm — below the five-arrival floor', async () => {
    newsRows = arrivals([
      { hoursAgo: 1, sourced: false },
      { hoursAgo: 2, sourced: false },
    ])

    const body = await (await GET(request())).json()

    expect(body.alarms).toEqual([])
    expect(reportOpsAlertMock).not.toHaveBeenCalled()
  })

  it('a healthy day (≥5 arrivals, ≥80% sourced) raises nothing', async () => {
    newsRows = arrivals([
      ...Array.from({ length: 9 }, () => ({ hoursAgo: 2, sourced: true })),
      { hoursAgo: 2, sourced: false },
    ])

    const body = await (await GET(request())).json()

    expect(body.alarms).toEqual([])
    expect(body.window24h.share).toBeCloseTo(0.9)
  })

  it('exactly 80% sourced is healthy — the floor is inclusive', async () => {
    newsRows = arrivals([
      ...Array.from({ length: 8 }, () => ({ hoursAgo: 2, sourced: true })),
      ...Array.from({ length: 2 }, () => ({ hoursAgo: 2, sourced: false })),
    ])
    const body = await (await GET(request())).json()
    expect(body.alarms).toEqual([])
  })

  it('AE11: four low-volume days, mostly unsourced, fire the 7-day slow-burn arm alone', async () => {
    // Each day sits UNDER the five-arrival floor, so no daily arm can ever see this.
    newsRows = arrivals([
      { hoursAgo: 2, sourced: true },
      { hoursAgo: 3, sourced: false },
      { hoursAgo: 26, sourced: false },
      { hoursAgo: 27, sourced: false },
      { hoursAgo: 50, sourced: false },
      { hoursAgo: 51, sourced: true },
      { hoursAgo: 74, sourced: false },
      { hoursAgo: 75, sourced: false },
    ])

    const body = await (await GET(request())).json()

    expect(body.alarms).toEqual(['slow_burn'])
    expect(body.window24h.arrivals).toBe(2)
    expect(body.window7d.arrivals).toBe(8)
    expect(alarmKinds()).toEqual(['editorial_sourced_share_7d'])
  })

  it('KTD3: a failed probe files the could-not-measure alert, never a sourcing alarm', async () => {
    newsError = { message: 'connection reset' }

    const response = await GET(request())
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(body.measured).toBe(false)
    expect(alarmKinds()).toEqual(['editorial_watchdog_probe_failed'])
    // The distinction that matters: not healthy, and not the sourcing alarm either.
    expect(alarmKinds()).not.toContain('editorial_sourced_share_24h')
  })

  it('the dedupe keys are static — a date-stamped key would mint a ticket a day', async () => {
    newsRows = []
    await GET(request())
    const first = alarmKinds()
    reportOpsAlertMock.mockClear()
    await GET(request())
    expect(alarmKinds()).toEqual(first)
    expect(first[0]).not.toMatch(/\d{4}-\d{2}-\d{2}/)
  })
})

describe('R5 / AE6 — Linear reconciliation', () => {
  it('does not file a second ticket when the alert already carries an issue id', async () => {
    newsRows = []
    reportOpsAlertMock.mockResolvedValue({
      outcome: 'bumped',
      alertId: 'alert-1',
      context: { linearIssueId: 'lin-1', linearIssueIdentifier: 'ENG-999' },
    })

    const body = await (await GET(request())).json()

    expect(fileLinearIssueMock).not.toHaveBeenCalled()
    expect(body.linear.zero_ingest).toBe('left_open')
  })

  it('reopens the ticket when it was closed while the alarm persists', async () => {
    newsRows = []
    reportOpsAlertMock.mockResolvedValue({
      outcome: 'bumped',
      alertId: 'alert-1',
      context: { linearIssueId: 'lin-1' },
    })
    readLinearIssueStateMock.mockResolvedValue({ ok: true, data: { closed: true, stateName: 'Done' } })

    const body = await (await GET(request())).json()

    expect(reopenLinearIssueMock).toHaveBeenCalledWith('lin-1')
    expect(fileLinearIssueMock).not.toHaveBeenCalled()
    expect(body.linear.zero_ingest).toMatch(/^reopened:/)
  })

  it('a day-1 filing failure is recorded and retried on day 2', async () => {
    newsRows = []
    fileLinearIssueMock.mockResolvedValueOnce({ ok: false, error: 'Linear HTTP 503' })

    const day1 = await (await GET(request())).json()
    expect(day1.linear.zero_ingest).toBe('file_failed:Linear HTTP 503')
    expect(alertUpdates.at(-1)).toMatchObject({ context: expect.objectContaining({ linearLastError: 'Linear HTTP 503' }) })

    // Day 2: still no stored issue id, so the reconciler tries again rather than giving up.
    const day2 = await (await GET(request())).json()
    expect(day2.linear.zero_ingest).toBe('filed:ENG-999')
  })

  it('a Linear outage leaves the ops alert intact and the cron 200', async () => {
    newsRows = []
    fileLinearIssueMock.mockResolvedValue({ ok: false, error: 'Linear HTTP 500' })

    const response = await GET(request())
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(reportOpsAlertMock).toHaveBeenCalledTimes(1)
    expect(body.linear.zero_ingest).toMatch(/^file_failed:/)
  })

  it('does not file when the ops alert itself was dropped — a ticket nothing remembers is a daily duplicate', async () => {
    newsRows = []
    reportOpsAlertMock.mockResolvedValue({ outcome: 'dropped', alertId: null, context: {} })

    const body = await (await GET(request())).json()

    expect(fileLinearIssueMock).not.toHaveBeenCalled()
    expect(body.linear.zero_ingest).toBe('skipped_alert_dropped')
  })

  /**
   * ENG-433. This is the shape of the 2026-08-27 incident: a preview deployment reads the PREVIEW
   * database, correctly finds it empty, correctly raises the alarm — and must not turn that into a
   * ticket on the one production board.
   */
  it('raises the ops alert but files no ticket when the environment refuses writes', async () => {
    newsRows = []
    linearWriteRefusalMock.mockReturnValue('non-production environment (VERCEL_ENV=preview)')

    const response = await GET(request())
    const body = await response.json()

    expect(response.status).toBe(200)
    // The alert is the unconditional half of the delivery and still lands (KTD4). Losing it too
    // would leave a preview run with no record that its own database looked dead.
    expect(reportOpsAlertMock).toHaveBeenCalledTimes(1)
    expect(fileLinearIssueMock).not.toHaveBeenCalled()
    expect(reopenLinearIssueMock).not.toHaveBeenCalled()
    // Named as a deliberate skip, never `file_failed:` — an operator reading this must not go
    // looking for a Linear outage that did not happen.
    expect(body.linear.zero_ingest).toBe('skipped_non_production')
    // And no bogus error is written into the alert's context.
    expect(alertUpdates.some((u) => JSON.stringify(u).includes('linearLastError'))).toBe(false)
  })
})
