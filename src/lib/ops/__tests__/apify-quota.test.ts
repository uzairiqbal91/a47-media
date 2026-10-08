/** ENG-1148 — the Apify monthly cap is named as itself, everywhere a client or the team reads it. */
import { describe, expect, it, vi } from 'vitest'

const reportOpsAlert = vi.fn(async () => ({ outcome: 'inserted' }))
vi.mock('../report-ops-alert', () => ({ reportOpsAlert: (...args: unknown[]) => reportOpsAlert(...(args as [])) }))

import { isApifyQuotaError, reportApifyQuotaExhausted } from '../apify-quota'

describe('the Apify cap (8 Oct: "Monthly usage hard limit exceeded")', () => {
  it('is recognised in Apify\'s wording, and nothing else is', () => {
    expect(isApifyQuotaError('Monthly usage hard limit exceeded')).toBe(true)
    expect(isApifyQuotaError('By launching this job you will exceed the memory limit')).toBe(false)
    expect(isApifyQuotaError('the read did not complete (TIMED-OUT)')).toBe(false)
    expect(isApifyQuotaError(null)).toBe(false)
    // Our own usage gate's wording is not Apify's cap.
    expect(isApifyQuotaError('There is not enough usage left this week for the morning video.')).toBe(false)
  })

  it('raises ONE staff alert per day, deduped on the provider and the date', async () => {
    await reportApifyQuotaExhausted({} as never, 'Monthly usage hard limit exceeded', new Date('2026-10-08T00:34:00Z'))
    expect(reportOpsAlert).toHaveBeenCalledWith({}, expect.objectContaining({ kind: 'provider_quota_exhausted', dedupeKey: 'apify:2026-10-08' }))
  })
})
