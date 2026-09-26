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

  it('writes a Seedance motion starter when a first frame is attached and the prompt is empty', async () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://project.supabase.co')
    const firstFrameUrl = 'https://project.supabase.co/storage/v1/object/public/ai_videos/user-1/uploads/source.webp'
    mocks.callOpenRouterVision.mockResolvedValue('A stone arch at dusk')
    mocks.callOpenRouter.mockResolvedValue('Slow push in. Dust drifts across the arch.')

    const response = await enhanceVideoPrompt(new NextRequest('http://localhost/api/ai-videos/enhance-prompt', {
      method: 'POST',
      body: JSON.stringify({
        prompt: '',
        model: 'seedance-2-0',
        animateFromImage: true,
        firstFrameUrl,
      }),
    }))

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ enhancedPrompt: 'Slow push in. Dust drifts across the arch.' })
    expect(mocks.callOpenRouter).toHaveBeenCalledWith(
      expect.stringContaining('IMAGE-TO-VIDEO'),
      expect.stringContaining('motion-only starter'),
      expect.objectContaining({ model: SMALL_JOB_MODEL }),
    )
  })

  it('still requires a prompt when no first frame is attached', async () => {
    const response = await enhanceVideoPrompt(new NextRequest('http://localhost/api/ai-videos/enhance-prompt', {
      method: 'POST',
      body: JSON.stringify({ prompt: '', model: 'seedance-2-0' }),
    }))

    expect(response.status).toBe(400)
    expect(mocks.callOpenRouter).not.toHaveBeenCalled()
  })

  it('keeps long-prompt condensation on the cheap model too', async () => {
    const response = await enhanceVideoPrompt(new NextRequest('http://localhost/api/ai-videos/enhance-prompt', {
      method: 'POST',
      body: JSON.stringify({ prompt: 'A'.repeat(2_600), model: 'kling-3-0' }),
    }))

    expect(response.status).toBe(200)
    expect(mocks.callOpenRouter).toHaveBeenCalledTimes(2)
    for (const call of mocks.callOpenRouter.mock.calls) {
      expect(call[2]).toEqual(expect.objectContaining({ model: SMALL_JOB_MODEL }))
    }
  })
})
