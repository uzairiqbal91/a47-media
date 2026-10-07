/**
 * ENG-1142 (a): an agent-video / Story Studio keyframe holds the AI Images price for one medium
 * Flare image (usage cents), settles to the exact OpenRouter cost × 2.25 once saved, and gives the
 * whole hold back when generation fails.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  generateGptImage: vi.fn(),
  uploadImageToStorage: vi.fn(),
}))

vi.mock('sharp', () => ({ default: vi.fn() }))
vi.mock('@/lib/ai/gpt-image', () => ({ generateGptImage: mocks.generateGptImage }))
vi.mock('@/lib/ai/image-storage', () => ({ uploadImageToStorage: mocks.uploadImageToStorage }))
vi.mock('@/lib/ops/report-refund-failure', () => ({ reportRefundFailure: vi.fn() }))

import { generateStoryImage } from '../generate-image'
import { recordAiUsage } from '@/lib/ai/usage-meter'
import { imageCreditsPerImage } from '@/lib/ai/ai-image-models'
import { DEFAULT_GPT_IMAGE_MODEL } from '@/lib/ai/graphic-ladder-limits'

function clients() {
  const rpc = vi.fn(async () => ({ data: 100, error: null }))
  const update = vi.fn(() => ({ eq: vi.fn(async () => ({ error: null })) }))
  const supabase = {
    from: vi.fn(() => ({
      select: vi.fn(() => ({ eq: vi.fn(() => ({ in: vi.fn(async () => ({ count: 0 })) })) })),
      insert: vi.fn(() => ({ select: vi.fn(() => ({ single: vi.fn(async () => ({ data: { id: 'row-1' }, error: null })) })) })),
    })),
  }
  const serviceClient = { rpc, from: vi.fn(() => ({ update })) }
  return { rpc, supabase, serviceClient }
}

const HOLD = imageCreditsPerImage(DEFAULT_GPT_IMAGE_MODEL, 'medium')

beforeEach(() => {
  vi.clearAllMocks()
  mocks.uploadImageToStorage.mockResolvedValue('https://storage.test/row-1.png')
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
})

describe('generateStoryImage usage', () => {
  it('holds one medium Flare image and settles it to the exact cost', async () => {
    expect(HOLD).toBe(27)
    mocks.generateGptImage.mockImplementationOnce(async () => {
      recordAiUsage({ label: 'image', requestedModel: 'flare', status: 'ok', durationMs: 1, costUsd: 0.058 })
      return { buffer: Buffer.from('png'), contentType: 'image/png' }
    })
    const { rpc, supabase, serviceClient } = clients()

    await generateStoryImage({
      userId: 'user-1', prompt: 'a keyframe', description: 'Agent video keyframe',
      supabase: supabase as never, serviceClient: serviceClient as never,
    })

    expect(rpc).toHaveBeenCalledWith('deduct_credits', expect.objectContaining({ p_amount: HOLD }))
    // 27 − ceil(0.058 × 225 = 13.05) = 13 back, once, keyed on the row.
    expect(rpc).toHaveBeenCalledWith('refund_usage_difference', expect.objectContaining({
      p_publisher_id: 'user-1', p_dedupe_id: 'row-1', p_amount: 13,
    }))
  })

  it('gives the whole hold back when generation fails', async () => {
    mocks.generateGptImage.mockRejectedValueOnce(new Error('provider down'))
    const { rpc, supabase, serviceClient } = clients()

    await expect(generateStoryImage({
      userId: 'user-1', prompt: 'a keyframe', description: 'Agent video keyframe',
      supabase: supabase as never, serviceClient: serviceClient as never,
    })).rejects.toThrow(/usage refunded/)

    expect(rpc).toHaveBeenCalledWith('refund_credits', expect.objectContaining({ p_amount: HOLD }))
    expect(rpc.mock.calls.map(call => (call as unknown[])[0])).not.toContain('refund_usage_difference')
  })
})
