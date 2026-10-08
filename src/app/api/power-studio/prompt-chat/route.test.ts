import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(),
  rpc: vi.fn(),
  callOpenRouterWithMessages: vi.fn(),
  callOpenRouterVideo: vi.fn(),
  download: vi.fn(),
  previewVendorsMustMock: vi.fn(() => false),
  reportRefundFailure: vi.fn(),
}))

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => ({
    auth: { getUser: mocks.getUser },
  })),
  createServiceClient: vi.fn(async () => ({
    rpc: mocks.rpc,
    storage: { from: () => ({ download: mocks.download }) },
  })),
}))

vi.mock('@/lib/ai/openrouter', () => ({
  callOpenRouterWithMessages: mocks.callOpenRouterWithMessages,
  callOpenRouterVideo: mocks.callOpenRouterVideo,
  OPENROUTER_PROVIDER_GOOGLE_VERTEX: 'google-vertex',
}))

vi.mock('@/lib/ops/preview-vendor-safety', () => ({
  previewVendorsMustMock: mocks.previewVendorsMustMock,
}))

vi.mock('@/lib/ops/report-refund-failure', () => ({
  reportRefundFailure: mocks.reportRefundFailure,
}))

import { buildPromptChatSystemPrompt, POST } from './route'
import { recordAiUsage } from '@/lib/ai/usage-meter'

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

  it('holds $1.02 for Opus, calls OpenRouter, returns suggested prompt', async () => {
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
      expect.objectContaining({ p_publisher_id: 'pub-1', p_amount: 102 }),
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
    // The mock reported no OpenRouter cost, so the whole hold is kept (never guess low).
    expect(body.creditsCharged).toBe(102)
    expect(mocks.rpc).not.toHaveBeenCalledWith('refund_usage_difference', expect.anything())
    expect(body.suggestedPrompt).toBe('A cinematic product still')
  })

  it('settles the message down to its exact OpenRouter cost × 2.25 (ENG-1142)', async () => {
    mocks.getUser.mockResolvedValue({ data: { user: { id: 'pub-1' } } })
    mocks.callOpenRouterWithMessages.mockImplementationOnce(async () => {
      recordAiUsage({ label: 'chat', requestedModel: 'opus', status: 'ok', durationMs: 1, costUsd: 0.03 })
      return 'Better.\n\nPROMPT:\nA cinematic product still'
    })
    const res = await POST(req({ modelId: 'anthropic/claude-opus-5.5', messages: [{ role: 'user', content: 'hi' }] }))
    const body = await res.json()
    // hold 102 − ceil(0.03 × 225 = 6.75) = 102 − 7 = 95 back; 7 charged
    const holdCall = mocks.rpc.mock.calls.find(call => call[0] === 'deduct_credits')
    expect(mocks.rpc).toHaveBeenCalledWith('refund_usage_difference', expect.objectContaining({
      p_publisher_id: 'pub-1',
      p_amount: 95,
      p_dedupe_id: (holdCall?.[1] as { p_dedupe_id: string }).p_dedupe_id,
    }))
    expect(body.creditsCharged).toBe(7)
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

  it('puts downstream cube options into the system prompt', async () => {
    mocks.getUser.mockResolvedValue({ data: { user: { id: 'pub-1' } } })
    const res = await POST(
      req({
        modelId: 'anthropic/claude-opus-5.5',
        messages: [{ role: 'user', content: 'Improve this prompt for the wired model.' }],
        currentPrompt: 'drone flying through canyon',
        targetKind: 'video',
        targetModelId: 'kling-3-0',
        options: { aspect_ratio: '16:9', duration: 8, generate_audio: true, camera: 'orbit right' },
      }),
    )
    expect(res.status).toBe(200)
    const system = mocks.callOpenRouterWithMessages.mock.calls[0]?.[0]?.[0]?.content as string
    expect(system).toContain('## Downstream generation settings (wired cube)')
    expect(system).toContain('Aspect ratio: 16:9')
    expect(system).toContain('Duration: 8s')
    expect(system).toContain('Audio: enabled')
    expect(system).toContain('Camera movement: orbit right')
    expect(system).toContain('Kling prompt guide')
    expect(system).toContain('ONE continuous single take')
  })

  it('sends an owned photo and a watched clip with the user message', async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://proj.supabase.co'
    mocks.getUser.mockResolvedValue({ data: { user: { id: 'pub-1' } } })
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    mocks.download.mockImplementation(async (path: string) => {
      const bytes = String(path).endsWith('.png') ? png : new Uint8Array([0, 1, 2, 3])
      return { data: new Blob([bytes]), error: null }
    })
    mocks.callOpenRouterVideo.mockResolvedValue('A hand holds the bottle.')

    const res = await POST(req({
      modelId: 'anthropic/claude-opus-5.5',
      messages: [{ role: 'user', content: 'match the sheet' }],
      targetKind: 'video',
      targetModelId: 'seedance-2-5',
      references: [
        {
          token: '@Image 1',
          kind: 'image',
          label: 'sheet',
          previewUrl: 'https://proj.supabase.co/storage/v1/object/sign/ai-generated-images/pub-1/sheet.png?token=abc',
        },
        {
          token: '@Video 1',
          kind: 'video',
          label: 'clip',
          previewUrl: 'https://proj.supabase.co/storage/v1/object/sign/ai_videos/pub-1/uploads/clip.mp4?token=abc',
        },
      ],
    }))

    expect(res.status).toBe(200)
    const messages = mocks.callOpenRouterWithMessages.mock.calls[0]?.[0] as Array<{ content: unknown }>
    const last = messages[messages.length - 1]?.content as Array<{ type: string; text?: string; image_url?: { url: string } }>
    expect(last[0]).toEqual({ type: 'text', text: '@Image 1 (sheet):' })
    expect(last[1]?.image_url?.url).toMatch(/^data:image\/png;base64,/)
    expect(last.some(part => part.text?.includes('A hand holds the bottle.'))).toBe(true)
    expect(mocks.callOpenRouterVideo).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ mimeType: 'video/mp4' }),
      '@Video 1 (clip)',
      expect.objectContaining({ provider: { only: ['google-vertex'], allow_fallbacks: false } }),
    )
  })

  it('does not download a photo stored somewhere else', async () => {
    mocks.getUser.mockResolvedValue({ data: { user: { id: 'pub-1' } } })
    const res = await POST(req({
      modelId: 'anthropic/claude-opus-5.5',
      messages: [{ role: 'user', content: 'look' }],
      references: [
        { token: '@Image 1', kind: 'image', label: 'remote', previewUrl: 'https://cdn.example/car.png' },
      ],
    }))
    expect(res.status).toBe(200)
    expect(mocks.download).not.toHaveBeenCalled()
    expect(mocks.callOpenRouterVideo).not.toHaveBeenCalled()
  })

  it('holds $1.02 for Astra (top tier)', async () => {
    mocks.getUser.mockResolvedValue({ data: { user: { id: 'pub-1' } } })
    await POST(
      req({
        modelId: 'openai/gpt-6-astra',
        messages: [{ role: 'user', content: 'hi' }],
      }),
    )
    expect(mocks.rpc).toHaveBeenCalledWith(
      'deduct_credits',
      expect.objectContaining({ p_amount: 102 }),
    )
  })

  it('returns 402 when credits are insufficient', async () => {
    mocks.getUser.mockResolvedValue({ data: { user: { id: 'pub-1' } } })
    // The access gate's is_staff answers first; a failed lookup there would be a 503 (ENG-925).
    mocks.rpc
      .mockResolvedValueOnce({ data: true, error: null })
      .mockResolvedValue({ data: null, error: { message: 'Insufficient credits' } })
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
      .mockResolvedValueOnce({ data: true, error: null })
      .mockResolvedValueOnce({ data: 10, error: null })
      .mockResolvedValueOnce({ data: 11, error: null })
    const res = await POST(
      req({
        modelId: 'anthropic/claude-opus-5.5',
        messages: [{ role: 'user', content: 'hi' }],
      }),
    )
    expect(res.status).toBe(500)
    expect(mocks.rpc).toHaveBeenNthCalledWith(1, 'is_staff', { uid: 'pub-1' })
    expect(mocks.rpc).toHaveBeenNthCalledWith(3, 'refund_credits', expect.objectContaining({ p_amount: 102 }))
  })
})

describe('buildPromptChatSystemPrompt', () => {
  it('pins Seedance 2.5 guide and wired reference tokens', () => {
    const prompt = buildPromptChatSystemPrompt({
      targetKind: 'video',
      targetModelId: 'seedance-2-5',
      currentPrompt: 'a girl in the rain',
      references: [{ token: '@Image 1', kind: 'image', label: 'portrait' }],
    })

    expect(prompt).toContain('Seedance 2.5')
    expect(prompt).toContain('SEEDANCE 2.5 OVERRIDE')
    expect(prompt).toContain('PROMPT:')
    expect(prompt).toContain('Wired references')
    expect(prompt).toContain('@Image 1 (image): portrait')
  })

  it('pins Seedream image rules for an image target', () => {
    const prompt = buildPromptChatSystemPrompt({
      targetKind: 'image',
      targetModelId: 'seedream-5-0',
      currentPrompt: 'futuristic city',
      references: [],
    })

    expect(prompt).toContain('## Seedream')
    expect(prompt).toContain('Write coherent natural language')
    expect(prompt).toContain('Keep under 800 characters')
  })
})
