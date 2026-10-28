import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  FalKlingApiError,
  attachKlingExecutionMetadata,
  buildFalKlingInput,
  cancelFalKlingJob,
  classifyFalFailure,
  falCallbackUrlForRow,
  falKlingEndpointFromStored,
  falRowTokenValid,
  parseIsoMediaDuration,
  parseFalWebhook,
  pollFalKlingJob,
  readFalQueuePhase,
  resolveFalKlingEndpoint,
  submitFalKlingJob,
  submitFalQueueInput,
  validateFalKlingImageAspectRatios,
} from '@/lib/ai/fal-kling-video-provider'
import sharp from 'sharp'
import type { KlingSubmitOptions } from '@/lib/ai/kling-video-provider'

const baseOptions: KlingSubmitOptions = {
  duration: 5,
  resolution: '720p',
  aspectRatio: '9:16',
  generateAudio: false,
}

afterEach(() => {
  vi.unstubAllGlobals()
  delete process.env.FAL_KEY
})

describe('FAL Kling endpoint routing', () => {
  it('attaches Fal transport after the normalizer options, which have no execution metadata', () => {
    expect(attachKlingExecutionMetadata({ duration: 5, resolution: '720p', generateAudio: false }, 'kling-3-0', true)).toEqual({
      duration: 5,
      resolution: '720p',
      generateAudio: false,
      transport: 'fal',
      falEndpointId: 'fal-ai/kling-video/v3/standard/text-to-video',
    })
    expect(attachKlingExecutionMetadata({ duration: 5, resolution: '720p' }, 'kling-3-0', false).transport).toBe('direct')
  })

  it.each([
    ['kling-3-0', baseOptions, 'fal-ai/kling-video/v3/standard/text-to-video'],
    ['kling-3-0', { ...baseOptions, resolution: '1080p', firstFrameUrl: 'https://example.com/start.png' }, 'fal-ai/kling-video/v3/pro/image-to-video'],
    ['kling-3-0', { ...baseOptions, resolution: '4k' }, 'fal-ai/kling-video/v3/4k/text-to-video'],
    ['kling-3-0', { ...baseOptions, resolution: '4k', firstFrameUrl: 'https://example.com/start.png' }, 'fal-ai/kling-video/v3/4k/image-to-video'],
    ['kling-3-0-turbo', { ...baseOptions, resolution: '1080p' }, 'fal-ai/kling-video/v3/turbo/pro/text-to-video'],
    ['kling-3-0-turbo', { ...baseOptions, firstFrameUrl: 'https://example.com/start.png' }, 'fal-ai/kling-video/v3/turbo/standard/image-to-video'],
    ['kling-3-0-turbo', { ...baseOptions, resolution: '1080p', firstFrameUrl: 'https://example.com/start.png' }, 'fal-ai/kling-video/v3/turbo/pro/image-to-video'],
    ['kling-3-0-omni', baseOptions, 'fal-ai/kling-video/o3/standard/reference-to-video'],
    ['kling-3-0-omni', { ...baseOptions, resolution: '4k' }, 'fal-ai/kling-video/o3/4k/reference-to-video'],
    ['kling-3-0-motion', { ...baseOptions, motionControl: true }, 'fal-ai/kling-video/v3/standard/motion-control'],
  ])('maps %s to %s', (slug, options, expected) => {
    expect(resolveFalKlingEndpoint(slug, options)).toBe(expected)
  })

  it('rejects a Turbo last frame or reference image instead of dropping it', () => {
    expect(() => resolveFalKlingEndpoint('kling-3-0-turbo', { ...baseOptions, lastFrameUrl: 'https://example.com/end.png' }))
      .toThrow(FalKlingApiError)
    expect(() => resolveFalKlingEndpoint('kling-3-0-turbo', { ...baseOptions, referenceImageUrls: ['https://example.com/ref.png'] }))
      .toThrow(FalKlingApiError)
  })

  it('sends Turbo first frame as image_url', () => {
    const input = buildFalKlingInput(
      'fal-ai/kling-video/v3/turbo/standard/image-to-video',
      'Drift',
      { ...baseOptions, firstFrameUrl: 'https://example.com/start.png' },
    )
    expect(input.image_url).toBe('https://example.com/start.png')
    expect(input.start_image_url).toBeUndefined()
    expect(input.aspect_ratio).toBeUndefined()
    expect(input.generate_audio).toBeUndefined()
    expect(input.duration).toBe('5')
  })

  it('rejects 4K on Turbo and Motion instead of mapping onto a 720p FAL path', () => {
    expect(() => resolveFalKlingEndpoint('kling-3-0-turbo', { ...baseOptions, resolution: '4k' }))
      .toThrow(FalKlingApiError)
    expect(() => resolveFalKlingEndpoint('kling-3-0-motion', { ...baseOptions, resolution: '4k', motionControl: true }))
      .toThrow(FalKlingApiError)
  })

  it('rejects corrupted persisted endpoint IDs', () => {
    expect(() => falKlingEndpointFromStored({ falEndpointId: 'fal-ai/kling-video/not-supported' }))
      .toThrow(FalKlingApiError)
  })
})

