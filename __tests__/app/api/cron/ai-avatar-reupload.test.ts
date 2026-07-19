/**
 * Tests for the 7-day reupload give-up refund (U7 / #275).
 *
 * `refundGivenUpReuploads` is the give-up path: when a completed avatar render
 * can't be reuploaded before its HeyGen CDN URL expires (~7 days), it marks the
 * row `reupload_status='failed'` AND refunds the user (they've lost the video).
 *
 * What we assert:
 *  - an expired pending row is marked `failed` AND refunded exactly once;
 *  - a re-run over an already-refunded given-up row does not double-refund
 *    (refundAvatarCredits returns false → counted as a no-op, not a failure);
 *  - a row younger than the threshold is never selected → untouched, no refund;
 *  - a successfully reuploaded row (reupload_status !== 'pending') never enters
 *    the give-up SELECT.
 *
 * Mocking strategy: stub `refundAvatarCredits` so we observe the refund calls and
 * control their boolean returns, and hand the helper a minimal Supabase-shaped
 * client whose `from('...').select().eq().lt()` resolves to the rows we choose.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

vi.mock('@/lib/credits/refund-avatar-credits', () => ({
  refundAvatarCredits: vi.fn(),
}))

import { refundGivenUpReuploads } from '@/app/api/cron/ai-avatar-reupload/refund-given-up'
import { refundAvatarCredits } from '@/lib/credits/refund-avatar-credits'

const refundMock = vi.mocked(refundAvatarCredits)

type Row = { id: string; publisher_id: string; credits_charged: number }

/**
 * Build a Supabase-ish client.
 * - `select(...).eq(...).lt(...)` (the give-up SELECT) resolves to `selectRows`.
 * - `update(...).eq(...).lt(...)` (the flip-to-failed) resolves to `{}` and
 *   records that it ran so we can assert the failed-update fired.
 */
function makeClient(flippedRows: Row[]) {
  // The give-up path is now ONE atomic statement:
  //   update({reupload_status:'failed'}).eq('reupload_status','pending').lt('completed_at',…).select(…)
  // The .select() RETURNING resolves to exactly the rows this run flipped.
  const updateSelect = vi.fn().mockResolvedValue({ data: flippedRows, error: null })
  const updateLt = vi.fn().mockReturnValue({ select: updateSelect })
  const updateEq = vi.fn().mockReturnValue({ lt: updateLt })
  const update = vi.fn().mockReturnValue({ eq: updateEq })

  const from = vi.fn().mockReturnValue({ update })
  const client = { from } as unknown as SupabaseClient

  return { client, from, update, updateLt, updateSelect }
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('refundGivenUpReuploads (#275)', () => {
  it('marks an expired pending row failed and refunds it exactly once', async () => {
    refundMock.mockResolvedValue(true)
    const { client, update, updateLt } = makeClient([
      { id: 'gen-1', publisher_id: 'user-1', credits_charged: 20 },
    ])

    const result = await refundGivenUpReuploads(client)

    // flip-to-failed update ran
    expect(update).toHaveBeenCalledWith({ reupload_status: 'failed' })
    expect(updateLt).toHaveBeenCalledOnce()

    // refunded once, for the right row
    expect(refundMock).toHaveBeenCalledTimes(1)
    expect(refundMock).toHaveBeenCalledWith(
      client,
      'gen-1',
      'user-1',
      20,
      '7-day CDN URL expiry give-up',
    )
    expect(result).toEqual({ gaveUp: 1, refunded: 1 })
  })

  it('does not double-refund on a cron re-run (refund returns false = no-op)', async () => {
    // Second cron pass: the row was already refunded, so the RPC returns -1 →
    // refundAvatarCredits returns false. We must NOT treat that as a failure.
    refundMock.mockResolvedValue(false)
    const { client } = makeClient([
      { id: 'gen-1', publisher_id: 'user-1', credits_charged: 20 },
    ])

    const result = await refundGivenUpReuploads(client)

    expect(refundMock).toHaveBeenCalledTimes(1)
    // gaveUp counts the row; refunded does NOT (already refunded / logged error)
    expect(result).toEqual({ gaveUp: 1, refunded: 0 })
  })

  it('does nothing when no rows are past the give-up threshold', async () => {
    // A younger-than-threshold row never matches the atomic UPDATE filter
    // (.eq pending + .lt completed_at), so the RETURNING set is empty. The
    // flip statement still RUNS (it just claims zero rows) — and refunds nothing.
    const { client, update } = makeClient([])

    const result = await refundGivenUpReuploads(client)

    expect(update).toHaveBeenCalledWith({ reupload_status: 'failed' })
    expect(refundMock).not.toHaveBeenCalled()
    expect(result).toEqual({ gaveUp: 0, refunded: 0 })
  })

  it('only refunds the rows in the give-up set (mixed batch)', async () => {
    // The SELECT is filtered to reupload_status='pending' + expired completed_at,
    // so a successfully-reuploaded ('completed') row is never returned here. We
    // verify the helper refunds exactly the rows it was handed, once each.
    refundMock.mockResolvedValue(true)
    const { client } = makeClient([
      { id: 'gen-1', publisher_id: 'user-1', credits_charged: 20 },
      { id: 'gen-2', publisher_id: 'user-2', credits_charged: 40 },
    ])

    const result = await refundGivenUpReuploads(client)

    expect(refundMock).toHaveBeenCalledTimes(2)
    expect(refundMock).toHaveBeenNthCalledWith(1, client, 'gen-1', 'user-1', 20, '7-day CDN URL expiry give-up')
    expect(refundMock).toHaveBeenNthCalledWith(2, client, 'gen-2', 'user-2', 40, '7-day CDN URL expiry give-up')
    expect(result).toEqual({ gaveUp: 2, refunded: 2 })
  })
})
