import { describe, it, expect, vi, beforeEach } from 'vitest'
import { refundVoiceCredits } from '../refund-voice-credits'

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

describe('refundVoiceCredits', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  it('refunds via refund_voice_credits with the stored amount and returns true', async () => {
    const client = clientWithRpc({ data: 105 })
    const ok = await refundVoiceCredits(client, 'gen-1', 'pub-1', 5, 'provider error')
    expect(ok).toBe(true)
    expect((client as { rpc: ReturnType<typeof vi.fn> }).rpc).toHaveBeenCalledWith('refund_voice_credits', {
      p_publisher_id: 'pub-1',
      p_amount: 5,
      p_description: expect.stringContaining('gen-1'),
      p_voice_gen_id: 'gen-1',
    })
  })

  it('returns false without calling the RPC for zero or negative amounts', async () => {
    const client = clientWithRpc({ data: 100 })
    expect(await refundVoiceCredits(client, 'g', 'p', 0, 'r')).toBe(false)
    expect(await refundVoiceCredits(client, 'g', 'p', -3, 'r')).toBe(false)
    expect((client as { rpc: ReturnType<typeof vi.fn> }).rpc).not.toHaveBeenCalled()
  })

  it('treats the -1 sentinel as already-refunded: false, and no alert', async () => {
    const ok = await refundVoiceCredits(clientWithRpc({ data: -1 }), 'g', 'p', 5, 'replay')
    expect(ok).toBe(false)
    expect(reportRefundFailure).not.toHaveBeenCalled()
  })

  it('an RPC { error } is reported and returns false — never swallowed as success', async () => {
    const ok = await refundVoiceCredits(clientWithRpc({ error: { message: 'boom' } }), 'g', 'p', 5, 'fail')
    expect(ok).toBe(false)
    expect(reportRefundFailure).toHaveBeenCalledOnce()
  })

  it('a thrown network error is reported and returns false — it does not propagate', async () => {
    const ok = await refundVoiceCredits(clientWithRpc('throw'), 'g', 'p', 5, 'net')
    expect(ok).toBe(false)
    expect(reportRefundFailure).toHaveBeenCalledOnce()
  })
})
