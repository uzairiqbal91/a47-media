import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  acceptTopazRequest,
  alreadyAtTarget,
  buildTopazCreateBody,
  createTopazQuote,
  readTopazStatus,
  TopazApiError,
  upscaleOutputSize,
  type UpscaleSource,
} from '@/lib/ai/topaz-video-upscale'

const source: UpscaleSource = {
  signedUrl: 'https://example.supabase.co/storage/v1/object/sign/ai_videos/u/uploads/a.mp4?token=t',
  container: 'mp4',
  sizeBytes: 12_000_000,
  durationSec: 10,
  frameRate: 30,
  width: 1280,
  height: 720,
  hasAudio: true,
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

beforeEach(() => {
  process.env.TOPAZ_API_KEY = 'test-key'
})
afterEach(() => {
  vi.unstubAllGlobals()
  delete process.env.TOPAZ_API_KEY
})

describe('output size', () => {
  it('makes the short side the target and keeps the shape', () => {
    expect(upscaleOutputSize(1280, 720, '1080p')).toEqual({ width: 1920, height: 1080 })
    expect(upscaleOutputSize(1280, 720, '4k')).toEqual({ width: 3840, height: 2160 })
    expect(upscaleOutputSize(720, 1280, '4k')).toEqual({ width: 2160, height: 3840 })
    expect(upscaleOutputSize(1000, 1000, '1080p')).toEqual({ width: 1080, height: 1080 })
  })

  it('refuses a source already at the target', () => {
    expect(alreadyAtTarget(1920, 1080, '1080p')).toBe(true)
    expect(alreadyAtTarget(1920, 1080, '4k')).toBe(false)
    expect(alreadyAtTarget(1080, 1920, '1080p')).toBe(true)
  })
})

describe('buildTopazCreateBody', () => {
  it('sends the signed link as an external source, Proteus, H.264 and the source frame rate', () => {
    const body = JSON.parse(buildTopazCreateBody(source, '4k', 'https://app.test/api/webhook/topaz-upscale?token=s&id=x'))
    expect(body.source.external).toEqual({ provider: 's3', presignedUrl: source.signedUrl })
    expect(body.source.frameCount).toBe(300)
    expect(body.filters).toEqual([{ model: 'prob-4', auto: 'Auto' }])
    expect(body.output).toMatchObject({ resolution: { width: 3840, height: 2160 }, frameRate: 30, videoEncoder: 'H264', audioTransfer: 'Copy', audioCodec: 'AAC' })
    expect(body.notifications.webhookUrl).toContain('topaz-upscale')
  })

  it('sends no audio settings for a silent clip', () => {
    const body = JSON.parse(buildTopazCreateBody({ ...source, hasAudio: false }, '1080p'))
    expect(body.output.audioTransfer).toBe('None')
    expect(body.output.audioCodec).toBeUndefined()
    expect(body.notifications).toBeUndefined()
  })

  it('sends the chosen model with its settings, and Auto only for Proteus models', () => {
    const astra = JSON.parse(buildTopazCreateBody(source, '4k', null, { modelId: 'ast-2', settings: { creativity: 0.4, prompt: 'fabric' } }))
    expect(astra.filters).toEqual([{ model: 'ast-2', creativity: 0.4, prompt: 'fabric' }])
    const rhea = JSON.parse(buildTopazCreateBody(source, '4k', null, { modelId: 'rhea-1', settings: {} }))
    expect(rhea.filters).toEqual([{ model: 'rhea-1', auto: 'Auto' }])
  })

  it('drops the webhook rather than go over the 3,000-byte limit', () => {
    const long = { ...source, signedUrl: `https://x.test/${'a'.repeat(2600)}` }
    const body = JSON.parse(buildTopazCreateBody(long, '1080p', 'https://app.test/api/webhook/topaz-upscale?token=s&id=x'))
    expect(body.notifications).toBeUndefined()
  })
})

describe('createTopazQuote', () => {
  it('returns the request id and bills the lower bound', async () => {
    const fetchMock = vi.fn().mockResolvedValue(json({ requestId: 'req-1', estimates: { cost: [9, 10], time: [300, 320] } }))
    vi.stubGlobal('fetch', fetchMock)
    const quote = await createTopazQuote(source, '4k')
    expect(quote).toEqual({ requestId: 'req-1', credits: 9, creditRange: [9, 10], timeRange: [300, 320] })
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('https://api.topazlabs.com/video/')
    expect(init.method).toBe('POST')
    expect(init.headers['X-API-Key']).toBe('test-key')
  })

  it('marks a 400 rejected and a 503 retryable', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json({ message: 'bad', errorCode: 'INVALID_INPUT' }, 400)))
    await expect(createTopazQuote(source, '4k')).rejects.toMatchObject({ failureClass: 'rejected', errorCode: 'INVALID_INPUT' })
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json({ message: 'down' }, 503)))
    await expect(createTopazQuote(source, '4k')).rejects.toMatchObject({ failureClass: 'retryable' })
  })

  it('needs the key', async () => {
    delete process.env.TOPAZ_API_KEY
    vi.stubGlobal('fetch', vi.fn())
    await expect(createTopazQuote(source, '4k')).rejects.toMatchObject({ failureClass: 'config' })
  })
})

describe('acceptTopazRequest', () => {
  it('resolves on 202', async () => {
    const fetchMock = vi.fn().mockResolvedValue(json({ message: 'processing' }, 202))
    vi.stubGlobal('fetch', fetchMock)
    await expect(acceptTopazRequest('req-1')).resolves.toBeUndefined()
    expect(fetchMock.mock.calls[0][0]).toBe('https://api.topazlabs.com/video/req-1/accept')
    expect(fetchMock.mock.calls[0][1].method).toBe('PATCH')
  })

  it('treats a 402 as a clean no, and a 500 or a lost answer as unknown', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json({ errorCode: 'INSUFFICIENT_CREDITS' }, 402)))
    await expect(acceptTopazRequest('r')).rejects.toMatchObject({ failureClass: 'rejected' })
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json({}, 500)))
    await expect(acceptTopazRequest('r')).rejects.toMatchObject({ failureClass: 'indeterminate' })
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('socket hang up')))
    await expect(acceptTopazRequest('r')).rejects.toMatchObject({ failureClass: 'indeterminate' })
  })
})

describe('readTopazStatus', () => {
  it('reads the download link when complete', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json({ status: 'complete', progress: 100, download: { url: 'https://dl.test/out.mp4', expiresAt: 123 } })))
    await expect(readTopazStatus('r')).resolves.toMatchObject({ status: 'complete', downloadUrl: 'https://dl.test/out.mp4', downloadExpiresAt: 123 })
  })

  it('marks a 404 rejected so the caller can hold the job for a person', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json({ message: 'not found' }, 404)))
    const error = await readTopazStatus('r').catch((e) => e)
    expect(error).toBeInstanceOf(TopazApiError)
    expect(error.failureClass).toBe('rejected')
  })
})
