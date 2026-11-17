import { beforeEach, describe, expect, it, vi } from 'vitest'

// ENG-925: the external (review-only) gate is tested in __tests__/security/external-review-only.test.ts.
// Here the caller is a regular creator, so the gate lets them through without touching the stubs.
vi.mock('@/lib/workspace/mc-capability-gates', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/workspace/mc-capability-gates')>()),
  forbidIfExternal: vi.fn(async () => null),
  forbidExternalUser: vi.fn(async () => null),
}))
import { NextRequest } from 'next/server'

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(),
  createServiceClient: vi.fn(),
  checkRateLimit: vi.fn(),
  isOwnReference: vi.fn(),
  prepareThumbnails: vi.fn(),
  routePlan: vi.fn(),
  isSeedreamConfigured: vi.fn(),
  generateSingleImage: vi.fn(),
  generateGptImage2: vi.fn(),
  callGeminiImageGen: vi.fn(),
}))

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => ({ auth: { getUser: mocks.getUser } })),
  createServiceClient: mocks.createServiceClient,
}))
vi.mock('@/lib/api/rate-limit', () => ({ checkRateLimit: mocks.checkRateLimit }))
vi.mock('@/lib/ai/upload-url-guard', () => ({
  isOwnAiImageReferenceUrl: mocks.isOwnReference,
}))
vi.mock('@/lib/ai/ai-image-auto-references', () => ({
  prepareAutoImageReferenceThumbnails: mocks.prepareThumbnails,
}))
vi.mock('@/lib/ai/ai-image-auto-router', () => ({
  routeAutoImagePlan: mocks.routePlan,
}))
vi.mock('@/lib/ai/seedream', () => ({
  isSeedreamConfigured: mocks.isSeedreamConfigured,
  generateSingleImage: mocks.generateSingleImage,
}))
vi.mock('@/lib/ai/gpt-image', () => ({ generateGptImage2: mocks.generateGptImage2 }))
vi.mock('@/lib/ai/gemini-image', () => ({ callGeminiImageGen: mocks.callGeminiImageGen }))

import { POST } from './route'

const USER_ID = 'publisher-1'
const SUPA = 'https://project.supabase.co'
const owned = (name: string) => `${SUPA}/storage/v1/object/public/ai-generated-images/${USER_ID}/${name}`
const aiPlan = {
  version: 1,
  inputFingerprint: 'fingerprint',
  model: 'gpt-image-2.5-flare',
  aspectRatio: '1:1',
  quality: 'medium',
  size: '1:1',
  imageCount: 1,
  reasonCode: 'prompt_fidelity',
  reason: 'Best for precise prompt following and detailed single images.',
  warnings: [],
  estimatedCredits: 1,
  source: 'ai',
} as const

function configureRequest(body: unknown): NextRequest {
  return new NextRequest('http://localhost/api/ai-images/configure', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  process.env.OPENROUTER_API_KEY = 'openrouter-key'
  process.env.GEMINI_API_KEY = 'gemini-key'
  mocks.getUser.mockResolvedValue({ data: { user: { id: USER_ID } }, error: null })
  mocks.checkRateLimit.mockReturnValue({ allowed: true, retryAfterSec: 0 })
  mocks.isOwnReference.mockReturnValue(true)
  mocks.prepareThumbnails.mockResolvedValue({ ok: true, thumbnails: [] })
  mocks.routePlan.mockResolvedValue(aiPlan)
  mocks.isSeedreamConfigured.mockReturnValue(true)
})