describe('FAL Kling request bodies', () => {
  it('uses the native negative_prompt field for regular V3', () => {
    expect(buildFalKlingInput('fal-ai/kling-video/v3/standard/text-to-video', 'Cat', baseOptions, 'blur')).toEqual({
      prompt: 'Cat',
      negative_prompt: 'blur',
      duration: '5',
      aspect_ratio: '9:16',
      generate_audio: false,
      shot_type: 'customize',
    })
  })

  it('maps motion control fields without unsupported duration or ratio fields', () => {
    const input = buildFalKlingInput(
      'fal-ai/kling-video/v3/pro/motion-control',
      'Follow the motion',
      {
        ...baseOptions,
        resolution: '1080p',
        motionControl: true,
        motionImageUrl: 'https://example.com/person.png',
        motionVideoUrl: 'https://example.com/motion.mp4',
        characterOrientation: 'video',
        generateAudio: true,
      },
    )
    expect(input).toEqual({
      image_url: 'https://example.com/person.png',
      video_url: 'https://example.com/motion.mp4',
      character_orientation: 'video',
      prompt: 'Follow the motion',
      keep_original_sound: true,
    })
  })
})

describe('FAL Kling reference validation', () => {
  it('reads server-downloaded MP4 movie-header duration without invoking ffmpeg', () => {
    const bytes = new Uint8Array(32)
    bytes.set([0x6d, 0x76, 0x68, 0x64], 4)
    const view = new DataView(bytes.buffer)
    view.setUint32(20, 1_000)
    view.setUint32(24, 5_250)
    expect(parseIsoMediaDuration(bytes)).toBe(5.25)
  })

  it('rejects image ratios outside FAL limits before submission', async () => {
    const bytes = await sharp({ create: { width: 100, height: 300, channels: 3, background: 'white' } }).jpeg().toBuffer()
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(new Uint8Array(bytes), { status: 200 })))
    await expect(validateFalKlingImageAspectRatios(['https://example.com/tall.jpg']))
      .resolves.toContain('between 0.4 and 2.5')
  })

  it('accepts image ratios inside FAL limits', async () => {
    const bytes = await sharp({ create: { width: 1600, height: 900, channels: 3, background: 'white' } }).jpeg().toBuffer()
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(new Uint8Array(bytes), { status: 200 })))
    await expect(validateFalKlingImageAspectRatios(['https://example.com/wide.jpg'])).resolves.toBeNull()
  })
})

