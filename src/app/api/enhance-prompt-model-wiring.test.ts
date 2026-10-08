import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// ENG-925: the external (review-only) gate is tested in __tests__/security/external-review-only.test.ts.
// Here the caller is a regular creator, so the gate lets them through without touching the stubs.
vi.mock('@/lib/workspace/mc-capability-gates', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/workspace/mc-capability-gates')>()),
  forbidIfExternal: vi.fn(async () => null),
  forbidExternalUser: vi.fn(async () => null),
}))
import { SMALL_JOB_MODEL, VIDEO_ENHANCE_CREDIT_COST, VIDEO_PROMPT_ENHANCER_MODEL } from '@/lib/ai/text-models'

const mocks = vi.hoisted(() => ({
  callOpenRouter: vi.fn(),
  callOpenRouterVision: vi.fn(),
  needsWebSearch: vi.fn(),
  rpc: vi.fn(),
}))

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => ({
    auth: { getUser: vi.fn(async () => ({ data: { user: { id: 'user-1' } } })) },
  })),
  createServiceClient: vi.fn(async () => ({ rpc: mocks.rpc })),
}))

vi.mock('@/lib/ops/report-refund-failure', () => ({ reportRefundFailure: vi.fn() }))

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
  mocks.rpc.mockResolvedValue({ error: null })
})

