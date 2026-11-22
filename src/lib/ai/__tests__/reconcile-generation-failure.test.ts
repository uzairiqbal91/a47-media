import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/credits/refund-video-credits', () => ({
  refundVideoCredits: vi.fn(async () => true),
}))

vi.mock('@/lib/automation/ad-video-failed', () => ({
  noteAdAutomationVideoFailed: vi.fn(async () => undefined),
}))

import { noteAdAutomationVideoFailed } from '@/lib/automation/ad-video-failed'
import { refundVideoCredits } from '@/lib/credits/refund-video-credits'
import { reconcileGenerationFailure } from '@/lib/ai/reconcile-generation-failure'

const COPYRIGHT = 'output audio may be related to copyright restrictions'

function processingClient() {
  let status = 'processing'
  const client = {
    from: () => ({
      update: () => ({
        eq: () => ({
          eq: (_column: string, expected: string) => ({
            select: () => ({
              maybeSingle: async () => {
                if (expected === 'processing' && status === 'processing') {
                  status = 'failed'
                  return { data: { id: 'gen-1' }, error: null }
                }
                return { data: null, error: null }
              },
            }),
          }),
        }),
      }),
    }),
  }
  return client as never
}

describe('reconcileGenerationFailure', () => {
  beforeEach(() => {
    vi.mocked(refundVideoCredits).mockClear()
    vi.mocked(noteAdAutomationVideoFailed).mockClear()
  })

  it('refunds and notes the ad only when this handler wins processing to failed', async () => {
    const client = processingClient()
    const row = { id: 'gen-1', credit_cost: 450 }
    await reconcileGenerationFailure(client, row, 'owner-1', undefined, COPYRIGHT)
    await reconcileGenerationFailure(client, row, 'owner-1', undefined, COPYRIGHT)
    expect(refundVideoCredits).toHaveBeenCalledTimes(1)
    expect(noteAdAutomationVideoFailed).toHaveBeenCalledTimes(1)
    expect(noteAdAutomationVideoFailed).toHaveBeenCalledWith(client, {
      generationId: 'gen-1',
      errorMessage: COPYRIGHT,
    })
  })
})
