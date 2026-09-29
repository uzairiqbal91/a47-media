import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(),
  rpc: vi.fn(),
  callOpenRouterWithMessages: vi.fn(),
  previewVendorsMustMock: vi.fn(() => false),
  reportRefundFailure: vi.fn(),
}))

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => ({
    auth: { getUser: mocks.getUser },
  })),
  createServiceClient: vi.fn(async () => ({
    rpc: mocks.rpc,
  })),
}))

vi.mock('@/lib/ai/openrouter', () => ({
  callOpenRouterWithMessages: mocks.callOpenRouterWithMessages,
}))

vi.mock('@/lib/ops/preview-vendor-safety', () => ({
  previewVendorsMustMock: mocks.previewVendorsMustMock,
}))

vi.mock('@/lib/ops/report-refund-failure', () => ({
  reportRefundFailure: mocks.reportRefundFailure,
}))

import { POST } from './route'

function req(body: unknown) {
  return new NextRequest('http://localhost/api/power-studio/prompt-chat', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

describe('/api/power-studio/prompt-chat', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.previewVendorsMustMock.mockReturnValue(false)
    mocks.rpc.mockResolvedValue({ data: 10, error: null })
    mocks.callOpenRouterWithMessages.mockResolvedValue(
      'Try this.\n\nPROMPT:\nA cinematic product still',
    )
  })

  it('returns 401 when unauthenticated', async () => {
    mocks.getUser.mockResolvedValue({ data: { user: null } })
    const res = await POST(req({ modelId: 'anthropic/claude-opus-5.5', messages: [{ role: 'user', content: 'hi' }] }))
    expect(res.status).toBe(401)
  })

  it('rejects unknown models', async () => {
    mocks.getUser.mockResolvedValue({ data: { user: { id: 'pub-1' } } })
    const res = await POST(
      req({ modelId: 'openai/not-allowed', messages: [{ role: 'user', content: 'hi' }] }),
    )
    expect(res.status).toBe(400)
    expect(mocks.rpc).not.toHaveBeenCalled()
  })

  it('deducts 1 credit for Opus, calls OpenRouter, returns suggested prompt', async () => {
    mocks.getUser.mockResolvedValue({ data: { user: { id: 'pub-1' } } })
    const res = await POST(
      req({
        modelId: 'anthropic/claude-opus-5.5',
        messages: [{ role: 'user', content: 'make it cinematic' }],
        currentPrompt: 'a bottle',
        targetKind: 'image',
        targetModelId: 'gpt-image-2',
      }),
    )
    const body = await res.json()
    expect(res.status).toBe(200)
    expect(mocks.rpc).toHaveBeenCalledWith(
      'deduct_credits',
      expect.objectContaining({ p_publisher_id: 'pub-1', p_amount: 1 }),
    )
    expect(mocks.callOpenRouterWithMessages).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({ role: 'system' }),
        expect.objectContaining({ role: 'user', content: 'make it cinematic' }),
      ]),
      expect.objectContaining({
        model: 'anthropic/claude-opus-5.5',
        maxTokens: 4096,
        reasoning: { effort: 'low' },
      }),
    )
    expect(body.creditsCharged).toBe(1)
    expect(body.suggestedPrompt).toBe('A cinematic product still')
  })

  it('includes Seedance 2.5 guide and wired @Image/@Video refs in the system prompt', async () => {
    mocks.getUser.mockResolvedValue({ data: { user: { id: 'pub-1' } } })
    const res = await POST(
      req({
        modelId: 'anthropic/claude-opus-5.5',
        messages: [{ role: 'user', content: 'follow the motion clip' }],
        currentPrompt: 'race car',
        targetKind: 'video',
        targetModelId: 'seedance-2-5',
        references: [
          { token: '@Image 1', kind: 'image', label: 'car sheet', previewUrl: 'https://cdn/car.png' },
          { token: '@Video 1', kind: 'video', label: 'blender motion', previewUrl: 'https://cdn/clip.mp4' },
        ],
      }),
    )
    expect(res.status).toBe(200)
    const system = mocks.callOpenRouterWithMessages.mock.calls[0]?.[0]?.[0]?.content as string
    expect(system).toContain('seedance-2-5')
    expect(system).toContain('@Image 1')
    expect(system).toContain('car sheet')
    expect(system).toContain('@Video 1')
    expect(system).toContain('blender motion')
    expect(system).toContain('SEEDANCE 2.5 OVERRIDE')
    expect(system).toContain('seedance_guide')
    expect(system).toContain('Skip Step 0')
    expect(system).toContain('improve pass')
    expect(system).toContain('nothing after it')
    expect(system).toContain('5000 characters')
    expect(system).not.toContain('under 1500')
    expect(mocks.callOpenRouterWithMessages).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ maxTokens: 4096, reasoning: { effort: 'low' } }),
    )
  })

  it('charges 2 credits for Astra', async () => {
    mocks.getUser.mockResolvedValue({ data: { user: { id: 'pub-1' } } })
    await POST(
      req({
        modelId: 'openai/gpt-6-astra',
        messages: [{ role: 'user', content: 'hi' }],
      }),
    )
    expect(mocks.rpc).toHaveBeenCalledWith(
      'deduct_credits',
      expect.objectContaining({ p_amount: 2 }),
    )
  })

  it('returns 402 when credits are insufficient', async () => {
    mocks.getUser.mockResolvedValue({ data: { user: { id: 'pub-1' } } })
    mocks.rpc.mockResolvedValue({ data: null, error: { message: 'Insufficient credits' } })
    const res = await POST(
      req({
        modelId: 'anthropic/claude-opus-5.5',
        messages: [{ role: 'user', content: 'hi' }],
      }),
    )
    expect(res.status).toBe(402)
    expect(mocks.callOpenRouterWithMessages).not.toHaveBeenCalled()
  })

  it('refunds when the model call fails', async () => {
    mocks.getUser.mockResolvedValue({ data: { user: { id: 'pub-1' } } })
    mocks.callOpenRouterWithMessages.mockRejectedValue(new Error('timeout'))
    mocks.rpc
      .mockResolvedValueOnce({ data: 10, error: null })
      .mockResolvedValueOnce({ data: 11, error: null })
    const res = await POST(
      req({
        modelId: 'anthropic/claude-opus-5.5',
        messages: [{ role: 'user', content: 'hi' }],
      }),
    )
    expect(res.status).toBe(500)
    expect(mocks.rpc).toHaveBeenNthCalledWith(2, 'refund_credits', expect.objectContaining({ p_amount: 1 }))
  })
})