describe('POST /api/ai-images/configure', () => {
  it('records complete redacted latency, source, and model for an AI configuration', async () => {
    const logSpy = vi.spyOn(console, 'info').mockImplementation(() => undefined)
    const nowSpy = vi.spyOn(Date, 'now')
      .mockReturnValueOnce(1_000)
      .mockReturnValue(1_075)

    const response = await POST(configureRequest({
      prompt: 'PRIVATE_PROMPT_CANARY',
      referenceImages: [],
      imageCount: 1,
    }))

    expect(response.status).toBe(200)
    expect(logSpy).toHaveBeenCalledWith('[ai-image-auto-configure]', {
      outcome: 'configured',
      durationMs: 75,
      source: 'ai',
      selectedModel: 'gpt-image-2.5-flare',
    })
    const event = logSpy.mock.calls.find(([label]) => label === '[ai-image-auto-configure]')
    expect(JSON.stringify(event)).not.toContain('PRIVATE_PROMPT_CANARY')
    nowSpy.mockRestore()
  })

  it('records the pre-router deterministic fallback without prompt or reference data', async () => {
    const logSpy = vi.spyOn(console, 'info').mockImplementation(() => undefined)
    const reference = owned('PRIVATE_REFERENCE_CANARY.png')
    mocks.prepareThumbnails.mockResolvedValue({ ok: false, reason: 'download_failed' })

    const response = await POST(configureRequest({
      prompt: 'PRIVATE_PROMPT_CANARY',
      referenceImages: [reference],
      imageCount: 1,
    }))

    expect(response.status).toBe(200)
    expect(logSpy).toHaveBeenCalledWith('[ai-image-auto-configure]', {
      outcome: 'configured',
      durationMs: expect.any(Number),
      source: 'deterministic',
      selectedModel: 'gpt-image-2.5-sunburst',
    })
    const event = logSpy.mock.calls.find(([label]) => label === '[ai-image-auto-configure]')
    const serialized = JSON.stringify(event)
    expect(serialized).not.toContain('PRIVATE_PROMPT_CANARY')
    expect(serialized).not.toContain('PRIVATE_REFERENCE_CANARY')
  })

  it('records a redacted validation rejection', async () => {
    const logSpy = vi.spyOn(console, 'info').mockImplementation(() => undefined)

    const response = await POST(configureRequest({
      prompt: 'PRIVATE_REJECTED_PROMPT_CANARY',
      referenceImages: [],
      imageCount: 0,
    }))

    expect(response.status).toBe(400)
    expect(logSpy).toHaveBeenCalledWith('[ai-image-auto-configure]', {
      outcome: 'validation_rejected',
      durationMs: expect.any(Number),
      source: null,
      selectedModel: null,
    })
    const event = logSpy.mock.calls.find(([label]) => label === '[ai-image-auto-configure]')
    expect(JSON.stringify(event)).not.toContain('PRIVATE_REJECTED_PROMPT_CANARY')
  })

  it('requires authentication before configuration work', async () => {
    mocks.getUser.mockResolvedValue({ data: { user: null }, error: null })

    const response = await POST(configureRequest({ prompt: 'Poster', referenceImages: [], imageCount: 1 }))

    expect(response.status).toBe(401)
    expect(await response.json()).toEqual({ error: 'Unauthorized' })
    expect(mocks.checkRateLimit).not.toHaveBeenCalled()
    expect(mocks.routePlan).not.toHaveBeenCalled()
  })

  it.each([
    ['malformed JSON', '{'],
    ['blank prompt', { prompt: '   ', referenceImages: [], imageCount: 1 }],
    ['fractional count', { prompt: 'Poster', referenceImages: [], imageCount: 1.5 }],
    ['unknown field', { prompt: 'Poster', referenceImages: [], imageCount: 1, model: 'seedream' }],
  ])('returns 400 for %s', async (_caseName, body) => {
    const response = await POST(configureRequest(body))

    expect(response.status).toBe(400)
    expect(await response.json()).toHaveProperty('error')
    expect(mocks.routePlan).not.toHaveBeenCalled()
  })

  it('accepts 14 references but rejects a fifteenth', async () => {
    const fourteen = Array.from({ length: 14 }, (_, index) => owned(`${index}.png`))
    mocks.prepareThumbnails.mockResolvedValue({
      ok: true,
      thumbnails: fourteen.map((_, index) => `data:image/jpeg;base64,${index}`),
    })

    const accepted = await POST(configureRequest({ prompt: 'Poster', referenceImages: fourteen, imageCount: 1 }))
    const rejected = await POST(configureRequest({
      prompt: 'Poster',
      referenceImages: [...fourteen, owned('14.png')],
      imageCount: 1,
    }))

    expect(accepted.status).toBe(200)
    expect(rejected.status).toBe(400)
  })

  it('rejects any reference outside the authenticated user’s image storage', async () => {
    mocks.isOwnReference.mockImplementation((url: string) => !url.includes('victim'))

    const response = await POST(configureRequest({
      prompt: 'Poster',
      referenceImages: [owned('mine.png'), `${SUPA}/storage/v1/object/public/ai-generated-images/victim/theirs.png`],
      imageCount: 1,
    }))

    expect(response.status).toBe(403)
    expect(await response.json()).toEqual({ error: 'All reference images must be from your own storage' })
    expect(mocks.prepareThumbnails).not.toHaveBeenCalled()
    expect(mocks.routePlan).not.toHaveBeenCalled()
  })

  it('preserves exact reference order and supplies server-derived model availability', async () => {
    const references = [owned('second.png'), owned('first.png')]
    const thumbnails = ['data:image/jpeg;base64,second', 'data:image/jpeg;base64,first']
    mocks.prepareThumbnails.mockResolvedValue({ ok: true, thumbnails })

    const response = await POST(configureRequest({
      prompt: '  A detailed poster  ',
      referenceImages: references,
      imageCount: 1,
    }))

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ plan: aiPlan })
    expect(mocks.prepareThumbnails).toHaveBeenCalledWith(references, USER_ID)
    expect(mocks.routePlan).toHaveBeenCalledWith({
      prompt: 'A detailed poster',
      referenceImages: references,
      imageCount: 1,
    }, {
      seedream: true,
      'seedream-pro': true,
      'seedream-5-5': true,
      'gpt-image-2.5-flare': true,
      'gpt-image-2.5-sunburst': true,
      'nano-banana-flash': true,
      'nano-banana-pro': true,
    }, thumbnails)
  })

  it('rate-limits Configure to ten calls per authenticated user each minute', async () => {
    mocks.checkRateLimit.mockReturnValue({ allowed: false, retryAfterSec: 17 })

    const response = await POST(configureRequest({ prompt: 'Poster', referenceImages: [], imageCount: 1 }))

    expect(mocks.checkRateLimit).toHaveBeenCalledWith(`ai-images:configure:${USER_ID}`, 10, 60_000)
    expect(response.status).toBe(429)
    expect(response.headers.get('Retry-After')).toBe('17')
    expect(mocks.prepareThumbnails).not.toHaveBeenCalled()
    expect(mocks.routePlan).not.toHaveBeenCalled()
  })

  it('returns the router deterministic fallback as a successful free configuration', async () => {
    const fallbackPlan = { ...aiPlan, model: 'seedream', size: '2K', source: 'deterministic' }
    mocks.routePlan.mockResolvedValue(fallbackPlan)

    const response = await POST(configureRequest({ prompt: 'Poster', referenceImages: [], imageCount: 1 }))

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ plan: fallbackPlan })
  })

  it('uses a warned deterministic plan when any thumbnail cannot be safely prepared', async () => {
    mocks.prepareThumbnails.mockResolvedValue({ ok: false, reason: 'download_failed' })

    const response = await POST(configureRequest({
      prompt: 'Poster',
      referenceImages: [owned('broken.png')],
      imageCount: 1,
    }))
    const payload = await response.json()

    expect(response.status).toBe(200)
    expect(payload.plan).toMatchObject({ model: 'gpt-image-2.5-sunburst', source: 'deterministic' })
    expect(payload.plan.warnings).toContain('Reference images could not be safely analyzed. Automatic recommendation fallback was used.')
    expect(mocks.routePlan).not.toHaveBeenCalled()
  })

  it('contains an unexpected thumbnail preparation failure as a successful warned deterministic plan', async () => {
    mocks.prepareThumbnails.mockRejectedValue(new Error('thumbnail worker unavailable'))

    const response = await POST(configureRequest({
      prompt: 'Poster',
      referenceImages: [owned('broken.png')],
      imageCount: 1,
    }))
    const payload = await response.json()

    expect(response.status).toBe(200)
    expect(payload.plan).toMatchObject({ model: 'gpt-image-2.5-sunburst', source: 'deterministic' })
    expect(payload.plan.warnings).toContain('Reference images could not be safely analyzed. Automatic recommendation fallback was used.')
    expect(mocks.routePlan).not.toHaveBeenCalled()
  })

  it('contains unexpected router failures as a successful warned deterministic plan', async () => {
    mocks.routePlan.mockRejectedValue(new Error('router unavailable'))

    const response = await POST(configureRequest({ prompt: 'Poster', referenceImages: [], imageCount: 1 }))
    const payload = await response.json()

    expect(response.status).toBe(200)
    expect(payload.plan).toMatchObject({ model: 'gpt-image-2.5-sunburst', source: 'deterministic' })
    expect(payload.plan.warnings).toContain('Automatic recommendation fallback was used.')
  })

  it('never initializes paid media, credit, or image-provider helpers', async () => {
    const response = await POST(configureRequest({ prompt: 'Poster', referenceImages: [], imageCount: 1 }))

    expect(response.status).toBe(200)
    expect(mocks.createServiceClient).not.toHaveBeenCalled()
    expect(mocks.generateSingleImage).not.toHaveBeenCalled()
    expect(mocks.generateGptImage2).not.toHaveBeenCalled()
    expect(mocks.callGeminiImageGen).not.toHaveBeenCalled()
  })
})