describe('FAL queue lifecycle', () => {
  it('submits to the stored endpoint and returns request_id', async () => {
    process.env.FAL_KEY = 'test-key'
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ request_id: 'fal-request-1' }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    await expect(submitFalKlingJob({
      endpointId: 'fal-ai/kling-video/v3/standard/text-to-video',
      prompt: 'Cat',
      options: baseOptions,
      webhookUrl: 'https://example.com/api/webhook/fal-kling-video',
    })).resolves.toBe('fal-request-1')

    const [url, init] = fetchMock.mock.calls[0]
    expect(String(url)).toContain('fal_webhook=')
    expect(init.headers.Authorization).toBe('Key test-key')
  })

  it('treats a missing FAL key as config and does not send a request', async () => {
    delete process.env.FAL_KEY
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    await expect(submitFalQueueInput('fal-ai/birefnet/v2', { image_url: 'https://example.com/a.png' }))
      .rejects.toMatchObject({ failureClass: 'config', message: expect.stringContaining('FAL_KEY') })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('marks a transport failure indeterminate so callers cannot blindly resubmit', async () => {
    process.env.FAL_KEY = 'test-key'
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('socket closed')))
    await expect(submitFalKlingJob({
      endpointId: 'fal-ai/kling-video/v3/standard/text-to-video',
      prompt: 'Cat',
      options: baseOptions,
    })).rejects.toMatchObject({ failureClass: 'indeterminate' })
  })

  it('fetches the result after the queue reaches COMPLETED', async () => {
    process.env.FAL_KEY = 'test-key'
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ status: 'COMPLETED' }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ video: { url: 'https://example.com/video.mp4' } }), { status: 200 })))
    await expect(pollFalKlingJob('fal-ai/kling-video/v3/standard/text-to-video', 'request-1'))
      .resolves.toMatchObject({ status: 'succeeded', videoUrl: 'https://example.com/video.mp4' })
    const fetchMock = vi.mocked(fetch)
    expect(fetchMock.mock.calls[0][0]).toBe('https://queue.fal.run/fal-ai/kling-video/requests/request-1/status')
    expect(fetchMock.mock.calls[1][0]).toBe('https://queue.fal.run/fal-ai/kling-video/requests/request-1')
  })

  it('cancels when FAL returns 202 CANCELLATION_REQUESTED', async () => {
    process.env.FAL_KEY = 'test-key'
    const fetchMock = vi.fn().mockResolvedValue(new Response(
      JSON.stringify({ status: 'CANCELLATION_REQUESTED' }),
      { status: 202 },
    ))
    vi.stubGlobal('fetch', fetchMock)
    await expect(cancelFalKlingJob('request-1')).resolves.toBe('cancelled')
    expect(fetchMock).toHaveBeenCalledWith(
      'https://queue.fal.run/fal-ai/kling-video/requests/request-1/cancel',
      expect.objectContaining({ method: 'PUT' }),
    )
  })

  it('treats 400 ALREADY_COMPLETED as already-terminal', async () => {
    process.env.FAL_KEY = 'test-key'
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(
      JSON.stringify({ status: 'ALREADY_COMPLETED' }),
      { status: 400 },
    )))
    await expect(cancelFalKlingJob('request-1')).resolves.toBe('already-terminal')
  })

  it.each([
    [404, { status: 'NOT_FOUND' }],
    [409, {}],
  ])('treats HTTP %s cancel as already-terminal', async (status, body) => {
    process.env.FAL_KEY = 'test-key'
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status })))
    await expect(cancelFalKlingJob('request-1')).resolves.toBe('already-terminal')
  })

  it('reads the queue phase without downloading the video', async () => {
    process.env.FAL_KEY = 'test-key'
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ status: 'IN_QUEUE' }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ status: 'IN_PROGRESS' }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ status: 'COMPLETED' }), { status: 200 }))
      .mockResolvedValueOnce(new Response('', { status: 404 }))
    vi.stubGlobal('fetch', fetchMock)
    await expect(readFalQueuePhase('request-1')).resolves.toBe('queued')
    await expect(readFalQueuePhase('request-1')).resolves.toBe('running')
    await expect(readFalQueuePhase('request-1')).resolves.toBe('done')
    await expect(readFalQueuePhase('request-1')).resolves.toBe('missing')
    expect(fetchMock).toHaveBeenCalledTimes(4)
    expect(String(fetchMock.mock.calls[0][0])).toContain('/status')
    expect(String(fetchMock.mock.calls[0][0])).not.toMatch(/\/requests\/request-1$/)
  })

  it('throws on an unexpected cancel 400 so DELETE can fail closed', async () => {
    process.env.FAL_KEY = 'test-key'
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(
      JSON.stringify({ status: 'INVALID_REQUEST' }),
      { status: 400 },
    )))
    await expect(cancelFalKlingJob('request-1')).rejects.toMatchObject({
      name: 'FalKlingApiError',
      httpStatus: 400,
    })
  })

  it('fails from a COMPLETED status-payload error without fetching the result', async () => {
    process.env.FAL_KEY = 'test-key'
    const fetchMock = vi.fn().mockResolvedValueOnce(new Response(
      JSON.stringify({
        status: 'COMPLETED',
        error: 'content policy violation',
        error_type: 'content_policy_violation',
      }),
      { status: 200 },
    ))
    vi.stubGlobal('fetch', fetchMock)
    await expect(pollFalKlingJob('fal-ai/kling-video/v3/standard/text-to-video', 'request-1'))
      .resolves.toMatchObject({ status: 'failed', failureClass: 'moderation' })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('classifies a COMPLETED busy error as retryable so callers hold the charge', async () => {
    process.env.FAL_KEY = 'test-key'
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(new Response(
      JSON.stringify({ status: 'COMPLETED', error: 'Too many requests' }),
      { status: 200 },
    )))
    await expect(pollFalKlingJob('fal-ai/kling-video/v3/standard/text-to-video', 'request-1'))
      .resolves.toMatchObject({ status: 'failed', failureClass: 'retryable', errorMessage: 'Too many requests' })
  })
})