describe('prompt enhancer model wiring', () => {
  it('names the image family so Seedream is not given a video-token guide', async () => {
    const response = await enhanceImagePrompt(new NextRequest('http://localhost/api/ai-images/enhance-prompt', {
      method: 'POST',
      body: JSON.stringify({ prompt: 'A newsroom', model: 'seedream' }),
    }))

    expect(response.status).toBe(200)
    expect(mocks.callOpenRouter.mock.calls[0][0]).toContain('## Seedream')
    expect(mocks.callOpenRouter.mock.calls[0][0]).toContain('natural language')
    expect(mocks.callOpenRouter.mock.calls[0][0]).not.toContain('@Video')
  })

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

  it('uses Opus 5.5 and the selected video model guidance', async () => {
    const response = await enhanceVideoPrompt(new NextRequest('http://localhost/api/ai-videos/enhance-prompt', {
      method: 'POST',
      body: JSON.stringify({ prompt: 'A newsroom', model: 'gemini-omni-flash' }),
    }))

    expect(response.status).toBe(200)
    expect(mocks.rpc).toHaveBeenCalledWith('deduct_credits', expect.objectContaining({
      p_publisher_id: 'user-1',
      p_amount: VIDEO_ENHANCE_CREDIT_COST,
      p_description: expect.stringContaining('Video Enhance'),
    }))
    expect(mocks.callOpenRouter).toHaveBeenCalledWith(
      expect.stringContaining('Gemini Omni Flash'),
      expect.any(String),
      expect.objectContaining({ model: VIDEO_PROMPT_ENHANCER_MODEL, maxTokens: 2_000 }),
    )
    // The mocked model reports no cost, so the cost is unknown and the whole hold is kept.
    expect(await response.json()).toMatchObject({ enhancedPrompt: 'Enhanced prompt', creditsCharged: VIDEO_ENHANCE_CREDIT_COST })
    expect(mocks.rpc).not.toHaveBeenCalledWith('refund_usage_difference', expect.anything())
  })

  it('settles a video Enhance down to its exact OpenRouter cost × 2.25, once (ENG-1142)', async () => {
    const { recordAiUsage } = await import('@/lib/ai/usage-meter')
    mocks.callOpenRouter.mockImplementation(async () => {
      recordAiUsage({ label: 'chat', requestedModel: VIDEO_PROMPT_ENHANCER_MODEL, status: 'ok', durationMs: 1, costUsd: 0.04 })
      return 'Enhanced prompt'
    })
    const response = await enhanceVideoPrompt(new NextRequest('http://localhost/api/ai-videos/enhance-prompt', {
      method: 'POST',
      body: JSON.stringify({ prompt: 'A newsroom', model: 'seedance-2-5' }),
    }))

    expect(response.status).toBe(200)
    // $0.04 × 225 = 9 cents kept; the rest of the hold comes back under the hold's dedupe id.
    const deduct = mocks.rpc.mock.calls.find(call => call[0] === 'deduct_credits')!
    expect(mocks.rpc).toHaveBeenCalledWith('refund_usage_difference', expect.objectContaining({
      p_publisher_id: 'user-1',
      p_amount: VIDEO_ENHANCE_CREDIT_COST - 9,
      p_dedupe_id: deduct[1].p_dedupe_id,
    }))
    expect(await response.json()).toMatchObject({ creditsCharged: 9 })
  })

  it('keeps the whole hold when one call reported no cost', async () => {
    const { recordAiUsage } = await import('@/lib/ai/usage-meter')
    mocks.callOpenRouter.mockImplementation(async () => {
      recordAiUsage({ label: 'chat', requestedModel: VIDEO_PROMPT_ENHANCER_MODEL, status: 'ok', durationMs: 1, costUsd: null })
      return 'Enhanced prompt'
    })
    const response = await enhanceVideoPrompt(new NextRequest('http://localhost/api/ai-videos/enhance-prompt', {
      method: 'POST',
      body: JSON.stringify({ prompt: 'A newsroom', model: 'seedance-2-5' }),
    }))
    expect(await response.json()).toMatchObject({ creditsCharged: VIDEO_ENHANCE_CREDIT_COST })
    expect(mocks.rpc).not.toHaveBeenCalledWith('refund_usage_difference', expect.anything())
  })

  it('refuses a video Enhance when the account has no credits', async () => {
    mocks.rpc.mockResolvedValue({ error: { message: 'Insufficient credits' } })
    const response = await enhanceVideoPrompt(new NextRequest('http://localhost/api/ai-videos/enhance-prompt', {
      method: 'POST',
      body: JSON.stringify({ prompt: 'A newsroom', model: 'seedance-2-5' }),
    }))

    expect(response.status).toBe(402)
    expect(mocks.callOpenRouter).not.toHaveBeenCalled()
  })

  it('refunds the credit when the video rewrite fails', async () => {
    mocks.callOpenRouter.mockRejectedValue(new Error('model down'))
    const response = await enhanceVideoPrompt(new NextRequest('http://localhost/api/ai-videos/enhance-prompt', {
      method: 'POST',
      body: JSON.stringify({ prompt: 'A newsroom', model: 'seedance-2-5' }),
    }))

    expect(response.status).toBe(500)
    expect(mocks.rpc).toHaveBeenCalledWith('refund_credits', expect.objectContaining({
      p_publisher_id: 'user-1',
      p_amount: VIDEO_ENHANCE_CREDIT_COST,
    }))
  })

  it('enhances Seedance 2.5 from the 2.5 guide, not the 2.0 optimizer', async () => {
    const response = await enhanceVideoPrompt(new NextRequest('http://localhost/api/ai-videos/enhance-prompt', {
      method: 'POST',
      body: JSON.stringify({ prompt: 'A newsroom', model: 'seedance-2-5' }),
    }))

    expect(response.status).toBe(200)
    const system = mocks.callOpenRouter.mock.calls[0][0] as string
    expect(system).toContain('SEEDANCE 2.5 OVERRIDE')
    expect(system).toContain('multi-view')
    expect(system).not.toContain('Seedance 2.0 Prompt Optimizer')
  })

  it('names Wan 3.0 and loads the shared Wan formulas', async () => {
    const response = await enhanceVideoPrompt(new NextRequest('http://localhost/api/ai-videos/enhance-prompt', {
      method: 'POST',
      body: JSON.stringify({ prompt: 'A newsroom', model: 'wan3.0-r2v' }),
    }))

    expect(response.status).toBe(200)
    const system = mocks.callOpenRouter.mock.calls[0][0] as string
    expect(system).toContain('Wan 3.0 R2V')
    expect(system).toContain('Image n or Video n')
    expect(system).not.toContain('Wan 2.7 Text-to-Video')
  })

  it('does not hand HappyHorse 1.1 the Seedance or Wan token syntax', async () => {
    const response = await enhanceVideoPrompt(new NextRequest('http://localhost/api/ai-videos/enhance-prompt', {
      method: 'POST',
      body: JSON.stringify({ prompt: 'A newsroom', model: 'happyhorse-1.1-t2v' }),
    }))

    expect(response.status).toBe(200)
    const system = mocks.callOpenRouter.mock.calls[0][0] as string
    expect(system).toContain('HappyHorse 1.1 T2V')
    expect(system).toContain('Do not use Seedance')
    expect(system).not.toContain('happyhorse-1.0-prompt-guide')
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
    expect(await response.json()).toEqual({ enhancedPrompt: 'Slow push in. Dust drifts across the arch.', creditsCharged: VIDEO_ENHANCE_CREDIT_COST })
    expect(mocks.callOpenRouter).toHaveBeenCalledWith(
      expect.stringContaining('IMAGE-TO-VIDEO'),
      expect.stringContaining('motion-only starter'),
      expect.objectContaining({ model: VIDEO_PROMPT_ENHANCER_MODEL }),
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

  it('uses the H3 guide for the current block and does not ask fal to rewrite again', async () => {
    const response = await enhanceVideoPrompt(new NextRequest('http://localhost/api/ai-videos/enhance-prompt', {
      method: 'POST',
      body: JSON.stringify({
        prompt: 'A baker opens the shop',
        model: 'minimax-h3-max',
        duration: 5,
        references: [{ type: 'image', role: 'first_frame', url: 'https://example.test/frame.png' }],
      }),
    }))

    expect(response.status).toBe(200)
    const system = mocks.callOpenRouter.mock.calls.at(-1)?.[0] as string
    expect(system).toContain('integrated_multimodal_description')
    expect(system).toContain('first frame')
    expect(system).toContain('prompt_expansion_mode')
    const user = mocks.callOpenRouter.mock.calls.at(-1)?.[1] as string
    expect(user).toContain('Native audio is always on')
    expect(user).toContain('fal will not rewrite')
  })

  it('condenses an over-long prompt on the cheap model, then rewrites with Opus', async () => {
    const response = await enhanceVideoPrompt(new NextRequest('http://localhost/api/ai-videos/enhance-prompt', {
      method: 'POST',
      body: JSON.stringify({ prompt: 'A'.repeat(2_600), model: 'kling-3-0' }),
    }))

    expect(response.status).toBe(200)
    expect(mocks.callOpenRouter).toHaveBeenCalledTimes(2)
    expect(mocks.callOpenRouter.mock.calls[0][2]).toEqual(expect.objectContaining({ model: SMALL_JOB_MODEL, tag: 'utility.condense-prompt' }))
    expect(mocks.callOpenRouter.mock.calls[1][2]).toEqual(expect.objectContaining({ model: VIDEO_PROMPT_ENHANCER_MODEL, tag: 'utility.enhance-video-prompt' }))
  })
})
