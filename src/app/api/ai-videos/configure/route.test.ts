import { NextRequest } from 'next/server'
import sharp from 'sharp'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// ENG-925: the external (review-only) gate is tested in __tests__/security/external-review-only.test.ts.
// Here the caller is a regular creator, so the gate lets them through without touching the stubs.
vi.mock('@/lib/workspace/mc-capability-gates', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/workspace/mc-capability-gates')>()),
  forbidIfExternal: vi.fn(async () => null),
  forbidExternalUser: vi.fn(async () => null),
}))

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(), createClient: vi.fn(), createServiceClient: vi.fn(),
  info: vi.fn(), download: vi.fn(), from: vi.fn(), rpc: vi.fn(),
  vision: vi.fn(), accounts: vi.fn(), generate: vi.fn(), refund: vi.fn(),
}))
vi.mock('@/lib/supabase/server', () => ({ createClient: mocks.createClient, createServiceClient: mocks.createServiceClient }))
vi.mock('@/lib/ai/byteplus-accounts', () => ({ getAccountCount: mocks.accounts }))
vi.mock('@/lib/ai/openrouter', () => ({ IMAGE_AUTO_ROUTER_MODEL: 'google/gemini-3.1-flash-lite', callOpenRouterVisionDetailed: mocks.vision }))
vi.mock('@/lib/ai/ai-video-providers', () => ({ submitSeedanceJob: mocks.generate, submitSeedance2Job: mocks.generate }))
vi.mock('@/lib/ai/dashscope-video-provider', () => ({ submitWanJob: mocks.generate }))
vi.mock('@/lib/ai/gemini-video-provider', () => ({ generateGeminiVideo: mocks.generate }))
vi.mock('@/lib/ai/kling-video-provider', () => ({ submitKlingJob: mocks.generate }))
vi.mock('@/lib/credits/refund-video-credits', () => ({ refundVideoCredits: mocks.refund }))

import { __resetRateLimitForTests } from '@/lib/api/rate-limit'
import * as planPolicy from '@/lib/ai/ai-video-auto-plan'
import * as mediaPreparation from '@/lib/ai/ai-video-auto-media'
import * as imagePreparation from '@/lib/ai/ai-image-auto-references'
import { POST } from './route'

const USER = 'private-user'
const ORIGIN = 'https://project.supabase.co'
const ref = (type: 'image' | 'video' | 'audio', index = 1) => ({
  id: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
  type,
  url: `${ORIGIN}/storage/v1/object/public/ai_videos/${USER}/uploads/${index}`,
})
const request = (body: unknown, headers?: Record<string, string>) => new NextRequest('https://localhost/api/ai-videos/configure', {
  method: 'POST', headers: { 'content-type': 'application/json', ...headers },
  body: typeof body === 'string' ? body : JSON.stringify(body),
})
const body = { prompt: 'PRIVATE_PROMPT_CANARY', references: [] }
const png = (width = 20) => sharp({ create: { width, height: 20, channels: 3, background: '#f00' } }).png().toBuffer()
const ftyp = () => {
  const bytes = Buffer.alloc(20)
  bytes.writeUInt32BE(20)
  bytes.write('ftyp', 4)
  bytes.write('isom', 8)
  bytes.write('isom', 16)
  return bytes
}
function object(bytes: Buffer, mime = 'image/png') {
  mocks.info.mockImplementation(async (path: string) => ({ data: { name: path, bucketId: 'ai_videos', size: bytes.length, contentType: mime }, error: null }))
  mocks.download.mockImplementation(() => ({ asStream: async () => ({
    data: new ReadableStream<Uint8Array>({ start(controller) { controller.enqueue(bytes); controller.close() } }), error: null,
  }) }))
}
function selection(model = 'seedance-2-0', operation = 'create', referenceUses: unknown[] = []) {
  mocks.vision.mockResolvedValue({ content: JSON.stringify({ model, operation, referenceUses }), finishReason: 'stop',
    usage: { promptTokens: 20, completionTokens: 15, totalTokens: 35 }, model: 'PRIVATE_MODEL_CANARY' })
}

