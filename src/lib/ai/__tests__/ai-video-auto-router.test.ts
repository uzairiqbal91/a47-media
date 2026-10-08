import { describe, expect, it, vi } from 'vitest'

const visionDetailedMock = vi.fn()

vi.mock('@/lib/ai/openrouter', () => ({
  IMAGE_AUTO_ROUTER_MODEL: 'google/gemini-3.1-flash-lite',
  callOpenRouterVisionDetailed: (...args: unknown[]) => visionDetailedMock(...args),
}))

import { routeAutoVideoPlan } from '@/lib/ai/ai-video-auto-router'

const availability = { byteplus: true, google: true, dashscope: true, kling: true, minimax: false, higgsfield: false }
const inputs = {
  prompt: 'A quiet tracking shot through a rainy city',
  references: [] as Array<{ id: string; type: 'image' | 'video' | 'audio'; url: string }>,
}

describe('routeAutoVideoPlan', () => {
  it('picks the locked model from the files and does not call OpenRouter', async () => {
    const plan = await routeAutoVideoPlan(inputs, availability)

    expect(visionDetailedMock).not.toHaveBeenCalled()
    expect(plan).toMatchObject({
      model: 'seedance-2-5',
      operation: 'create',
      source: 'deterministic',
      settings: { resolution: '480p', duration: 5, audio: 'generated' },
      estimatedCredits: 182,
    })
  })
})
