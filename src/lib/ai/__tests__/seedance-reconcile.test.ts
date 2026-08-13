import { describe, expect, it, vi } from 'vitest'
import { reconcileSeedanceCompletion } from '@/lib/ai/seedance-reconcile'

function client(rpcResult: { data: number | null; error: { message: string } | null }) {
  return {
    rpc: vi.fn().mockResolvedValue(rpcResult),
  }
}

const row = {
  id: '850e2935-3b1d-4d36-9eef-6968618c868b',
  publisher_id: 'publisher-1',
  credit_cost: 21,
  model: 'seedance-2-0',
  options: { resolution: '720p' },
}

describe('reconcileSeedanceCompletion', () => {
  it('adjusts the measured job from its conservative hold to 17 credits', async () => {
    const mock = client({ data: 100, error: null })
    await reconcileSeedanceCompletion(mock as never, row, 454_500)
    expect(mock.rpc).toHaveBeenCalledWith('adjust_ai_video_credits', expect.objectContaining({ p_amount: 4 }))
  })

  it('does nothing when usage is absent or would increase the charge', async () => {
    const mock = client({ data: 100, error: null })
    await reconcileSeedanceCompletion(mock as never, row, undefined)
    await reconcileSeedanceCompletion(mock as never, { ...row, credit_cost: 5 }, 454_500)
    expect(mock.rpc).not.toHaveBeenCalled()
  })

  it('does not lower stored credit cost when the adjustment fails', async () => {
    const mock = client({ data: null, error: { message: 'rpc unavailable' } })
    await reconcileSeedanceCompletion(mock as never, row, 454_500)
    expect(mock.rpc).toHaveBeenCalledOnce()
  })
})
