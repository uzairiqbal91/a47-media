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
const generateSpy = vi.fn()
vi.mock('@/lib/ai/gemini-video-provider', () => ({
  generateGeminiVideo: (...args: unknown[]) => generateSpy(...args),
}))
vi.mock('@/lib/credits/refund-video-credits', () => ({
  refundVideoCredits: (...args: unknown[]) => refundSpy(...args),
}))
vi.mock('@/lib/ops/report-ops-alert', () => ({ reportOpsAlert: vi.fn(async () => undefined) }))

import { recoverStuckGoogleJobs } from '@/lib/ai/drain-pending-jobs'
import { submitGoogleFallbackJobs } from '@/lib/ai/submit-google-fallback'

/**
 * Chainable Supabase mock. The ENG-623 idle probe ends at `.limit(1)` and over-includes.
 * The recovery SELECT chain (.from().select().eq().in().or()) is a thenable that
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
  // Probe always finds a row so the recovery query still runs (over-include, not skip).
  b.limit = () => Promise.resolve({ data: [{ id: 'probe' }], error: null })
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

  it('leaves a Gemini row whose request got no answer for ops to decide (ENG-1335)', async () => {
    const { client } = mockClient([{
      id: 'row-1',
      publisher_id: 'p1',
      credit_cost: 10,
      options: { submitIndeterminate: { provider: 'google', at: '2026-10-16T08:00:00.000Z', accountIndex: null, reason: 'timeout' } },
    }])
    const { recovered } = await recoverStuckGoogleJobs(client)
    expect(recovered).toBe(0)
    expect(refundSpy).not.toHaveBeenCalled()
  })

  it('refunds a genuinely stuck row the query returns', async () => {
    const { client } = mockClient([{ id: 'row-1', publisher_id: 'p1', credit_cost: 10 }])
    const { recovered } = await recoverStuckGoogleJobs(client)
    expect(recovered).toBe(1)
    expect(refundSpy).toHaveBeenCalledTimes(1)
  })
})

describe('submitGoogleFallbackJobs receipt contract', () => {
  function fallbackClient(charged: boolean) {
    const row: Record<string, unknown> = {
      id: 'google-1', publisher_id: 'publisher-1', media_request_id: 'request-1',
      prompt: 'A street', model: 'gemini-omni-flash', provider: 'google',
      options: { keyframeUrl: 'https://example.test/frame.png' }, credit_cost: 6, fallback_stage: 2,
    }
    const receiptReads: Array<Record<string, unknown>> = []
    const updates: Array<Record<string, unknown>> = []
    const client = {
      from(table: string) {
        let columns: string[] = []
        let update: Record<string, unknown> | undefined
        const eqs: Record<string, unknown> = {}
        const resolve = () => {
          if (table === 'credit_transactions') {
            return { data: charged ? [{ publisher_id: 'publisher-1', media_request_id: 'request-1' }] : [], error: null }
          }
          if (table === 'media_generation_requests') {
            receiptReads.push({ columns, eqs })
            return { data: { settings: { routingMode: 'manual' } }, error: null }
          }
          if (update) {
            updates.push(update)
            return { data: { id: row.id }, error: null }
          }
          return { data: [Object.fromEntries(columns.map(column => [column, row[column]]))], error: null }
        }
        const b = {
          select: (selected: string) => { columns = selected.split(',').map(column => column.trim()); return b },
          eq: (column: string, value: unknown) => { eqs[column] = value; return b },
          in: () => b,
          gte: () => b,
          is: () => b,
          order: () => b,
          limit: () => b,
          update: (payload: Record<string, unknown>) => { update = payload; return b },
          maybeSingle: async () => resolve(),
          then: (onFulfilled: (value: unknown) => unknown) => Promise.resolve(resolve()).then(onFulfilled),
        }
        return b
      },
    }
    return { client, receiptReads, updates }
  }

  it('never renders a row with no recorded charge (ENG-2374)', async () => {
    refundSpy.mockClear()
    generateSpy.mockClear()
    const { client, updates } = fallbackClient(false)

    expect(await submitGoogleFallbackJobs(client as never)).toEqual({ rendered: 0, failed: 0 })
    expect(generateSpy).not.toHaveBeenCalled()
    expect(refundSpy).not.toHaveBeenCalled()
    expect(updates).toEqual([expect.objectContaining({ options: expect.objectContaining({ chargeHeldAt: expect.any(String) }) })])
  })

  it('carries the request and owner into fallback policy lookup and refunds a terminal failure', async () => {
    refundSpy.mockClear()
    generateSpy.mockRejectedValueOnce(new Error('Gemini render failed'))
    const { client, receiptReads, updates } = fallbackClient(true)

    const result = await submitGoogleFallbackJobs(client as never)

    expect(receiptReads).toEqual([{ columns: ['settings'], eqs: { id: 'request-1', publisher_id: 'publisher-1' } }])
    expect(updates.map(update => update.status)).toEqual(['processing', 'failed'])
    expect(result).toEqual({ rendered: 0, failed: 1 })
    expect(refundSpy).toHaveBeenCalledExactlyOnceWith(client, 'google-1', 'publisher-1', 6, 'gemini fallback failed')
  })
})