describe('FAL webhook address per row (ENG-1386)', () => {
  const ROW = '123e4567-e89b-12d3-a456-426614174000'
  const BASE = 'https://app.example/api/webhook/fal-kling-video'

  it('adds the row and a token only the FAL key can sign', () => {
    process.env.FAL_KEY = 'key-a'
    const url = new URL(falCallbackUrlForRow(BASE, ROW)!)
    expect(url.origin + url.pathname).toBe(BASE)
    expect(url.searchParams.get('row')).toBe(ROW)
    const token = url.searchParams.get('token')!
    expect(falRowTokenValid(ROW, token)).toBe(true)
    expect(falRowTokenValid('00000000-0000-4000-8000-000000000000', token)).toBe(false)
    expect(falRowTokenValid(ROW, 'short')).toBe(false)
    process.env.FAL_KEY = 'key-b'
    expect(falRowTokenValid(ROW, token)).toBe(false)
  })

  it('keeps the plain address when there is no address or no key to sign with', () => {
    expect(falCallbackUrlForRow(undefined, ROW)).toBeUndefined()
    expect(falCallbackUrlForRow(BASE, ROW)).toBe(BASE)
    expect(falRowTokenValid(ROW, 'anything')).toBe(false)
  })
})

describe('FAL webhook parsing', () => {
  it('parses successful and failed terminal callbacks', () => {
    expect(parseFalWebhook({ request_id: 'a', status: 'OK', payload: { video: { url: 'https://example.com/a.mp4' } } }))
      .toEqual({ taskId: 'a', state: { status: 'succeeded', videoUrl: 'https://example.com/a.mp4' } })
    expect(parseFalWebhook({ request_id: 'b', status: 'ERROR', payload: { error: 'content policy violation' } })?.state)
      .toMatchObject({ status: 'failed', failureClass: 'moderation' })
    expect(parseFalWebhook({ request_id: 'c', status: 'ERROR', payload: { error: 'Too many requests' } })?.state)
      .toMatchObject({ status: 'failed', failureClass: 'retryable' })
  })
})

describe('classifyFalFailure', () => {
  it('keeps HTTP 429/5xx and busy messages retryable instead of treating them as config', () => {
    expect(classifyFalFailure(429, 'rate limited')).toBe('retryable')
    expect(classifyFalFailure(200, 'Too many requests')).toBe('retryable')
    expect(classifyFalFailure(200, 'parallel task over resource pack limit')).toBe('retryable')
    expect(classifyFalFailure(422, 'invalid aspect ratio')).toBe('config')
  })
})
