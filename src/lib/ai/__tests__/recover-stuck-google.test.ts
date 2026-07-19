/**
 * recoverStuckGoogleJobs must NOT fail+refund a live Gemini moderation-fallback render.
 *
 * A stage-2 (google) fallback row keeps the OLD created_at from its Seedance attempt — it is "born
 * stale" — so the recovery leg must age the current attempt from processing_started_at, and must leave
 * stage-2 rows still `pending` for the synchronous google submit leg to submitGoogleFallbackJobs. This
 * test pins that query contract so a revert to a plain created_at cutoff can't slip back in.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

const refundSpy = vi.fn().mockResolvedValue(undefined)
vi.mock('@/lib/credits/refund-video-credits', () => ({
  refundVideoCredits: (...args: unknown[]) => refundSpy(...args),
}))

import { recoverStuckGoogleJobs } from '@/lib/ai/drain-pending-jobs'

/**
 * Chainable Supabase mock. The SELECT chain (.from().select().eq().in().or()) is a thenable that
 * resolves to `selectRows`; it records the `.or()` filter string. The CAS UPDATE chain resolves via
 * .maybeSingle() to a claimed row so any returned row would be refunded.
 */
function mockClient(selectRows: Array<Record<string, unknown>>) {
  let orFilter = ''
  const b: Record<string, unknown> = {}
  b.from = () => b
  b.select = () => b
  b.eq = () => b
  b.in = () => b
  b.update = () => b
  b.or = (f: string) => { orFilter = f; return b }
  // The SELECT is awaited directly (no maybeSingle): make the builder a thenable.
  b.then = (resolve: (v: { data: unknown; error: null }) => unknown) =>
    resolve({ data: selectRows, error: null })
  b.maybeSingle = () => Promise.resolve({ data: { id: 'row-1' }, error: null })
  return { client: b as never, getOrFilter: () => orFilter }
}

describe('recoverStuckGoogleJobs query contract', () => {
  beforeEach(() => refundSpy.mockClear())

  it('ages from processing_started_at and guards the created_at fallback with fallback_stage < 2', async () => {
    const { client, getOrFilter } = mockClient([])
    await recoverStuckGoogleJobs(client)
    const f = getOrFilter()
    // Current-attempt clock is the primary age signal (protects a live re-routed render).
    expect(f).toMatch(/processing_started_at\.lt\./)
    // created_at is only a fallback for rows with NO clock…
    expect(f).toMatch(/processing_started_at\.is\.null/)
    expect(f).toMatch(/created_at\.lt\./)
    // …AND must exclude stage-2 rows owned by submitGoogleFallbackJobs (the born-stale case).
    expect(f).toMatch(/fallback_stage\.lt\.2/)
    // Guard against a straight created_at cutoff sneaking back as the ONLY signal.
    expect(f).not.toMatch(/^created_at\.lt\./)
  })

  it('refunds a genuinely stuck row the query returns', async () => {
    const { client } = mockClient([{ id: 'row-1', publisher_id: 'p1', credit_cost: 10 }])
    const { recovered } = await recoverStuckGoogleJobs(client)
    expect(recovered).toBe(1)
    expect(refundSpy).toHaveBeenCalledTimes(1)
  })
})
