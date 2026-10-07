import { describe, expect, it, vi } from 'vitest'
import { reconcileSeedanceCompletion, seedanceHasReferenceVideo } from '@/lib/ai/seedance-reconcile'

function client(rpcResult: { data: number | null; error: { message: string } | null }) {
  return {
    rpc: vi.fn().mockResolvedValue(rpcResult),
  }
}

const row = {
  id: '850e2935-3b1d-4d36-9eef-6968618c868b',
  publisher_id: 'publisher-1',
  // ENG-1142: usage cents — the hold for 10 s at 720p with the 15-second reference allowance.
  credit_cost: 564,
  model: 'seedance-2-0',
  options: {
    resolution: '720p',
    references: [{ role: 'reference_video', type: 'video', url: 'https://example.test/ref.mp4', durationSec: 15 }],
  },
}

describe('reconcileSeedanceCompletion', () => {
  it('adjusts the measured reference-video job from its conservative hold to 475 cents', async () => {
    const mock = client({ data: 100, error: null })
    await reconcileSeedanceCompletion(mock as never, row, 454_500)
    expect(mock.rpc).toHaveBeenCalledWith('adjust_ai_video_credits', expect.objectContaining({ p_amount: 89 }))
  })

  it('prices a job with no reference video at the no-reference rate (ENG-1140)', async () => {
    const mock = client({ data: 100, error: null })
    // Smart duration held 15 s at 720p (551 cents); a 5 s job's 108,000 tokens settle at 184.
    await reconcileSeedanceCompletion(mock as never, { ...row, credit_cost: 551, options: { resolution: '720p' } }, 108_000)
    expect(mock.rpc).toHaveBeenCalledWith('adjust_ai_video_credits', expect.objectContaining({ p_amount: 367 }))
  })

  it('counts a reference video only the way the drain would submit it', () => {
    const video = { role: 'reference_video', type: 'video', url: 'https://example.test/ref.mp4' }
    expect(seedanceHasReferenceVideo({ references: [video] })).toBe(true)
    expect(seedanceHasReferenceVideo({ references: [{ role: 'reference_image', type: 'image', url: 'https://example.test/a.png' }] })).toBe(false)
    // Malformed entries never reach BytePlus, so they must not earn the cheaper rate.
    expect(seedanceHasReferenceVideo({ references: [{ role: 'reference_video' }] })).toBe(false)
    expect(seedanceHasReferenceVideo({ references: [{ ...video, type: 'image' }] })).toBe(false)
    expect(seedanceHasReferenceVideo(null)).toBe(false)
  })

  it('does nothing when usage is absent or would increase the charge', async () => {
    const mock = client({ data: 100, error: null })
    await reconcileSeedanceCompletion(mock as never, row, undefined)
    await reconcileSeedanceCompletion(mock as never, { ...row, credit_cost: 400 }, 454_500)
    expect(mock.rpc).not.toHaveBeenCalled()
  })

  it('does not lower stored credit cost when the adjustment fails', async () => {
    const mock = client({ data: null, error: { message: 'rpc unavailable' } })
    await reconcileSeedanceCompletion(mock as never, row, 454_500)
    expect(mock.rpc).toHaveBeenCalledOnce()
  })
})