beforeEach(() => {
  vi.resetAllMocks()
  __resetRateLimitForTests()
  vi.stubEnv('AI_VIDEO_AUTO_ROUTER_ENABLED', 'true')
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', ORIGIN)
  for (const key of ['DASHSCOPE_API_KEY', 'GEMINI_API_KEY', 'KLING_API_KEY']) vi.stubEnv(key, 'configured')
  mocks.accounts.mockReturnValue(1)
  mocks.getUser.mockResolvedValue({ data: { user: { id: USER } }, error: null })
  mocks.createClient.mockResolvedValue({ auth: { getUser: mocks.getUser }, from: mocks.from, rpc: mocks.rpc })
  mocks.createServiceClient.mockReturnValue({ storage: { from: () => ({ info: mocks.info, download: mocks.download }) }, from: mocks.from, rpc: mocks.rpc })
  selection()
  vi.spyOn(console, 'info').mockImplementation(() => undefined)
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
})
afterEach(() => {
  expect(mocks.from).not.toHaveBeenCalled()
  expect(mocks.rpc).not.toHaveBeenCalled()
  expect(mocks.generate).not.toHaveBeenCalled()
  expect(mocks.refund).not.toHaveBeenCalled()
  const logs = JSON.stringify([vi.mocked(console.info).mock.calls, vi.mocked(console.warn).mock.calls, vi.mocked(console.error).mock.calls])
  for (const secret of ['PRIVATE_', USER, ORIGIN, '/uploads/', 'base64']) expect(logs).not.toContain(secret)
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

describe('POST /api/ai-videos/configure', () => {
  it.each([undefined, { width: 1920, height: 1080 }, { width: 1280, height: 720 }])('rejects Seedance-only video configuration with unverified dimensions %j before storage or routing', async dimensions => {
    for (const key of ['DASHSCOPE_API_KEY', 'GEMINI_API_KEY', 'KLING_API_KEY']) vi.stubEnv(key, '')
    const response = await POST(request({ ...body, references: [{ ...ref('video'), durationSec: 5, ...dimensions }] }))
    expect(response.status).toBe(400)
    expect((await response.json()).error).toMatch(/manually|references/)
    expect(mocks.createServiceClient).not.toHaveBeenCalled()
    expect(mocks.vision).not.toHaveBeenCalled()
  })

  it('routes a 1080p clip only to offered non-Seedance capabilities and retains advisory context', async () => {
    object(ftyp(), 'video/mp4')
    selection('gemini-omni-flash', 'edit_video', [{ referenceIndex: 0, use: 'edit_video' }])
    const response = await POST(request({ ...body, references: [{ ...ref('video'), durationSec: 5, width: 1920, height: 1080 }] }))
    expect(response.status).toBe(200)
    expect((await response.json()).plan).toMatchObject({ model: 'gemini-omni-flash', operation: 'edit_video' })
    const context = JSON.parse(mocks.vision.mock.calls[0][2])
    expect(context.capabilities.some((card: { model: string }) => card.model.startsWith('seedance-'))).toBe(false)
    expect(context.references).toEqual([{ index: 0, type: 'video', advisoryDurationSec: 5, advisoryWidth: 1920, advisoryHeight: 1080 }])
  })

  it.each(['', 'false', 'TRUE'])('returns 404 without auth or body reads when the flag is %j', async flag => {
    vi.stubEnv('AI_VIDEO_AUTO_ROUTER_ENABLED', flag)
    const req = request('{')
    expect((await POST(req)).status).toBe(404)
    expect(req.bodyUsed).toBe(false)
    expect(mocks.createClient).not.toHaveBeenCalled()
    expect(mocks.createServiceClient).not.toHaveBeenCalled()
    expect(mocks.vision).not.toHaveBeenCalled()
  })

  it('authenticates before reading the body or accessing storage', async () => {
    mocks.getUser.mockResolvedValue({ data: { user: null }, error: null })
    const req = request('{')
    expect((await POST(req)).status).toBe(401)
    expect(req.bodyUsed).toBe(false)
    expect(mocks.createServiceClient).not.toHaveBeenCalled()
  })

  it.each([
    '{', { ...body, prompt: ' ' }, { ...body, prompt: 'x'.repeat(5_001) },
    { ...body, availability: { google: true } }, { ...body, model: 'seedance-2-0' },
    { ...body, references: [{ ...ref('image'), mimeType: 'image/png' }] },
    { ...body, references: [ref('image'), ref('image')] },
  ])('rejects malformed or non-strict requests before storage: %#', async payload => {
    expect((await POST(request(payload))).status).toBe(400)
    expect(mocks.createServiceClient).not.toHaveBeenCalled()
    expect(mocks.vision).not.toHaveBeenCalled()
  })

  it.each([undefined, '1'])('bounds chunked input without trusting Content-Length %j', async contentLength => {
    const cancel = vi.fn()
    let reads = 0
    const req = request(body)
    Object.defineProperty(req, 'body', { value: new ReadableStream<Uint8Array>({
      pull(controller) { reads++; controller.enqueue(new Uint8Array(600_000)) }, cancel,
    }, { highWaterMark: 0 }) })
    if (contentLength) req.headers.set('content-length', contentLength)
    const json = vi.spyOn(req, 'json')
    expect((await POST(req)).status).toBe(413)
    expect(reads).toBe(4)
    expect(cancel).toHaveBeenCalledOnce()
    expect(json).not.toHaveBeenCalled()
    expect(mocks.createServiceClient).not.toHaveBeenCalled()
  })

  it('counts UTF-8 bytes and accepts a valid body exactly at the byte ceiling', async () => {
    const serialized = JSON.stringify(body)
    expect((await POST(request(serialized + ' '.repeat(2_000_000 - Buffer.byteLength(serialized))))).status).toBe(200)
    expect((await POST(request(JSON.stringify({ ...body, padding: 'é'.repeat(1_000_000) })))).status).toBe(413)
  })

  it.each([['image', 10], ['video', 4], ['audio', 4]] as const)('rejects %s count overflow before storage', async (type, count) => {
    expect((await POST(request({ ...body, references: Array.from({ length: count }, (_, i) => ref(type, i)) }))).status).toBe(400)
    expect(mocks.createServiceClient).not.toHaveBeenCalled()
  })

  it('rejects a thirteenth reference even when per-type limits are satisfied', async () => {
    const references = Array.from({ length: 13 }, (_, i) => ref(i < 7 ? 'image' : i < 10 ? 'video' : 'audio', i))
    expect((await POST(request({ ...body, references }))).status).toBe(400)
    expect(mocks.createServiceClient).not.toHaveBeenCalled()
  })

  it.each([[9, 0, 3]])('accepts the %i image / %i video / %i audio boundary', async (images, videos, audios) => {
    const references = Array.from({ length: images + videos + audios }, (_, i) => ({ ...ref(i < images ? 'image' : i < images + videos ? 'video' : 'audio', i), durationSec: 5 }))
    const bytes = { image: await png(), video: ftyp(), audio: Buffer.from('audio') }
    const mime = { image: 'image/png', video: 'video/mp4', audio: 'audio/wav' }
    mocks.info.mockImplementation(async (path: string) => {
      const type = references[Number(path.split('/').at(-1))].type
      return { data: { name: path, bucketId: 'ai_videos', size: bytes[type].length, contentType: mime[type] }, error: null }
    })
    mocks.download.mockImplementation((path: string) => ({ asStream: async () => ({
      data: new ReadableStream<Uint8Array>({ start(controller) { controller.enqueue(bytes[references[Number(path.split('/').at(-1))].type]); controller.close() } }), error: null,
    }) }))
    selection('seedance-2-0', 'reference_guided', references.map((reference, referenceIndex) => ({ referenceIndex,
      use: reference.type === 'image' ? 'visual_reference' : reference.type === 'video' ? 'reference_video' : 'audio_reference',
    })))
    const response = await POST(request({ ...body, references }))
    expect(response.status).toBe(200)
    expect((await response.json()).plan.referenceUses).toHaveLength(12)
    expect(mocks.info).toHaveBeenCalledTimes(12)
    expect(mocks.download).toHaveBeenCalledTimes(images + videos)
    expect(mocks.vision).toHaveBeenCalledOnce()
  })

  it.each([
    `${ORIGIN}/storage/v1/object/public/ai_videos/victim/uploads/x`,
    `${ORIGIN}/storage/v1/object/public/ai_videos/${USER}/uploads/%252e%252e/victim`,
    `https://foreign.test/storage/v1/object/public/ai_videos/${USER}/uploads/x`,
  ])('validates the entire owner namespace before storage: %s', async url => {
    expect((await POST(request({ ...body, references: [ref('image'), { ...ref('image', 2), url }] }))).status).toBe(403)
    expect(mocks.createServiceClient).not.toHaveBeenCalled()
    expect(mocks.info).not.toHaveBeenCalled()
    expect(mocks.vision).not.toHaveBeenCalled()
  })

  it('enforces ten configurations per user per minute and returns Retry-After', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(1_000)
    for (let i = 0; i < 10; i++) expect((await POST(request(body))).status).toBe(200)
    const limited = await POST(request(body))
    expect(limited.status).toBe(429)
    expect(limited.headers.get('Retry-After')).toBe('60')
    expect(mocks.vision).toHaveBeenCalledTimes(10)
    mocks.getUser.mockResolvedValueOnce({ data: { user: { id: 'another-user' } }, error: null })
    expect((await POST(request(body))).status).toBe(200)
    vi.mocked(Date.now).mockReturnValue(61_000)
    expect((await POST(request(body))).status).toBe(200)
  })

  it('uses shared live availability and filters models by the per-model prompt cap', async () => {
    const availability = vi.spyOn(planPolicy, 'getAutoVideoModelAvailability')
    mocks.accounts.mockReturnValue(0)
    vi.stubEnv('GEMINI_API_KEY', '')
    vi.stubEnv('DASHSCOPE_API_KEY', '')
    selection('kling-3-0')
    expect((await POST(request(body))).status).toBe(200)
    expect(availability).toHaveBeenCalledOnce()
    const cards = JSON.parse(mocks.vision.mock.calls[0][2]).capabilities
    expect(cards.map((card: { model: string }) => card.model)).toEqual(expect.arrayContaining(['kling-3-0']))
    expect(cards.every((card: { model: string }) => card.model.startsWith('kling-'))).toBe(true)
    mocks.vision.mockClear()
    const tooLongForKling = await POST(request({ ...body, prompt: 'x'.repeat(5_000) }))
    expect(tooLongForKling.status).toBe(400)
    expect(mocks.vision).not.toHaveBeenCalled()
    mocks.accounts.mockReturnValue(1)
    selection()
    expect((await POST(request({ ...body, prompt: 'x'.repeat(5_000) }))).status).toBe(200)
  })

  it('rejects unavailable or incompatible complete reference sets before the router', async () => {
    mocks.accounts.mockReturnValue(0)
    for (const key of ['DASHSCOPE_API_KEY', 'GEMINI_API_KEY']) vi.stubEnv(key, '')
    const response = await POST(request({ ...body, references: [ref('audio')] }))
    expect(response.status).toBe(400)
    expect(await response.json()).toHaveProperty('error', expect.stringMatching(/manual|references/i))
    expect(mocks.vision).not.toHaveBeenCalled()
  })

  it.each(['missing', 'wrong_name', 'wrong_mime', 'oversized', 'bad_signature', 'download_failed'])('rejects %s storage evidence without fallback', async failure => {
    object(ftyp(), 'video/mp4')
    if (failure === 'missing') mocks.info.mockResolvedValue({ data: null, error: new Error('PRIVATE_STORAGE_CANARY') })
    if (failure === 'wrong_name') mocks.info.mockResolvedValue({ data: { name: 'victim/uploads/x', bucketId: 'ai_videos', size: 20, contentType: 'video/mp4' }, error: null })
    if (failure === 'wrong_mime' || failure === 'oversized') mocks.info.mockResolvedValue({ data: { name: `${USER}/uploads/1`, bucketId: 'ai_videos', size: failure === 'oversized' ? 100_000_000 : 20, contentType: failure === 'oversized' ? 'video/mp4' : 'audio/wav' }, error: null })
    if (failure === 'bad_signature') object(Buffer.from('not a video'), 'video/mp4')
    if (failure === 'download_failed') mocks.download.mockImplementation(() => ({ asStream: async () => { throw new Error('PRIVATE_DOWNLOAD_CANARY') } }))
    const fallback = vi.spyOn(planPolicy, 'deterministicAutoVideoPlan')
    const response = await POST(request({ ...body, references: [ref('video')] }))
    expect(response.status).toBe(400)
    expect(await response.json()).toHaveProperty('error')
    expect(mocks.vision).not.toHaveBeenCalled()
    expect(fallback).not.toHaveBeenCalled()
  })

  it('rejects corrupt stored image bytes and unknown preparation failures without fallback', async () => {
    object(Buffer.from('corrupt image'))
    const fallback = vi.spyOn(planPolicy, 'deterministicAutoVideoPlan')
    expect((await POST(request({ ...body, references: [ref('image')] }))).status).toBe(400)
    vi.spyOn(mediaPreparation, 'prepareAutoVideoRouterMedia').mockRejectedValueOnce(new Error('PRIVATE_ERROR_CANARY'))
    expect((await POST(request({ ...body, references: [ref('image')] }))).status).toBe(400)
    expect(fallback).not.toHaveBeenCalled()
    expect(mocks.vision).not.toHaveBeenCalled()
  })

  it('rejects per-thumbnail and aggregate encoded budgets before storage', async () => {
    for (const references of [
      [{ ...ref('video'), routerThumbnail: 'a'.repeat(512_001) }],
      [1, 2, 3].map(i => ({ ...ref('video', i), routerThumbnail: `data:image/png;base64,${'A'.repeat(180_000)}` })),
    ]) expect((await POST(request({ ...body, references }))).status).toBe(400)
    expect(mocks.info).not.toHaveBeenCalled()
  })

  it('rejects decoded thumbnail dimensions, MIME mismatch, and non-video bindings', async () => {
    object(ftyp(), 'video/mp4')
    for (const reference of [
      { ...ref('video'), routerThumbnail: `data:image/png;base64,${(await png(513)).toString('base64')}` },
      { ...ref('video'), routerThumbnail: `data:image/jpeg;base64,${(await png()).toString('base64')}` },
      { ...ref('audio'), routerThumbnail: `data:image/png;base64,${(await png()).toString('base64')}` },
    ]) expect((await POST(request({ ...body, references: [reference] }))).status).toBe(400)
    expect(mocks.vision).not.toHaveBeenCalled()
  })

  it('verifies objects and supplies reencoded media in input order to exactly one router call', async () => {
    const imageBytes = await png(10)
    const references = [
      { ...ref('video', 2), durationSec: 5, width: 1920, height: 1080, routerThumbnail: `data:image/png;base64,${(await png(30)).toString('base64')}` },
      ref('image', 1),
    ]
    mocks.info.mockImplementation(async (path: string) => ({ data: {
      name: path, bucketId: 'ai_videos', size: path.endsWith('/2') ? 20 : imageBytes.length,
      contentType: path.endsWith('/2') ? 'video/mp4' : 'image/png',
    }, error: null }))
    mocks.download.mockImplementation((path: string) => ({ asStream: async () => ({
      data: new ReadableStream<Uint8Array>({ start(controller) { controller.enqueue(path.endsWith('/2') ? ftyp() : imageBytes); controller.close() } }), error: null,
    }) }))
    selection('kling-3-0-motion', 'motion_transfer', [{ referenceIndex: 0, use: 'motion_video' }, { referenceIndex: 1, use: 'appearance_image' }])
    const response = await POST(request({ ...body, prompt: '  PRIVATE_PROMPT_CANARY  ', references }))
    expect(response.status).toBe(200)
    expect((await response.json()).plan).toMatchObject({ source: 'ai', model: 'kling-3-0-motion', quantity: 1 })
    expect(mocks.info.mock.calls).toEqual([[`${USER}/uploads/2`], [`${USER}/uploads/1`]])
    expect(mocks.vision).toHaveBeenCalledOnce()
    const media = mocks.vision.mock.calls[0][1] as Array<{ base64: string }>
    expect(await Promise.all(media.map(async item => (await sharp(Buffer.from(item.base64, 'base64')).metadata()).width))).toEqual([30, 10])
    expect(JSON.parse(mocks.vision.mock.calls[0][2]).prompt).toBe('PRIVATE_PROMPT_CANARY')
  })

  it('uses a warned deterministic fallback after a verified router failure', async () => {
    object(await png())
    mocks.vision.mockRejectedValue(new Error('PRIVATE_ROUTER_FAILURE'))
    const response = await POST(request({ ...body, references: [ref('image')] }))
    expect(response.status).toBe(200)
    const { plan } = await response.json()
    expect(plan).toMatchObject({ source: 'deterministic', operation: 'reference_guided', quantity: 1 })
    expect(plan.warnings.join(' ')).toMatch(/fallback/i)
    expect(mocks.info).toHaveBeenCalledOnce()
    expect(mocks.download).toHaveBeenCalledOnce()
    expect(mocks.vision).toHaveBeenCalledOnce()
  })

  it('permits warned fallback when analysis fails after every media object was verified', async () => {
    object(await png())
    vi.spyOn(imagePreparation, 'createAutoReferenceThumbnail').mockRejectedValueOnce(new Error('PRIVATE_ANALYSIS_FAILURE'))
    const response = await POST(request({ ...body, references: [ref('image')] }))
    expect(response.status).toBe(200)
    const { plan } = await response.json()
    expect(plan).toMatchObject({ source: 'deterministic', operation: 'reference_guided' })
    expect(plan.warnings.join(' ')).toMatch(/analy|fallback/i)
    expect(mocks.info).toHaveBeenCalledOnce()
    expect(mocks.download).toHaveBeenCalledOnce()
    expect(mocks.vision).not.toHaveBeenCalled()
  })

  it('returns a clear 4xx when the router fails and no conservative mapping exists', async () => {
    object(ftyp(), 'video/mp4')
    mocks.accounts.mockReturnValue(0)
    vi.stubEnv('DASHSCOPE_API_KEY', '')
    vi.stubEnv('KLING_API_KEY', '')
    mocks.vision.mockRejectedValue(new Error('PRIVATE_ROUTER_FAILURE'))
    const response = await POST(request({ ...body, references: [ref('video')] }))
    expect(response.status).toBe(400)
    expect((await response.json()).error).toMatch(/manual|references/i)
    expect(mocks.vision).toHaveBeenCalledOnce()
  })

  it('logs only safe enums, counts, timing, and token usage', async () => {
    object(await png())
    selection('seedance-2-0', 'reference_guided', [{ referenceIndex: 0, use: 'visual_reference' }])
    expect((await POST(request({ ...body, references: [ref('image')] }))).status).toBe(200)
    const logs = JSON.stringify([vi.mocked(console.info).mock.calls, vi.mocked(console.warn).mock.calls, vi.mocked(console.error).mock.calls])
    for (const secret of ['PRIVATE_', USER, ORIGIN, '/uploads/', 'base64']) expect(logs).not.toContain(secret)
    expect(console.info).toHaveBeenCalledWith('[ai-video-auto-configure]', expect.objectContaining({ outcome: 'configured', source: 'ai', imageCount: 1, videoCount: 0, audioCount: 0, durationMs: expect.any(Number) }))
  })
})
