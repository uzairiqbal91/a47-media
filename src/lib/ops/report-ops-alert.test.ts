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

describe('reportOpsAlert delivery result', () => {
  const report = { kind: 'test_alert', dedupeKey: 'job-1', message: 'Test alert' }

  it('returns true only after the alert insert is durably accepted', async () => {
    await expect(reportOpsAlert(clientWithInsert(null), report)).resolves.toBe(true)
  })

  it('returns false when the alert insert fails so a claimed caller can retry', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await expect(reportOpsAlert(clientWithInsert({ message: 'database unavailable' }), report)).resolves.toBe(false)
  })
})
