import { describe, expect, it, vi } from 'vitest'
import { reportOpsAlert } from './report-ops-alert'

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
          operation === 'insert' ? { data: null, error } : { data: null, error: null },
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
