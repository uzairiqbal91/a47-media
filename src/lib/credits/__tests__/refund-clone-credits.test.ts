import { beforeEach, describe, expect, it, vi } from 'vitest'
import { refundCloneCredits } from '../refund-clone-credits'

vi.mock('@/lib/ops/report-refund-failure', () => ({
  reportRefundFailure: vi.fn().mockResolvedValue(undefined),
}))

import { reportRefundFailure } from '@/lib/ops/report-refund-failure'

function clientWithRpc(result: { data?: unknown; error?: { message: string } } | 'throw') {
  return {
    rpc: result === 'throw'
      ? vi.fn().mockRejectedValue(new Error('network down'))
      : vi.fn().mockResolvedValue({ data: result.data ?? null, error: result.error ?? null }),
  } as never
}

describe('refundCloneCredits', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  it('uses the clone-specific RPC and the stored row amount', async () => {
    const client = clientWithRpc({ data: 25 })

    await expect(refundCloneCredits(client, 'clone-1', 'pub-1', 5, 'provider')).resolves.toBe(true)
    expect((client as { rpc: ReturnType<typeof vi.fn> }).rpc).toHaveBeenCalledWith('refund_clone_credits', {
      p_publisher_id: 'pub-1',
      p_amount: 5,
      p_description: 'Voice clone refund — provider — 5 credits — clone clone-1',
      p_clone_id: 'clone-1',
    })
  })

  it('returns false without calling the RPC for a non-positive stored amount', async () => {
    const client = clientWithRpc({ data: 25 })

    await expect(refundCloneCredits(client, 'clone-1', 'pub-1', 0, 'provider')).resolves.toBe(false)
    await expect(refundCloneCredits(client, 'clone-1', 'pub-1', -1, 'provider')).resolves.toBe(false)
    expect((client as { rpc: ReturnType<typeof vi.fn> }).rpc).not.toHaveBeenCalled()
  })

  it('treats the -1 replay or ineligible-state sentinel as an idempotent no-op', async () => {
    await expect(refundCloneCredits(clientWithRpc({ data: -1 }), 'c', 'p', 5, 'retry'))
      .resolves.toBe(false)
    expect(reportRefundFailure).not.toHaveBeenCalled()
  })

  it('reports an RPC error against cloned_voices and returns false', async () => {
    await expect(refundCloneCredits(clientWithRpc({ error: { message: 'boom' } }), 'c', 'p', 5, 'provider'))
      .resolves.toBe(false)

    expect(reportRefundFailure).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      dedupeKey: 'c',
      context: expect.objectContaining({ table: 'cloned_voices', rpc: 'refund_clone_credits' }),
    }))
  })

  it('reports a thrown network error and returns false', async () => {
    await expect(refundCloneCredits(clientWithRpc('throw'), 'c', 'p', 5, 'network'))
      .resolves.toBe(false)
    expect(reportRefundFailure).toHaveBeenCalledOnce()
  })
})
