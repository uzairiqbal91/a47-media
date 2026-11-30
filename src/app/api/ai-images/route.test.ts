import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { createHash } from 'crypto'

const mocks = vi.hoisted(() => {
  const concurrencyQuery: Record<string, ReturnType<typeof vi.fn>> = {}
  concurrencyQuery.select = vi.fn(() => concurrencyQuery)
  concurrencyQuery.eq = vi.fn(() => concurrencyQuery)
  concurrencyQuery.in = vi.fn(async () => ({ count: 0 }))

  const mediaRequestQuery: Record<string, ReturnType<typeof vi.fn>> = {}
  mediaRequestQuery.insert = vi.fn(() => mediaRequestQuery)
  mediaRequestQuery.select = vi.fn(() => mediaRequestQuery)
  mediaRequestQuery.single = vi.fn(async () => ({ data: { id: 'media-request-1' }, error: null }))
  mediaRequestQuery.update = vi.fn(() => mediaRequestQuery)
  mediaRequestQuery.eq = vi.fn(() => mediaRequestQuery)

  const generationQuery: Record<string, ReturnType<typeof vi.fn>> = {}
  generationQuery.select = vi.fn(() => generationQuery)
  generationQuery.eq = vi.fn(() => generationQuery)
  generationQuery.in = vi.fn(async () => ({ count: 0, error: null }))
  generationQuery.insert = vi.fn(() => ({
    select: vi.fn(async () => ({
      data: [{ id: 'generation-1' }],
      error: null,
    })),
  }))
  // ENG-1619 — the completed / failed writes are a CAS on the in-flight statuses
  // (`.eq().in().select('id').maybeSingle()`); a plain status write is awaited off `.eq()`.
  // ENG-1644 — each status write's answer, in order (start, then complete or failed); empty = the row.
  const updateAnswers: Array<{ data: unknown; error: unknown }> = []
  const updateChain = (): Record<string, unknown> => {
    const chain: Record<string, unknown> = {
      then: (resolve: (value: { error: null }) => void) => resolve({ error: null }),
      select: () => ({ maybeSingle: async () => updateAnswers.shift() ?? { data: { id: 'generation-1' }, error: null } }),
    }
    chain.eq = () => chain
    chain.in = () => chain
    return chain
  }
  generationQuery.update = vi.fn(() => updateChain())
  // ENG-1644 — the status re-read after a failed write.
  generationQuery.maybeSingle = vi.fn(async () => ({ data: null, error: null }))

  const serviceClient = {
    from: vi.fn((table: string) => table === 'media_generation_requests'
      ? mediaRequestQuery
      : generationQuery),
    // ENG-1781 — the cap + key claim; every other RPC answers plain success.
    rpc: vi.fn<(...args: unknown[]) => Promise<{ data?: unknown; error: { message: string } | null }>>(async (name) => (
      name === 'claim_media_generation_request'
        ? { data: { outcome: 'claimed', request_id: 'media-request-1' }, error: null }
        : { error: null }
    )),
    storage: {
      from: vi.fn(() => ({
        createSignedUrls: vi.fn(async (paths: string[]) => ({
          data: paths.map(path => ({ path, signedUrl: `https://signed.test/${path}`, error: null })),
          error: null,
        })),
      })),
    },
  }

  return {
    concurrencyQuery,
    mediaRequestQuery,
    generationQuery,
    updateAnswers,
    serviceClient,
    getUser: vi.fn(),
    createServiceClient: vi.fn(async () => serviceClient),
    isSeedreamConfigured: vi.fn(() => true),
    generateSingleImage: vi.fn(),
    downloadAndReupload: vi.fn(),
    generateGptImage: vi.fn(),
    callGeminiImageGen: vi.fn(),
    routeAutoImagePlan: vi.fn(),
    uploadImageToStorage: vi.fn(),
  }
})

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => ({
    auth: { getUser: mocks.getUser },
    from: vi.fn(() => mocks.concurrencyQuery),
  })),
  createServiceClient: mocks.createServiceClient,
}))
vi.mock('@/lib/supabase/service', () => ({
  createServiceClient: mocks.createServiceClient,
}))
vi.mock('@/lib/ai/seedream', () => ({
  isSeedreamConfigured: mocks.isSeedreamConfigured,
  generateSingleImage: mocks.generateSingleImage,
  downloadAndReupload: mocks.downloadAndReupload,
}))
vi.mock('@/lib/ai/gpt-image', () => ({ generateGptImage: mocks.generateGptImage }))
vi.mock('@/lib/ai/gemini-image', () => ({ callGeminiImageGen: mocks.callGeminiImageGen }))
vi.mock('@/lib/ai/ai-image-auto-router', () => ({ routeAutoImagePlan: mocks.routeAutoImagePlan }))
vi.mock('@/lib/ai/image-storage', () => ({ uploadImageToStorage: mocks.uploadImageToStorage }))
vi.mock('@/lib/ops/report-refund-failure', () => ({ reportRefundFailure: vi.fn() }))

