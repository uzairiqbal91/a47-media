import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const { mockCreateServiceClient, mockGetUser } = vi.hoisted(() => ({
  mockCreateServiceClient: vi.fn(),
  mockGetUser: vi.fn(async () => ({ data: { user: { id: 'user-1' } as { id: string } | null } })),
}))

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getUser: mockGetUser },
  }),
  createServiceClient: mockCreateServiceClient,
}))

vi.mock('@/lib/storage/upload-video', () => ({
  deleteVideoFromStorage: vi.fn(),
  uploadVideoToStorage: vi.fn(),
}))

import { POST } from './route'
import { normalizeAutoVideoCandidate } from '@/lib/ai/ai-video-auto-plan'
import type { AutoVideoInputs } from '@/lib/ai/ai-video-auto-contracts'
import * as videoModels from '@/lib/ai/ai-video-models'
import { HIDDEN_VIDEO_MODEL_UNAVAILABLE } from '@/lib/ai/ai-video-models'
import { __resetRateLimitForTests } from '@/lib/api/rate-limit'

vi.mock('server-only', () => ({}))

const OWN_UPLOAD = 'https://projectref.supabase.co/storage/v1/object/public/ai_videos/user-1/uploads/frame.png'

function request(body: Record<string, unknown>) {
  return new NextRequest('http://localhost/api/ai-videos', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt: 'A newsroom establishing shot', ...body }),
  })
}

