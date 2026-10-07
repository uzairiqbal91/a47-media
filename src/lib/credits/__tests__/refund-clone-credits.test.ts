import { beforeEach, describe, expect, it, vi } from 'vitest'
import { refundCloneCredits } from '../refund-clone-credits'

vi.mock('@/lib/ops/report-refund-failure', () => ({
  reportRefundFailure: vi.fn().mockResolvedValue(undefined),
}))

import { reportRefundFailure } from '@/lib/ops/report-refund-failure'

function clientWithRpc(
  result: { data?: unknown; error?: { message: string } } | 'throw',
  clone: { credits_refunded: boolean; status: string } | null = null,
) {
  const query = {
    select: vi.fn(),
    eq: vi.fn(),
    maybeSingle: vi.fn().mockResolvedValue({ data: clone, error: null }),
  }
  query.select.mockReturnValue(query)
  query.eq.mockReturnValue(query)
  return {
    rpc: result === 'throw'
      ? vi.fn().mockRejectedValue(new Error('network down'))
      : vi.fn().mockResolvedValue({ data: result.data ?? null, error: result.error ?? null }),
    from: vi.fn().mockReturnValue(query),
  } as never
}

describe('refundCloneCredits', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  it('uses the clone-specific RPC and the stored row amount', async () => {
    const client = clientWithRpc({ data: 25 })

    await expect(refundCloneCredits(client, 'clone-1', 'pub-1', 75, 'provider')).resolves.toBe('refunded')
    expect((client as { rpc: ReturnType<typeof vi.fn> }).rpc).toHaveBeenCalledWith('refund_clone_credits', {
      p_publisher_id: 'pub-1',
      p_amount: 75,
      p_description: 'Voice clone refund — provider — 75 cents — clone clone-1',
      p_clone_id: 'clone-1',
    })
  })

  it('returns not_chargeable without calling the RPC for a non-positive stored amount', async () => {
    const client = clientWithRpc({ data: 25 })

    await expect(refundCloneCredits(client, 'clone-1', 'pub-1', 0, 'provider')).resolves.toBe('not_chargeable')
    await expect(refundCloneCredits(client, 'clone-1', 'pub-1', -1, 'provider')).resolves.toBe('not_chargeable')
    expect((client as { rpc: ReturnType<typeof vi.fn> }).rpc).not.toHaveBeenCalled()
  })

  it('reloads a -1 sentinel and treats a concurrent refund as success', async () => {
    await expect(refundCloneCredits(
      clientWithRpc({ data: -1 }, { credits_refunded: true, status: 'failed' }),
      'c', 'p', 5, 'retry',
    )).resolves.toBe('already_refunded')
    expect(reportRefundFailure).not.toHaveBeenCalled()
  })

  it('alerts when a -1 sentinel reload proves the clone was not refunded', async () => {
    await expect(refundCloneCredits(
      clientWithRpc({ data: -1 }, { credits_refunded: false, status: 'ready' }),
      'c', 'p', 5, 'retry',
    )).resolves.toBe('failed')
    expect(reportRefundFailure).toHaveBeenCalledOnce()
  })

  it('reports an RPC error against cloned_voices and returns failed', async () => {
    await expect(refundCloneCredits(clientWithRpc({ error: { message: 'boom' } }), 'c', 'p', 5, 'provider'))
      .resolves.toBe('failed')

    expect(reportRefundFailure).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      dedupeKey: 'c',
      context: expect.objectContaining({ table: 'cloned_voices', rpc: 'refund_clone_credits' }),
    }))
  })

  it('reports a thrown network error and returns failed', async () => {
    await expect(refundCloneCredits(clientWithRpc('throw'), 'c', 'p', 5, 'network'))
      .resolves.toBe('failed')
    expect(reportRefundFailure).toHaveBeenCalledOnce()
  })
})