import { POST } from './route'
import { recordAiUsage } from '@/lib/ai/usage-meter'

const USER_ID = 'publisher-1'
const ownReference = `https://project.supabase.co/storage/v1/object/public/ai-generated-images/${USER_ID}/reference.png`
const secondOwnReference = `https://project.supabase.co/storage/v1/object/public/ai-generated-images/${USER_ID}/second.png`

function inputFingerprint(prompt: string, referenceImages: string[], imageCount: number): string {
  return createHash('sha256').update(JSON.stringify({
    prompt: prompt.trim(),
    referenceImages,
    imageCount,
  })).digest('hex')
}

function autoPlan(overrides: Record<string, unknown> = {}) {
  const prompt = 'A detailed landscape poster'
  const referenceImages: string[] = []
  const imageCount = 1
  return {
    version: 1,
    inputFingerprint: inputFingerprint(prompt, referenceImages, imageCount),
    model: 'gpt-image-2.5-flare',
    aspectRatio: '16:9',
    quality: 'high',
    size: '16:9',
    imageCount,
    reasonCode: 'prompt_fidelity',
    reason: 'Best for precise prompt following and detailed single images.',
    warnings: [],
    // ENG-1142: usage cents held — a High Flare image holds $1.02 and settles to its exact cost.
    estimatedCredits: 102,
    source: 'ai',
    ...overrides,
  }
}

function postBody(body: Record<string, unknown>) {
  return POST(new NextRequest('http://localhost/api/ai-images', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  }))
}

function expectNoPaidSideEffects() {
  // The capability gate opens a service client and reads is_staff before validation.
  // That lookup does not charge credits or call an image provider. The auto-router
  // (OpenRouter) is not on this generate path and must stay uncalled.
  const rpcNames = mocks.serviceClient.rpc.mock.calls.map(call => call[0])
  expect(rpcNames.every(name => name === 'is_staff')).toBe(true)
  expect(mocks.serviceClient.from).not.toHaveBeenCalled()
  expect(mocks.generateSingleImage).not.toHaveBeenCalled()
  expect(mocks.generateGptImage).not.toHaveBeenCalled()
  expect(mocks.callGeminiImageGen).not.toHaveBeenCalled()
  expect(mocks.routeAutoImagePlan).not.toHaveBeenCalled()
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.updateAnswers.length = 0
  mocks.generationQuery.maybeSingle.mockResolvedValue({ data: null, error: null })
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://project.supabase.co'
  process.env.OPENROUTER_API_KEY = 'openrouter-key'
  process.env.GEMINI_API_KEY = 'gemini-key'
  mocks.getUser.mockResolvedValue({ data: { user: { id: USER_ID } }, error: null })
  mocks.isSeedreamConfigured.mockReturnValue(true)
  mocks.generateSingleImage.mockResolvedValue({ tempUrl: 'https://seedream.test/image.png' })
  mocks.downloadAndReupload.mockResolvedValue('https://project.supabase.co/generated.png')
  mocks.generateGptImage.mockResolvedValue({
    buffer: Buffer.from('generated image'),
    contentType: 'image/png',
  })
  mocks.callGeminiImageGen.mockResolvedValue({
    base64Data: Buffer.from('generated image').toString('base64'),
    mimeType: 'image/png',
  })
  mocks.uploadImageToStorage.mockResolvedValue('https://project.supabase.co/generated.png')
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  vi.spyOn(console, 'info').mockImplementation(() => undefined)
})