describe('POST /api/ai-videos model media validation', () => {
  beforeEach(() => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://projectref.supabase.co'
    mockCreateServiceClient.mockReset()
  })

  afterEach(() => __resetRateLimitForTests())

  it.each([
    'seedance-1-5',
    'seedance-2-0-fast',
    'seedance-2-0-mini',
    'happyhorse-1.0-t2v',
    'happyhorse-1.0-i2v',
    'happyhorse-1.0-r2v',
    'wan2.7-t2v',
    'wan2.7-i2v',
    'wan2.7-r2v',
  ] as const)('rejects hidden %s before creating the credit-capable service client', async (model) => {
    const response = await POST(request({
      model,
      options: model === 'wan2.7-i2v' || model === 'happyhorse-1.0-i2v'
        ? { imgUrl: OWN_UPLOAD }
        : model === 'wan2.7-r2v' || model === 'happyhorse-1.0-r2v'
          ? { media: [{ type: 'reference_image', url: OWN_UPLOAD, name: 'reference.png' }] }
          : {},
    }))

    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({ error: HIDDEN_VIDEO_MODEL_UNAVAILABLE })
    expect(mockCreateServiceClient).not.toHaveBeenCalled()
  })

  it.each([
    {
      name: 'I2V without a source image',
      body: { model: 'wan3.0-i2v', options: {} },
      error: 'An image is required for Image-to-Video',
    },
    {
      name: 'R2V without references',
      body: { model: 'wan3.0-r2v', options: {} },
      error: 'At least one reference is required for Reference-to-Video',
    },
    {
      name: 'T2V with stale I2V media',
      body: { model: 'wan3.0-t2v', options: { imgUrl: 'https://example.test/stale.png' } },
      error: 'A source image is not supported for this model mode',
    },
    {
      name: 'HappyHorse R2V with a video reference',
      body: { model: 'happyhorse-1.1-r2v', options: { media: [{ type: 'video', url: OWN_UPLOAD }] } },
      error: 'HappyHorse R2V supports reference images only',
    },
  ])('rejects $name before creating the credit-capable service client', async ({ body, error }) => {
    const response = await POST(request(body))

    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({ error })
    expect(mockCreateServiceClient).not.toHaveBeenCalled()
  })

  it('rate-limits repeated HappyHorse storage verification attempts', async () => {
    mockCreateServiceClient.mockRejectedValue(new Error('storage unavailable'))
    const body = { model: 'happyhorse-1.1-r2v', options: { media: [{ type: 'image', url: OWN_UPLOAD }] } }

    let response: Response | undefined
    for (let attempt = 0; attempt < 6; attempt++) response = await POST(request(body))

    expect(response?.status).toBe(429)
    expect(mockCreateServiceClient).toHaveBeenCalledTimes(5)
  })

  it.each([
    { name: 'Seedance frame', body: { model: 'seedance-2-0', options: { firstFrameUrl: 'https://projectref.supabase.co/storage/v1/object/public/ai_videos/user-1/uploads/%2e%2e/%2e%2e/victim/x.png' } } },
    { name: 'Seedance reference', body: { model: 'seedance-2-0', options: { references: [{ type: 'image', role: 'reference_image', url: 'https://projectref.supabase.co/storage/v1/object/public/ai_videos/user-1/uploads/%2e%2e/%2e%2e/victim/x.png' }] } } },
    { name: 'HappyHorse I2V image', body: { model: 'happyhorse-1.1-i2v', options: { imgUrl: 'https://projectref.supabase.co/storage/v1/object/public/ai_videos/user-1/uploads/%2e%2e/%2e%2e/victim/x.png' } } },
    { name: 'HappyHorse R2V media', body: { model: 'happyhorse-1.1-r2v', options: { media: [{ type: 'image', url: 'https://projectref.supabase.co/storage/v1/object/public/ai_videos/user-1/uploads/%2e%2e/%2e%2e/victim/x.png' }] } } },
    { name: 'Wan I2V image', body: { model: 'wan3.0-i2v', options: { imgUrl: 'https://projectref.supabase.co/storage/v1/object/public/ai_videos/user-1/uploads/%2e%2e/%2e%2e/victim/x.png' } } },
    { name: 'Wan R2V media', body: { model: 'wan3.0-r2v', options: { media: [{ type: 'image', url: 'https://projectref.supabase.co/storage/v1/object/public/ai_videos/user-1/uploads/%2e%2e/%2e%2e/victim/x.png' }] } } },
    { name: 'Wan last frame', body: { model: 'wan3.0-i2v', options: { imgUrl: 'https://projectref.supabase.co/storage/v1/object/public/ai_videos/user-1/uploads/start.png', lastFrameUrl: 'https://projectref.supabase.co/storage/v1/object/public/ai_videos/user-1/uploads/%2e%2e/%2e%2e/victim/x.png' } } },
  ])('rejects traversal-shaped $name URLs before creating the service client', async ({ body }) => {
    const response = await POST(request(body))

    expect(response.status).toBe(400)
    expect(mockCreateServiceClient).not.toHaveBeenCalled()
  })

  it.each([
    {
      name: 'an unowned R2V reference voice',
      body: { model: 'wan2.7-r2v', options: { media: [{ type: 'reference_image', url: OWN_UPLOAD, name: 'person.png', reference_voice: 'https://attacker.example/voice.wav' }] } },
    },
    {
      name: 'six R2V visual references',
      body: { model: 'wan2.7-r2v', options: { media: Array.from({ length: 6 }, (_, index) => ({ type: 'reference_image', url: OWN_UPLOAD, name: `person-${index}.png` })) } },
    },
    {
      name: 'a continuation clip with driving audio',
      body: { model: 'wan2.7-i2v', options: { media: [
        { type: 'first_clip', url: OWN_UPLOAD, name: 'clip.mp4', durationSec: 4 },
        { type: 'driving_audio', url: OWN_UPLOAD, name: 'line.wav' },
      ] } },
    },
    {
      name: 'an R2V video duration outside 1..15 seconds',
      body: { model: 'wan3.0-r2v', options: { media: [{ type: 'reference_video', url: OWN_UPLOAD, name: 'person.mp4', durationSec: 31 }] } },
    },
  ])('rejects $name before creating the credit-capable service client', async ({ body }) => {
    const response = await POST(request(body))

    expect(response.status).toBe(400)
    expect(mockCreateServiceClient).not.toHaveBeenCalled()
  })

  // Every case above asserts a 400, so a `return 'nope'` mutation in validateVideoModelMediaShape
  // — or a `return false` in isValidFrameUrl — would leave the whole suite green while refusing
  // every real generation. The newly-added cross-shape refusals can only turn accepted
  // submissions into 400s, so at least one case has to prove the accept path still exists.
  it.each([
    { name: 'T2V with no media at all', body: { model: 'wan3.0-t2v', options: {} } },
    { name: 'I2V with an owned source image', body: { model: 'wan3.0-i2v', options: { imgUrl: OWN_UPLOAD } } },
    { name: 'I2V using the img_url alias', body: { model: 'wan3.0-i2v', options: { img_url: OWN_UPLOAD } } },
    { name: 'R2V with owned reference media', body: { model: 'wan3.0-r2v', options: { media: [{ type: 'reference_image', url: OWN_UPLOAD, name: 'reference.png' }] } } },
    { name: 'Seedance 2.0 with an owned reference', body: { model: 'seedance-2-0', options: { references: [{ type: 'image', role: 'reference_image', url: OWN_UPLOAD }] } } },
  ])('lets well-formed $name through to the credit path', async ({ body }) => {
    mockCreateServiceClient.mockRejectedValue(new Error('SERVICE_CLIENT_REACHED'))

    const response = await POST(request(body))

    expect(mockCreateServiceClient).toHaveBeenCalled()
    expect(response.status).not.toBe(400)
  })

  it.each([
    {
      name: 'a start image with driving audio',
      media: [
        { type: 'first_frame', url: OWN_UPLOAD, name: 'presenter.png' },
        { type: 'driving_audio', url: OWN_UPLOAD, name: 'line.wav', durationSec: 4 },
      ],
    },
    {
      name: 'a continuation clip',
      media: [{ type: 'first_clip', url: OWN_UPLOAD, name: 'clip.mp4', durationSec: 4 }],
    },
  ])('does not admit retired Wan 2.7 I2V $name as a new job', async ({ media }) => {
    const response = await POST(request({ model: 'wan2.7-i2v', options: { media } }))

    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({ error: HIDDEN_VIDEO_MODEL_UNAVAILABLE })
    expect(mockCreateServiceClient).not.toHaveBeenCalled()
  })

  it('checks the img_url alias when it is the one in play', async () => {
    // Persistence used to read the pair last-write-wins while the guard read it
    // first-truthy-wins, so a payload carrying BOTH keys had `imgUrl` ownership-checked and
    // `img_url` submitted to the provider. One resolver now answers both questions: the losing
    // alias is inert (next case), and the winning one is always the checked one.
    const response = await POST(request({
      model: 'wan3.0-i2v',
      options: { img_url: 'https://attacker.example/probe.jpg' },
    }))

    expect(response.status).toBe(400)
    expect(mockCreateServiceClient).not.toHaveBeenCalled()
  })

  it('ignores a losing alias rather than validating one URL and sending the other', async () => {
    mockCreateServiceClient.mockRejectedValue(new Error('SERVICE_CLIENT_REACHED'))

    const response = await POST(request({
      model: 'wan3.0-i2v',
      options: { imgUrl: OWN_UPLOAD, img_url: 'https://attacker.example/probe.jpg' },
    }))

    // Accepted on the strength of the OWNED url — which is also the only one that can now be
    // persisted, because the persist step calls the same resolver.
    expect(mockCreateServiceClient).toHaveBeenCalled()
    expect(response.status).not.toBe(400)
  })

  it.each([
    { name: 'a null entry', references: [null] },
    { name: 'a primitive entry', references: [42] },
    { name: 'an array entry', references: [['https://example.test/x.png']] },
  ])('answers $name in references[] with a 400, never a 500', async ({ references }) => {
    const response = await POST(request({ model: 'seedance-2-0', options: { references } }))

    expect(response.status).toBe(400)
    expect(mockCreateServiceClient).not.toHaveBeenCalled()
  })

  it('names the missing field when a reference has no URL', async () => {
    // An ownership-shaped message here would tell an integrator to re-upload a file for a field
    // they never sent.
    const response = await POST(request({
      model: 'seedance-2-0',
      options: { references: [{ type: 'image', role: 'reference_image' }] },
    }))

    expect(await response.json()).toEqual({ error: 'Each reference must have a URL' })
  })

  it('refuses an empty-string reference URL', async () => {
    // isValidFrameUrl treats an absent URL as nothing to check, so an ownership-only guard let
    // `url: ''` through entirely.
    const response = await POST(request({
      model: 'seedance-2-0',
      options: { references: [{ type: 'image', role: 'reference_image', url: '' }] },
    }))

    expect(response.status).toBe(400)
    expect(mockCreateServiceClient).not.toHaveBeenCalled()
  })

  it.each(['4k', 720])('rejects unsupported Seedance 2.5 resolution %j before credits', async (resolution) => {
    const response = await POST(request({
      model: 'seedance-2-5',
      options: { resolution },
    }))

    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({ error: 'Resolution must be one of: 480p, 720p, 1080p' })
    expect(mockCreateServiceClient).not.toHaveBeenCalled()
  })

  it('rejects inconsistent Seedance reference type and role before credits', async () => {
    const response = await POST(request({
      model: 'seedance-2-0',
      options: {
        references: [{ type: 'image', role: 'reference_video', url: OWN_UPLOAD }],
      },
    }))

    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({ error: 'Reference type does not match its role' })
    expect(mockCreateServiceClient).not.toHaveBeenCalled()
  })

  it('accepts harmless resolution casing for Seedance 2.5', async () => {
    mockCreateServiceClient.mockRejectedValue(new Error('SERVICE_CLIENT_REACHED'))

    const response = await POST(request({
      model: 'seedance-2-5',
      options: { resolution: '720P' },
    }))

    expect(mockCreateServiceClient).toHaveBeenCalled()
    expect(response.status).not.toBe(400)
  })

  it('accepts 1080p for Seedance 2.0 Standard before credits', async () => {
    mockCreateServiceClient.mockRejectedValue(new Error('SERVICE_CLIENT_REACHED'))

    const response = await POST(request({
      model: 'seedance-2-0',
      options: { resolution: '1080P' },
    }))

    expect(mockCreateServiceClient).toHaveBeenCalled()
    expect(response.status).not.toBe(400)
  })

  it.each(['seedance-2-0', 'kling-3-0', 'kling-3-0-omni'] as const)(
    'accepts 4k for %s before credits',
    async (model) => {
      mockCreateServiceClient.mockRejectedValue(new Error('SERVICE_CLIENT_REACHED'))

      const response = await POST(request({
        model,
        options: { resolution: '4K' },
      }))

      expect(mockCreateServiceClient).toHaveBeenCalled()
      expect(response.status).not.toBe(400)
    },
  )

  it.each(['seedance-2-5', 'kling-3-0-turbo'] as const)(
    'rejects 4k for %s before credits',
    async (model) => {
      const response = await POST(request({
        model,
        options: { resolution: '4k' },
      }))

      expect(response.status).toBe(400)
      expect(mockCreateServiceClient).not.toHaveBeenCalled()
    },
  )

  it.each([Number.NaN, -1, 1.9, 15.1, Number.POSITIVE_INFINITY, '8', null])(
    'rejects unsafe reference-video duration metadata %j before credits',
    async (durationSec) => {
      const response = await POST(request({
        model: 'seedance-2-0',
        options: {
          references: [{ type: 'video', role: 'reference_video', url: OWN_UPLOAD, durationSec }],
        },
      }))

      expect(response.status).toBe(400)
      expect(mockCreateServiceClient).not.toHaveBeenCalled()
    },
  )

  it('requires duration metadata for every reference video', async () => {
    const response = await POST(request({
      model: 'seedance-2-0',
      options: { references: [{ type: 'video', role: 'reference_video', url: OWN_UPLOAD }] },
    }))
    expect(response.status).toBe(400)
    expect(mockCreateServiceClient).not.toHaveBeenCalled()
  })

  it('rejects reference videos whose combined duration exceeds 15 seconds', async () => {
    const response = await POST(request({
      model: 'seedance-2-0',
      options: {
        references: [
          { type: 'video', role: 'reference_video', url: OWN_UPLOAD, durationSec: 8 },
          { type: 'video', role: 'reference_video', url: OWN_UPLOAD, durationSec: 8 },
        ],
      },
    }))

    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({ error: 'Combined reference video duration must not exceed 15 seconds' })
    expect(mockCreateServiceClient).not.toHaveBeenCalled()
  })

  // ENG-1193: Seedance 2.5 reads its own limits; the route no longer repeats 2.0's numbers.
  it('lets a 20 s Seedance 2.5 reference clip past validation', async () => {
    const response = await POST(request({
      model: 'seedance-2-5',
      options: { references: [{ type: 'video', role: 'reference_video', url: OWN_UPLOAD, durationSec: 20 }] },
    }))

    expect(response.status).not.toBe(400)
    expect(mockCreateServiceClient).toHaveBeenCalled()
  })

  it('refuses a 31 s Seedance 2.5 reference clip, naming 30 s', async () => {
    const response = await POST(request({
      model: 'seedance-2-5',
      options: { references: [{ type: 'video', role: 'reference_video', url: OWN_UPLOAD, durationSec: 31 }] },
    }))

    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({ error: 'Reference video duration must be between 2 and 30 seconds' })
    expect(mockCreateServiceClient).not.toHaveBeenCalled()
  })
})

