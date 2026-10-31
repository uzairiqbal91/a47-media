import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// ENG-1781: a limited Enhance answers 429 before any model call (and, for video, before the hold).
vi.mock('@/lib/workspace/mc-capability-gates', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/workspace/mc-capability-gates')>()),
  forbidIfExternal: vi.fn(async () => null),
  forbidExternalUser: vi.fn(async () => null),
}))

const mocks = vi.hoisted(() => ({
  callOpenRouter: vi.fn(),
  callOpenRouterVision: vi.fn(),
  needsWebSearch: vi.fn(),
  rpc: vi.fn(),
  limit: { allowed: true, retry_after_seconds: 0 } as { allowed: boolean; retry_after_seconds: number },
  limitedWindow: 60,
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

import { POST as enhanceImagePrompt } from '@/app/api/v1/ai-images/enhance-prompt/route'
import { POST as enhanceVideoPrompt } from '@/app/api/v1/ai-videos/enhance-prompt/route'

function post(path: string, body: object) {
  return new NextRequest(`http://localhost${path}`, { method: 'POST', body: JSON.stringify(body) })
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.callOpenRouter.mockResolvedValue('Enhanced prompt')
  mocks.needsWebSearch.mockResolvedValue(false)
  mocks.limit = { allowed: true, retry_after_seconds: 0 }
  mocks.limitedWindow = 60
  mocks.rpc.mockImplementation(async (name: string, args: { p_window_seconds?: number }) => {
    if (name !== 'rate_limit_hit') return { error: null }
    const blocked = !mocks.limit.allowed && args.p_window_seconds === mocks.limitedWindow
    return { data: { allowed: !blocked, count: 1, retry_after_seconds: mocks.limit.retry_after_seconds }, error: null }
  })
})

describe('enhance prompt rate limit', () => {
  it('image: a limited user gets 429 with Retry-After and no model call', async () => {
    mocks.limit = { allowed: false, retry_after_seconds: 23 }
    const response = await enhanceImagePrompt(post('/api/v1/ai-images/enhance-prompt', { prompt: 'A newsroom', model: 'seedream' }))

    expect(response.status).toBe(429)
    expect(response.headers.get('Retry-After')).toBe('23')
    expect((await response.json()).error).toMatch(/wait 23 seconds/)
    expect(mocks.callOpenRouter).not.toHaveBeenCalled()
    expect(mocks.callOpenRouterVision).not.toHaveBeenCalled()
    expect(mocks.needsWebSearch).not.toHaveBeenCalled()
    expect(mocks.rpc).toHaveBeenCalledWith('rate_limit_hit', expect.objectContaining({ p_key: 'enhance-image:user-1' }))
  })

  it('video: a user over the daily cap gets 429, no hold and no model call', async () => {
    mocks.limit = { allowed: false, retry_after_seconds: 7200 }
    mocks.limitedWindow = 86_400
    const response = await enhanceVideoPrompt(post('/api/v1/ai-videos/enhance-prompt', { prompt: 'A newsroom', model: 'seedance-2-0' }))

    expect(response.status).toBe(429)
    expect(response.headers.get('Retry-After')).toBe('7200')
    expect((await response.json()).error).toMatch(/today's limit of 200/)
    expect(mocks.callOpenRouter).not.toHaveBeenCalled()
    expect(mocks.rpc).not.toHaveBeenCalledWith('deduct_credits', expect.anything())
    expect(mocks.rpc).toHaveBeenCalledWith('rate_limit_hit', expect.objectContaining({ p_key: 'enhance-video:user-1' }))
  })

  it('image: within the limit, enhance runs as before', async () => {
    const response = await enhanceImagePrompt(post('/api/v1/ai-images/enhance-prompt', { prompt: 'A newsroom', model: 'seedream' }))
    expect(response.status).toBe(200)
    expect(mocks.callOpenRouter).toHaveBeenCalledTimes(1)
  })

  it('image: a limiter outage does not block enhance (fails open)', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    mocks.rpc.mockResolvedValue({ data: null, error: { message: 'relation does not exist' } })
    const response = await enhanceImagePrompt(post('/api/v1/ai-images/enhance-prompt', { prompt: 'A newsroom', model: 'seedream' }))
    expect(response.status).toBe(200)
    expect(mocks.callOpenRouter).toHaveBeenCalledTimes(1)
  })
})
