import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { SMALL_JOB_MODEL } from '@/lib/ai/text-models'

const mocks = vi.hoisted(() => ({
  callOpenRouter: vi.fn(),
  callOpenRouterVision: vi.fn(),
  needsWebSearch: vi.fn(),
}))

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => ({
    auth: { getUser: vi.fn(async () => ({ data: { user: { id: 'user-1' } } })) },
  })),
}))

vi.mock('@/lib/ai/openrouter', () => ({
  callOpenRouter: mocks.callOpenRouter,
  callOpenRouterVision: mocks.callOpenRouterVision,
  GEMINI_FLASH_MODEL: 'google/gemini-flash-test',
}))

vi.mock('@/lib/ai/topic-classifier', () => ({ needsWebSearch: mocks.needsWebSearch }))
vi.mock('@/lib/ai/search-topic-context', () => ({ searchTopicContext: vi.fn() }))

import { POST as enhanceImagePrompt } from '@/app/api/ai-images/enhance-prompt/route'
import { POST as enhanceVideoPrompt } from '@/app/api/ai-videos/enhance-prompt/route'

beforeEach(() => {
  vi.clearAllMocks()
  mocks.callOpenRouter.mockResolvedValue('Enhanced prompt')
  mocks.needsWebSearch.mockResolvedValue(false)
})

describe('prompt enhancer model wiring', () => {
  it('uses the cheap small-job model and selected image model guidance', async () => {
    const response = await enhanceImagePrompt(new NextRequest('http://localhost/api/ai-images/enhance-prompt', {
      method: 'POST',
      body: JSON.stringify({ prompt: 'A newsroom', model: 'nano-banana-pro' }),
    }))

    expect(response.status).toBe(200)
    expect(mocks.callOpenRouter).toHaveBeenCalledWith(
      expect.stringContaining('Nano Banana Pro'),
      expect.any(String),
      expect.objectContaining({ model: SMALL_JOB_MODEL }),
    )
  })

  it('uses the cheap small-job model and selected video model guidance', async () => {
    const response = await enhanceVideoPrompt(new NextRequest('http://localhost/api/ai-videos/enhance-prompt', {
      method: 'POST',
      body: JSON.stringify({ prompt: 'A newsroom', model: 'gemini-omni-flash' }),
    }))

    expect(response.status).toBe(200)
    expect(mocks.callOpenRouter).toHaveBeenCalledWith(
      expect.stringContaining('Gemini Omni Flash'),
      expect.any(String),
      expect.objectContaining({ model: SMALL_JOB_MODEL }),
    )
  })

  it('keeps long-prompt condensation on the cheap model too', async () => {
    const response = await enhanceVideoPrompt(new NextRequest('http://localhost/api/ai-videos/enhance-prompt', {
      method: 'POST',
      body: JSON.stringify({ prompt: 'A'.repeat(1_550), model: 'seedance-1-5' }),
    }))

    expect(response.status).toBe(200)
    expect(mocks.callOpenRouter).toHaveBeenCalledTimes(2)
    for (const call of mocks.callOpenRouter.mock.calls) {
      expect(call[2]).toEqual(expect.objectContaining({ model: SMALL_JOB_MODEL }))
    }
  })
})