describe('POST /api/ai-videos Auto envelope', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })
  const availability = { byteplus: true, dashscope: true, google: true, kling: true, minimax: false, higgsfield: false }
  const inputs: AutoVideoInputs = { prompt: 'A newsroom establishing shot', references: [] }
  const envelope = (autoInputs = inputs) => ({
    autoInputs,
    autoPlan: normalizeAutoVideoCandidate({ model: 'wan3.0-t2v', operation: 'create', referenceUses: [] }, autoInputs, availability),
  })
  const autoRequest = (body: unknown) => new NextRequest('http://localhost/api/ai-videos', {
    method: 'POST', body: JSON.stringify(body),
  })
  const stale = { code: 'AUTO_PLAN_STALE', error: 'Video configuration changed. Configure it again.' }

  beforeEach(() => {
    vi.stubEnv('AI_VIDEO_AUTO_ROUTER_ENABLED', 'true')
    vi.stubEnv('DASHSCOPE_API_KEY', 'dash-key')
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://projectref.supabase.co')
    mockCreateServiceClient.mockReset()
  })

  it('gates only Auto while Manual continues through its original parser', async () => {
    vi.stubEnv('AI_VIDEO_AUTO_ROUTER_ENABLED', 'false')
    const response = await POST(autoRequest(envelope()))
    expect(response.status).toBe(404)
    expect(mockCreateServiceClient).not.toHaveBeenCalled()
    mockCreateServiceClient.mockRejectedValue(new Error('SERVICE_CLIENT_REACHED'))
    await POST(request({ model: 'wan3.0-t2v', options: {} }))
    expect(mockCreateServiceClient).toHaveBeenCalledOnce()
  })

  it.each(['prompt', 'negativePrompt', 'model', 'options', 'parentVideoId', 'draftPreview'])(
    'rejects Auto mixed with the Manual %s field', async field => {
      const response = await POST(autoRequest({ ...envelope(), [field]: null }))
      expect(response.status).toBe(400)
      expect(mockCreateServiceClient).not.toHaveBeenCalled()
    },
  )

  it.each([
    { autoPlan: {} }, { autoInputs: inputs }, { autoPlan: null, autoInputs: inputs },
    { ...envelope(), extra: true }, { ...envelope(), quantity: 2 },
    { ...envelope(), autoPlan: { ...envelope().autoPlan, quantity: 2 } },
  ])('fails closed on an incomplete or extended envelope %#', async body => {
    const response = await POST(autoRequest(body))
    expect(response.status).toBe(400)
    expect(mockCreateServiceClient).not.toHaveBeenCalled()
  })

  it('accepts a current Auto plan before entering the existing lifecycle', async () => {
    mockCreateServiceClient.mockRejectedValue(new Error('SERVICE_CLIENT_REACHED'))
    await POST(autoRequest(envelope()))
    expect(mockCreateServiceClient).toHaveBeenCalledOnce()
  })

  it.each(['version', 'policyVersion'] as const)('returns the stale-plan response for an old %s before service access', async field => {
    const body = envelope()
    const response = await POST(autoRequest({ ...body, autoPlan: { ...body.autoPlan, [field]: 0 } }))
    expect(response.status).toBe(409)
    expect(await response.json()).toEqual(stale)
    expect(mockCreateServiceClient).not.toHaveBeenCalled()
  })

  it.each([
    { version: '0' }, { version: null }, { version: 0.5 }, { version: -1 },
    { policyVersion: '0' }, { policyVersion: null }, { policyVersion: 0.5 }, { policyVersion: -1 },
    { version: 0, settings: undefined }, { policyVersion: 0, quantity: 2 },
  ])('keeps malformed versioned plans as bad requests %#', async changed => {
    const body = envelope()
    const response = await POST(autoRequest({ ...body, autoPlan: { ...body.autoPlan, ...changed } }))
    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({ error: 'Invalid Auto video request' })
    expect(mockCreateServiceClient).not.toHaveBeenCalled()
  })

  it('requires an authenticated user before revalidation or service access', async () => {
    mockGetUser.mockResolvedValueOnce({ data: { user: null } })
    const response = await POST(autoRequest(envelope()))
    expect(response.status).toBe(401)
    expect(mockCreateServiceClient).not.toHaveBeenCalled()
  })

  it('refuses a model that becomes unready after configuration', async () => {
    const body = envelope()
    vi.spyOn(videoModels, 'isModelReadyForSubmission').mockReturnValue(false)
    const response = await POST(autoRequest(body))
    expect(response.status).toBe(409)
    expect(await response.json()).toEqual(stale)
    expect(mockCreateServiceClient).not.toHaveBeenCalled()
  })

  it('refuses a server default that changes after configuration', async () => {
    const body = envelope()
    const defaults = videoModels.getDefaultOptions('wan3.0-t2v')
    vi.spyOn(videoModels, 'getDefaultOptions').mockReturnValue({ ...defaults, duration: 10 })
    const response = await POST(autoRequest(body))
    expect(response.status).toBe(409)
    expect(await response.json()).toEqual(stale)
    expect(mockCreateServiceClient).not.toHaveBeenCalled()
  })

  it('refuses a server quote that changes after configuration', async () => {
    const body = envelope()
    vi.spyOn(videoModels, 'calculateVideoCreditCost').mockReturnValue(body.autoPlan.estimatedCredits + 1)
    const response = await POST(autoRequest(body))
    expect(response.status).toBe(409)
    expect(await response.json()).toEqual(stale)
    expect(mockCreateServiceClient).not.toHaveBeenCalled()
  })

  it.each(['prompt', 'url', 'type', 'duration', 'order'])(
    'rejects changed input %s before the service client', async field => {
      const autoInputs: AutoVideoInputs = { ...inputs, references: [
        { id: '00000000-0000-4000-8000-000000000001', type: 'image', url: OWN_UPLOAD },
        { id: '00000000-0000-4000-8000-000000000002', type: 'image', url: OWN_UPLOAD.replace('frame', 'second') },
      ] }
      const autoPlan = normalizeAutoVideoCandidate({ model: 'wan3.0-r2v', operation: 'reference_guided', referenceUses: [
        { referenceIndex: 0, use: 'visual_reference' }, { referenceIndex: 1, use: 'visual_reference' },
      ] }, autoInputs, availability)
      if (field === 'prompt') autoInputs.prompt = 'A different prompt'
      if (field === 'url') autoInputs.references[0].url = OWN_UPLOAD.replace('frame', 'changed')
      if (field === 'type') autoInputs.references[0].type = 'video'
      if (field === 'duration') autoInputs.references[0].durationSec = 5
      if (field === 'order') autoInputs.references.reverse()
      const response = await POST(autoRequest({ autoInputs, autoPlan }))
      expect(response.status).toBe(409)
      expect(await response.json()).toEqual(stale)
      expect(mockCreateServiceClient).not.toHaveBeenCalled()
    },
  )

  it.each(['width', 'height', 'removed'] as const)('rejects changed advisory video %s before service access', async change => {
    vi.stubEnv('GEMINI_API_KEY', 'gemini-key')
    const autoInputs: AutoVideoInputs = { ...inputs, references: [{
      id: '00000000-0000-4000-8000-000000000001', type: 'video', url: OWN_UPLOAD.replace('frame.png', 'clip.mp4'),
      durationSec: 5, width: 1920, height: 1080,
    }] }
    const autoPlan = normalizeAutoVideoCandidate({ model: 'gemini-omni-flash', operation: 'edit_video', referenceUses: [{ referenceIndex: 0, use: 'edit_video' }] }, autoInputs, availability)
    if (change === 'removed') {
      delete autoInputs.references[0].width
      delete autoInputs.references[0].height
    } else autoInputs.references[0][change] = 720
    const response = await POST(autoRequest({ autoInputs, autoPlan }))
    expect(response.status).toBe(409)
    expect(await response.json()).toEqual(stale)
    expect(mockCreateServiceClient).not.toHaveBeenCalled()
  })

  it.each(['hidden', 'unready', 'unconfigured', 'incompatible', 'mapping', 'default', 'price', 'policy', 'fingerprint'])(
    'rejects a %s plan before the service client', async change => {
      const body = envelope()
      if (change === 'hidden') body.autoPlan.model = 'seedance-1-5'
      if (change === 'unready') body.autoPlan.model = 'wan2.6-t2v'
      if (change === 'unconfigured') vi.stubEnv('DASHSCOPE_API_KEY', '')
      if (change === 'incompatible') body.autoPlan.operation = 'edit_video'
      if (change === 'mapping') body.autoPlan.referenceUses = [{ referenceIndex: 0, use: 'visual_reference' }]
      if (change === 'default') body.autoPlan.settings.duration = 15
      if (change === 'price') body.autoPlan.estimatedCredits += 1
      if (change === 'policy') body.autoPlan.reasonCode = 'image_animation'
      if (change === 'fingerprint') body.autoPlan.inputFingerprint = '0'.repeat(64)
      const response = await POST(autoRequest(body))
      expect(response.status).toBe(409)
      expect(await response.json()).toEqual(stale)
      expect(mockCreateServiceClient).not.toHaveBeenCalled()
    },
  )

  it('rejects references outside the authenticated upload namespace before the service client', async () => {
    const autoInputs: AutoVideoInputs = { ...inputs, references: [
      { id: '00000000-0000-4000-8000-000000000001', type: 'image', url: OWN_UPLOAD.replace('user-1', 'other-user') },
    ] }
    const autoPlan = normalizeAutoVideoCandidate({ model: 'wan3.0-i2v', operation: 'animate_image', referenceUses: [
      { referenceIndex: 0, use: 'source_image' },
    ] }, autoInputs, availability)
    const response = await POST(autoRequest({ autoInputs, autoPlan }))
    expect(response.status).toBe(409)
    expect(await response.json()).toEqual(stale)
    expect(mockCreateServiceClient).not.toHaveBeenCalled()
  })
})
