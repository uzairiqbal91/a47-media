import { beforeEach, describe, expect, it, vi } from 'vitest'

const noticeAfterReportMock = vi.fn()
vi.mock('@/lib/ops/notify-urgent-alert', () => ({
  noticeAfterReport: (...args: unknown[]) => noticeAfterReportMock(...args),
}))

import { reportOpsAlert } from './report-ops-alert'

beforeEach(() => {
  noticeAfterReportMock.mockReset()
})

function clientWithInsert(error: { code?: string; message: string } | null) {
  return {
    from: vi.fn(() => {
      let operation = 'select'
      const query = {
        select: () => query,
        eq: () => query,
        maybeSingle: async () => ({ data: null, error: null }),
        insert: () => { operation = 'insert'; return query },
        then: (resolve: (value: unknown) => unknown) => Promise.resolve(
          operation === 'insert' ? { data: error ? null : [{ id: 'alert-1' }], error } : { data: null, error: null },
        ).then(resolve),
      }
      return query
    }),
  } as never
}

// A leased caller (the voice-clone reconciliation sweep) releases its claim on a NON-delivery so the
// next tick retries. `dropped` is the only outcome that means "no alert is live" — these two cases
// pin the boolean that call site derives, so a future change to OpsAlertOutcome can't silently make
// an undelivered alert look delivered.
describe('reportOpsAlert delivery result', () => {
  const report = { kind: 'test_alert', dedupeKey: 'job-1', message: 'Test alert' }

  it('reports `inserted` only after the alert insert is durably accepted', async () => {
    const result = await reportOpsAlert(clientWithInsert(null), report)
    expect(result.outcome).toBe('inserted')
    expect(result.outcome !== 'dropped').toBe(true)
  })

  it('reports `dropped` when the alert insert fails so a claimed caller can retry', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const result = await reportOpsAlert(clientWithInsert({ message: 'database unavailable' }), report)
    expect(result.outcome).toBe('dropped')
    expect(result.alertId).toBeNull()
  })
})

// ENG-1321 — every alert goes through the urgent notifier with its post-upsert status and count, so
// the notifier (not 40 call sites) decides who to tell.
describe('reportOpsAlert urgent notice', () => {
  it('hands an inserted alert to the notifier as open, first occurrence', async () => {
    const result = await reportOpsAlert(
      clientWithInsert(null),
      { kind: 'refund_failure', dedupeKey: 'gen-1', message: 'Refund failed' },
    )
    expect(result).toMatchObject({ outcome: 'inserted', status: 'open', occurrenceCount: 1 })
    expect(noticeAfterReportMock).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      kind: 'refund_failure',
      dedupeKey: 'gen-1',
      outcome: 'inserted',
      status: 'open',
      occurrenceCount: 1,
    }))
  })

  it('does not notify about an alert that was dropped', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await reportOpsAlert(clientWithInsert({ message: 'database unavailable' }), { kind: 'refund_failure', dedupeKey: 'gen-1', message: 'x' })
    expect(noticeAfterReportMock).not.toHaveBeenCalled()
  })

  it('keeps urgent bookkeeping on the returned context so a later full write cannot drop it', async () => {
    const urgent = {
      streak: 1,
      firstSentAt: '2026-10-16T04:00:00.000Z',
      remindersSent: 0,
      lastSentAt: '2026-10-16T04:00:00.000Z',
    }
    noticeAfterReportMock.mockResolvedValue(urgent)
    const result = await reportOpsAlert(clientWithInsert(null), {
      kind: 'editorial_source_watchdog',
      dedupeKey: 'daily',
      message: 'No editorial articles arrived in the last 24 hours',
      context: { checkedAt: '2026-10-16T07:00:00.000Z' },
    })
    // The editorial watchdog replaces ops_alerts.context from this object. Without `urgent`,
    // the next day's firing has no firstSentAt and sends another first email.
    const merged: Record<string, unknown> = { ...result.context, linearIssueId: 'lin_1' }
    expect(merged.urgent).toEqual(urgent)
    expect(merged.checkedAt).toBe('2026-10-16T07:00:00.000Z')
    expect(merged.linearIssueId).toBe('lin_1')
  })
})