describe('POST /api/ai-images Auto plan enforcement', () => {
  it('makes no provider call when an unverified zero-funded user forges a verified flag', async () => {
    mocks.getUser.mockResolvedValue({ data: { user: { id: USER_ID, email_confirmed_at: null } }, error: null })
    const original = mocks.serviceClient.rpc.getMockImplementation()!
    mocks.serviceClient.rpc.mockImplementation(async (...args) => args[0] === 'deduct_credits'
      ? { error: { message: 'Insufficient credits' } }
      : original(...args))
    try {
      const response = await postBody({ prompt: 'A mountain landscape', model: 'seedream', size: '2K', count: 1, emailVerified: true })
      expect(response.status).toBe(402)
      expect(mocks.serviceClient.rpc).toHaveBeenCalledWith('deduct_credits', expect.objectContaining({ p_publisher_id: USER_ID }))
      expect(mocks.generateSingleImage).not.toHaveBeenCalled()
      expect(mocks.generateGptImage).not.toHaveBeenCalled()
      expect(mocks.callGeminiImageGen).not.toHaveBeenCalled()
    } finally { mocks.serviceClient.rpc.mockImplementation(original) }
  })

  it('generates with the exact approved normalized model and settings', async () => {
    const response = await postBody({
      prompt: '  A detailed landscape poster  ',
      count: 1,
      reference_image_urls: [],
      model: 'seedream',
      size: '2K',
      quality: 'low',
      gpt_size: '1:1',
      autoPlan: autoPlan(),
    })

    expect(response.status).toBe(200)
    expect(mocks.generateGptImage).toHaveBeenCalledWith(
      'A detailed landscape poster',
      'gpt-image-2.5-flare',
      'high',
      '16:9',
      undefined,
      { publisherId: USER_ID },
      'dashboard.ai-image',
    )
    expect(mocks.generateSingleImage).not.toHaveBeenCalled()
    expect(mocks.callGeminiImageGen).not.toHaveBeenCalled()
    expect(mocks.routeAutoImagePlan).not.toHaveBeenCalled()
    expect(mocks.serviceClient.rpc).toHaveBeenCalledWith('claim_media_generation_request', expect.objectContaining({
      p_kind: 'image',
      p_prompt: 'A detailed landscape poster',
      p_slots: 1,
      p_settings: {
        model: 'gpt-image-2.5-flare',
        size: '16:9',
        quality: 'high',
        imageCount: 1,
      },
    }))
    expect(mocks.generationQuery.insert).toHaveBeenCalledWith([
      expect.objectContaining({
        prompt: 'A detailed landscape poster',
        model: 'gpt-image-2.5-flare',
        size: '16:9',
        quality: 'high',
      }),
    ])
    expect(console.info).toHaveBeenCalledWith('[ai-image-auto-generation]', {
      outcome: 'completed',
      selectedModel: 'gpt-image-2.5-flare',
      successfulImages: 1,
    })
  })

  it('does not let hidden Manual-only options alter an Auto generation', async () => {
    const response = await postBody({
      prompt: 'A detailed landscape poster',
      count: 1,
      reference_image_urls: [],
      model: 'gpt-image-2.5-flare',
      negative_prompt: 'Hidden negative prompt',
      watermark: true,
      autoPlan: autoPlan({
        model: 'seedream',
        aspectRatio: '',
        quality: '',
        size: '2K',
        reasonCode: 'general_quality',
        reason: 'Best for fast, high-quality image generation.',
        estimatedCredits: 9,
      }),
    })

    expect(response.status).toBe(200)
    expect(mocks.generateSingleImage).toHaveBeenCalledWith(
      'A detailed landscape poster',
      '2K',
      false,
      undefined,
      undefined,
      undefined,
      { tag: 'dashboard.ai-image', attribution: { publisherId: USER_ID } },
    )
    expect(mocks.generateGptImage).not.toHaveBeenCalled()
    expect(mocks.callGeminiImageGen).not.toHaveBeenCalled()
  })

  it.each([
    ['changed prompt', {
      prompt: 'A changed landscape poster',
      count: 1,
      reference_image_urls: [],
      autoPlan: autoPlan(),
    }],
    ['changed reference order', {
      prompt: 'A detailed landscape poster',
      count: 1,
      reference_image_urls: [secondOwnReference, ownReference],
      autoPlan: autoPlan({
        inputFingerprint: inputFingerprint(
          'A detailed landscape poster',
          [ownReference, secondOwnReference],
          1,
        ),
      }),
    }],
    ['changed reference count', {
      prompt: 'A detailed landscape poster',
      count: 1,
      reference_image_urls: [ownReference],
      autoPlan: autoPlan(),
    }],
    ['changed image count', {
      prompt: 'A detailed landscape poster',
      count: 2,
      reference_image_urls: [],
      autoPlan: autoPlan(),
    }],
    // ENG-1138 — a plan approved on GPT Image 2 before it was retired.
    ['a retired model', {
      prompt: 'A detailed landscape poster',
      count: 1,
      reference_image_urls: [],
      autoPlan: autoPlan({ model: 'gpt-image-2' }),
    }],
  ])('returns 409 before paid side effects for a stale plan with %s', async (_name, body) => {
    const response = await postBody(body)

    expect(response.status).toBe(409)
    expect(await response.json()).toEqual({ error: 'Image configuration is stale. Configure again.' })
    expect(console.info).toHaveBeenCalledWith('[ai-image-auto-generation]', {
      outcome: 'stale_plan_rejected',
      source: null,
      selectedModel: null,
    })
    expectNoPaidSideEffects()
  })

  it.each([
    ['tampered model', autoPlan({ model: 'attacker-model' })],
    ['tampered settings', autoPlan({ size: '2K' })],
  ])('returns 400 before paid side effects for a %s', async (_name, plan) => {
    const response = await postBody({
      prompt: 'A detailed landscape poster',
      count: 1,
      reference_image_urls: [],
      autoPlan: plan,
    })

    expect(response.status).toBe(400)
    expect(console.info).toHaveBeenCalledWith('[ai-image-auto-generation]', {
      outcome: 'validation_rejected',
      source: null,
      selectedModel: null,
    })
    expectNoPaidSideEffects()
  })

  it('does not use combined source and reason-code tampering in paid completion telemetry', async () => {
    const response = await postBody({
      prompt: 'A detailed landscape poster',
      count: 1,
      reference_image_urls: [],
      autoPlan: autoPlan({
        reasonCode: 'automatic_fallback',
        source: 'deterministic',
      }),
    })

    expect(response.status).toBe(200)
    expect(console.info).toHaveBeenCalledWith('[ai-image-auto-generation]', {
      outcome: 'completed',
      selectedModel: 'gpt-image-2.5-flare',
      successfulImages: 1,
    })
    const completionEvent = vi.mocked(console.info).mock.calls.find(
      ([label, fields]) => label === '[ai-image-auto-generation]'
        && (fields as { outcome?: unknown }).outcome === 'completed',
    )
    expect(completionEvent?.[1]).not.toHaveProperty('source')
    expect(JSON.stringify(completionEvent)).not.toContain('automatic_fallback')
    expect(JSON.stringify(completionEvent)).not.toContain('deterministic')
  })

  it('records a redacted validation rejection for a cross-user Auto reference', async () => {
    const foreignReference = 'https://project.supabase.co/storage/v1/object/public/ai-generated-images/victim/PRIVATE_REFERENCE_CANARY.png'
    const response = await postBody({
      prompt: 'PRIVATE_PROMPT_CANARY',
      count: 1,
      reference_image_urls: [foreignReference],
      autoPlan: autoPlan({
        inputFingerprint: inputFingerprint('PRIVATE_PROMPT_CANARY', [foreignReference], 1),
      }),
    })

    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({ error: 'All reference images must be from your own storage' })
    expect(console.info).toHaveBeenCalledWith('[ai-image-auto-generation]', {
      outcome: 'validation_rejected',
      source: null,
      selectedModel: null,
    })
    const logged = vi.mocked(console.info).mock.calls.flat().map(value => JSON.stringify(value)).join(' ')
    expect(logged).not.toContain('PRIVATE_PROMPT_CANARY')
    expect(logged).not.toContain('PRIVATE_REFERENCE_CANARY')
    expectNoPaidSideEffects()
  })

  it('returns 400 before paid side effects when the approved model is no longer available', async () => {
    delete process.env.OPENROUTER_API_KEY

    const response = await postBody({
      prompt: 'A detailed landscape poster',
      count: 1,
      reference_image_urls: [],
      autoPlan: autoPlan(),
    })

    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({ error: 'Approved image configuration is no longer available.' })
    expect(console.info).toHaveBeenCalledWith('[ai-image-auto-generation]', {
      outcome: 'validation_rejected',
      source: null,
      selectedModel: null,
    })
    expectNoPaidSideEffects()
  })

  it.each([
    ['moderation refusal', new Error('Content policy refusal')],
    ['generation failure', new Error('Provider unavailable')],
  ])('does not try another provider after a %s', async (_name, providerError) => {
    mocks.generateGptImage.mockRejectedValue(providerError)

    const response = await postBody({
      prompt: 'A detailed landscape poster',
      count: 1,
      reference_image_urls: [],
      autoPlan: autoPlan(),
    })

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      images: [{
        id: 'generation-1',
        status: 'failed',
        error_message: providerError.message,
      }],
    })
    expect(mocks.generateGptImage).toHaveBeenCalledTimes(1)
    expect(mocks.generateSingleImage).not.toHaveBeenCalled()
    expect(mocks.callGeminiImageGen).not.toHaveBeenCalled()
  })

  const rpcNames = () => (mocks.serviceClient.rpc.mock.calls as unknown as [string, Record<string, unknown>][]).map((call) => call[0])

  it('ENG-1644 — a picture cancelled before it started is never made, and its usage comes back once', async () => {
    mocks.updateAnswers.push({ data: null, error: null })
    mocks.generationQuery.maybeSingle.mockResolvedValue({ data: { status: 'cancelled' }, error: null })
    const response = await postBody({ prompt: 'A detailed landscape poster', count: 1, reference_image_urls: [], autoPlan: autoPlan() })

    expect(await response.json()).toEqual({ images: [{ id: 'generation-1', status: 'cancelled' }] })
    expect(mocks.generateGptImage).not.toHaveBeenCalled()
    // The cancel only stops a picture and the sweep skips cancelled rows: this request refunds it,
    // per picture (a flag only one refund can flip), never in the batch.
    expect(rpcNames().filter((name) => name === 'refund_image_credits')).toHaveLength(1)
    expect(rpcNames()).not.toContain('refund_credits')
  })

  it('ENG-1644 — a failed picture whose failed-write errored and still reads in flight is left to the sweep (never refunded twice)', async () => {
    mocks.generateGptImage.mockRejectedValue(new Error('Provider unavailable'))
    mocks.updateAnswers.push({ data: { id: 'generation-1' }, error: null }, { data: null, error: { message: 'connection reset' } })
    mocks.generationQuery.maybeSingle.mockResolvedValueOnce({ data: { status: 'processing' }, error: null })
    const response = await postBody({ prompt: 'A detailed landscape poster', count: 1, reference_image_urls: [], autoPlan: autoPlan() })

    expect(await response.json()).toEqual({ images: [{ id: 'generation-1', status: 'failed', error_message: 'Provider unavailable' }] })
    expect(rpcNames()).not.toContain('refund_credits')
    expect(rpcNames()).not.toContain('refund_image_credits')
  })

  it('ENG-1644 — a failed-write whose reply was lost (the row reads failed) is refunded once, on its own row (ENG-2487)', async () => {
    mocks.generateGptImage.mockRejectedValue(new Error('Provider unavailable'))
    mocks.updateAnswers.push({ data: { id: 'generation-1' }, error: null }, { data: null, error: { message: 'connection reset' } })
    mocks.generationQuery.maybeSingle.mockResolvedValueOnce({ data: { status: 'failed' }, error: null })
    const response = await postBody({ prompt: 'A detailed landscape poster', count: 1, reference_image_urls: [], autoPlan: autoPlan() })

    expect(await response.json()).toEqual({ images: [{ id: 'generation-1', status: 'failed', error_message: 'Provider unavailable' }] })
    expect(rpcNames().filter((name) => name === 'refund_image_credits')).toHaveLength(1)
    expect(rpcNames()).not.toContain('refund_credits')
  })

  it('ENG-1644 — a picture cancelled while it was being made is refunded once, per picture', async () => {
    mocks.generateGptImage.mockRejectedValue(new Error('Provider unavailable'))
    mocks.updateAnswers.push({ data: { id: 'generation-1' }, error: null }, { data: null, error: null })
    mocks.generationQuery.maybeSingle.mockResolvedValue({ data: { status: 'cancelled' }, error: null })
    const response = await postBody({ prompt: 'A detailed landscape poster', count: 1, reference_image_urls: [], autoPlan: autoPlan() })

    expect(await response.json()).toEqual({ images: [{ id: 'generation-1', status: 'cancelled' }] })
    expect(rpcNames().filter((name) => name === 'refund_image_credits')).toHaveLength(1)
    expect(rpcNames()).not.toContain('refund_credits')
  })

  it('ENG-1644 review — a picture whose completed write landed (reply lost) is never refunded', async () => {
    mocks.generateGptImage.mockRejectedValue(new Error('Failed to save the picture: reply lost'))
    mocks.updateAnswers.push({ data: { id: 'generation-1' }, error: null }, { data: null, error: null })
    mocks.generationQuery.maybeSingle.mockResolvedValue({ data: { status: 'completed' }, error: null })
    await postBody({ prompt: 'A detailed landscape poster', count: 1, reference_image_urls: [], autoPlan: autoPlan() })

    expect(rpcNames()).not.toContain('refund_image_credits')
    expect(rpcNames()).not.toContain('refund_credits')
  })

  it('preserves a valid legacy Manual submission', async () => {
    const response = await postBody({
      prompt: 'A manual square image',
      model: 'gpt-image-2.5-flare',
      quality: 'medium',
      gpt_size: '1:1',
      count: 1,
    })

    expect(response.status).toBe(200)
    expect(mocks.generateGptImage).toHaveBeenCalledWith(
      'A manual square image',
      'gpt-image-2.5-flare',
      'medium',
      '1:1',
      undefined,
      { publisherId: USER_ID },
      'dashboard.ai-image',
    )
  })

  // ENG-1138 — an old client or a remix that still names GPT Image 2 paints on Flare.
  it('runs a retired gpt-image-2 Manual submission on GPT Image 2.5 Flare', async () => {
    const response = await postBody({
      prompt: 'A manual square image',
      model: 'gpt-image-2',
      quality: 'medium',
      gpt_size: '1:1',
      count: 1,
    })

    expect(response.status).toBe(200)
    expect(mocks.generateGptImage).toHaveBeenCalledWith(
      'A manual square image',
      'gpt-image-2.5-flare',
      'medium',
      '1:1',
      undefined,
      { publisherId: USER_ID },
      'dashboard.ai-image',
    )
  })

  it('holds a High-quality GPT image at $1.02 and refunds the whole hold when it fails (ENG-1142)', async () => {
    mocks.generateGptImage.mockRejectedValueOnce(new Error('provider down'))
    const response = await postBody({
      prompt: 'A high quality poster',
      model: 'gpt-image-2.5-flare',
      quality: 'high',
      gpt_size: '1:1',
      count: 1,
    })

    expect(response.status).toBe(200)
    const calls = mocks.serviceClient.rpc.mock.calls as unknown as [string, Record<string, unknown>][]
    expect(calls).toContainEqual(['deduct_credits', expect.objectContaining({ p_amount: 102 })])
    // ENG-2487 — refunded on its own row: a failed GPT picture never settled, so the whole hold comes back.
    expect(calls).toContainEqual(['refund_image_credits', expect.objectContaining({ p_amount: 102 })])
    expect(calls.map(call => call[0])).not.toContain('refund_credits')
    expect(calls.map(call => call[0])).not.toContain('refund_usage_difference')
  })

  it('holds a Medium-quality GPT image at $0.27 (ENG-1142)', async () => {
    await postBody({ prompt: 'A medium poster', model: 'gpt-image-2.5-flare', quality: 'medium', gpt_size: '1:1', count: 1 })

    const calls = mocks.serviceClient.rpc.mock.calls as unknown as [string, Record<string, unknown>][]
    expect(calls).toContainEqual(['deduct_credits', expect.objectContaining({ p_amount: 27 })])
  })

  it('settles a Flare image down to its exact OpenRouter cost × 2.25, once, keyed on the row (ENG-1142)', async () => {
    mocks.generateGptImage.mockImplementationOnce(async () => {
      recordAiUsage({ label: 'image', requestedModel: 'flare', status: 'ok', durationMs: 1, costUsd: 0.058 })
      return { buffer: Buffer.from('generated image'), contentType: 'image/png' }
    })
    await postBody({ prompt: 'A medium poster', model: 'gpt-image-2.5-flare', quality: 'medium', gpt_size: '1:1', count: 1 })

    const calls = mocks.serviceClient.rpc.mock.calls as unknown as [string, Record<string, unknown>][]
    // hold 27 − ceil(0.058 × 225 = 13.05) = 27 − 14 = 13
    const settles = calls.filter(call => call[0] === 'refund_usage_difference')
    expect(settles).toEqual([['refund_usage_difference', expect.objectContaining({
      p_publisher_id: USER_ID,
      p_dedupe_id: 'generation-1',
      p_amount: 13,
      p_media_request_id: 'media-request-1',
    })]])
  })

  it('keeps the whole Flare hold when the call reported no cost (ENG-1142)', async () => {
    mocks.generateGptImage.mockImplementationOnce(async () => {
      recordAiUsage({ label: 'image', requestedModel: 'flare', status: 'ok', durationMs: 1, costUsd: null })
      return { buffer: Buffer.from('generated image'), contentType: 'image/png' }
    })
    await postBody({ prompt: 'A medium poster', model: 'gpt-image-2.5-flare', quality: 'medium', gpt_size: '1:1', count: 1 })

    const calls = mocks.serviceClient.rpc.mock.calls as unknown as [string, Record<string, unknown>][]
    expect(calls.map(call => call[0])).not.toContain('refund_usage_difference')
  })

  it('charges a fixed-price Seedream image exactly, with no settle (ENG-1142)', async () => {
    await postBody({ prompt: 'A seedream poster', model: 'seedream', size: '2K', count: 1 })

    const calls = mocks.serviceClient.rpc.mock.calls as unknown as [string, Record<string, unknown>][]
    expect(calls).toContainEqual(['deduct_credits', expect.objectContaining({ p_amount: 9 })])
    expect(calls.map(call => call[0])).not.toContain('refund_usage_difference')
  })

  it('preserves Manual validation precedence when model and prompt are invalid', async () => {
    const response = await postBody({ prompt: '', model: 'auto' })

    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({ error: 'Invalid model' })
    expectNoPaidSideEffects()
  })
})

describe('POST /api/ai-images paid reference loading', () => {
  it('rejects a storage redirect before calling the image provider', async () => {
    const fetchMock = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      if (init?.redirect === 'error') throw new TypeError('redirect mode is set to error')
      return new Response('safe-looking redirected bytes', { headers: { 'content-type': 'image/png' } })
    })
    vi.stubGlobal('fetch', fetchMock)

    const response = await POST(new NextRequest('http://localhost/api/ai-images', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        prompt: 'A product poster',
        model: 'gpt-image-2.5-flare',
        quality: 'medium',
        gpt_size: '1:1',
        count: 1,
        reference_image_urls: [ownReference],
      }),
    }))

    expect(response.status).toBe(200)
    expect(fetchMock).toHaveBeenCalledWith(
      `https://signed.test/${USER_ID}/reference.png`,
      { redirect: 'error' },
    )
    expect(mocks.generateGptImage).not.toHaveBeenCalled()
    expect(await response.json()).toEqual({
      images: [{
        id: 'generation-1',
        status: 'failed',
        error_message: 'redirect mode is set to error',
      }],
    })
  })
})
