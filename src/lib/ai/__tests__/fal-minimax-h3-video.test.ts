import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  buildMinimaxH3Input,
  attachMinimaxH3ExecutionMetadata,
  minimaxH3OptionsFromStored,
  resolveMinimaxH3Endpoint,
  submitFalMinimaxH3Job,
  type MinimaxH3Reference,
  type MinimaxH3SubmitOptions,
} from '@/lib/ai/fal-minimax-h3-video'
import {
  FalKlingApiError,
  cancelFalKlingJob,
  falKlingEndpointFromStored,
  falQueueIdForEndpoint,
  pollFalKlingJob,
} from '@/lib/ai/fal-kling-video-provider'

const frame = (role: 'first_frame' | 'last_frame', url: string): MinimaxH3Reference => ({ type: 'image', role, url })
const options = (references: MinimaxH3Reference[] = []): MinimaxH3SubmitOptions => ({
  duration: 5, resolution: '768p', ratio: '16:9', promptExpansionMode: 'disabled', references,
})

afterEach(() => {
  vi.unstubAllGlobals()
  delete process.env.FAL_KEY
})

describe('MiniMax H3 endpoint routing', () => {
  it('sends the H3 Max block to text-to-video with nothing attached', () => {
    expect(resolveMinimaxH3Endpoint('minimax-h3-max', [])).toBe('minimax/h3-max/text-to-video')
  })

  it('sends the H3 Max block to image-to-video once a first frame is attached', () => {
    expect(resolveMinimaxH3Endpoint('minimax-h3-max', [frame('first_frame', 'https://x/a.png')])).toBe('minimax/h3-max/image-to-video')
    expect(resolveMinimaxH3Endpoint('minimax-h3-max', [frame('first_frame', 'https://x/a.png'), frame('last_frame', 'https://x/b.png')]))
      .toBe('minimax/h3-max/image-to-video')
  })

  it('always sends the Reference block to reference-to-video', () => {
    expect(resolveMinimaxH3Endpoint('minimax-h3-max-reference', [])).toBe('minimax/h3-max/reference-to-video')
  })

  it('refuses a last frame without a first frame and unknown slugs', () => {
    expect(() => resolveMinimaxH3Endpoint('minimax-h3-max', [frame('last_frame', 'https://x/b.png')])).toThrow(FalKlingApiError)
    expect(() => resolveMinimaxH3Endpoint('minimax-h3-turbo', [])).toThrow(FalKlingApiError)
  })

  it('stamps fal transport and the endpoint on the stored row options', () => {
    const stored = attachMinimaxH3ExecutionMetadata({ duration: 5, references: [frame('first_frame', 'https://x/a.png')] }, 'minimax-h3-max')
    expect(stored).toMatchObject({ transport: 'fal', falEndpointId: 'minimax/h3-max/image-to-video' })
    expect(falKlingEndpointFromStored(stored)).toBe('minimax/h3-max/image-to-video')
  })
})

describe('MiniMax H3 request bodies', () => {
  it('builds a text-to-video body with the upper-case fal resolution and an explicit expansion mode', () => {
    expect(buildMinimaxH3Input('minimax/h3-max/text-to-video', ' A cat ', options())).toEqual({
      prompt: 'A cat',
      duration: 5,
      resolution: '768P',
      aspect_ratio: '16:9',
      enable_safety_checker: true,
      prompt_expansion_mode: 'disabled',
    })
  })

  it('folds a negative prompt into the prompt because H3 has no negative field', () => {
    const input = buildMinimaxH3Input('minimax/h3-max/text-to-video', 'A cat', options(), 'blurry')
    expect(input.prompt).toContain('blurry')
    expect(input).not.toHaveProperty('negative_prompt')
  })

  it('builds image-to-video with first and last frame and no aspect ratio', () => {
    const input = buildMinimaxH3Input(
      'minimax/h3-max/image-to-video',
      'Pan',
      { ...options([frame('first_frame', 'https://x/a.png'), frame('last_frame', 'https://x/b.png')]), resolution: '1080p' },
    )
    expect(input).toMatchObject({ image_url: 'https://x/a.png', end_image_url: 'https://x/b.png', resolution: '1080P' })
    expect(input).not.toHaveProperty('aspect_ratio')
  })

  it('builds reference-to-video from role-tagged references', () => {
    const input = buildMinimaxH3Input('minimax/h3-max/reference-to-video', 'Image 1 walks', options([
      { type: 'image', role: 'reference_image', url: 'https://x/i1.png' },
      { type: 'image', role: 'reference_image', url: 'https://x/i2.png' },
      { type: 'video', role: 'reference_video', url: 'https://x/v1.mp4' },
      { type: 'audio', role: 'reference_audio', url: 'https://x/a1.mp3' },
      frame('first_frame', 'https://x/start.png'),
    ]))
    expect(input).toMatchObject({
      reference_image_urls: ['https://x/i1.png', 'https://x/i2.png'],
      reference_video_urls: ['https://x/v1.mp4'],
      reference_audio_urls: ['https://x/a1.mp3'],
      image_url: 'https://x/start.png',
      prompt_expansion_mode: 'disabled',
    })
    expect(input).not.toHaveProperty('end_image_url')
  })

  it('rejects reference-to-video with nothing to reference and unsupported resolutions', () => {
    expect(() => buildMinimaxH3Input('minimax/h3-max/reference-to-video', 'x', options())).toThrow(FalKlingApiError)
    expect(() => buildMinimaxH3Input('minimax/h3-max/text-to-video', 'x', { ...options(), resolution: '4k' })).toThrow(FalKlingApiError)
  })

  it('maps stored row options back and drops malformed references', () => {
    expect(minimaxH3OptionsFromStored({
      duration: 8, resolution: '480p', ratio: '9:16', promptExpansionMode: 'quality',
      references: [{ type: 'image', role: 'first_frame', url: 'https://x/a.png' }, null, { type: 'image', role: 'nope', url: 'https://x/b.png' }, { type: 'image', role: 'first_frame' }],
    })).toEqual({
      duration: 8, resolution: '480p', ratio: '9:16', promptExpansionMode: 'quality',
      references: [{ type: 'image', role: 'first_frame', url: 'https://x/a.png' }],
    })
    expect(minimaxH3OptionsFromStored({ promptExpansionMode: 'fast' }).promptExpansionMode).toBe('disabled')
  })
})

describe('MiniMax H3 fal queue', () => {
  it('posts to the endpoint path with the webhook and the fal key', async () => {
    process.env.FAL_KEY = 'test-key'
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ request_id: 'h3-req-1' }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    await expect(submitFalMinimaxH3Job({
      endpointId: 'minimax/h3-max/text-to-video',
      prompt: 'A cat',
      options: options(),
      webhookUrl: 'https://example.com/api/webhook/fal-kling-video',
    })).resolves.toBe('h3-req-1')

    const [url, init] = fetchMock.mock.calls[0]
    expect(String(url)).toContain('https://queue.fal.run/minimax/h3-max/text-to-video?fal_webhook=')
    expect(init.headers.Authorization).toBe('Key test-key')
    expect(JSON.parse(init.body)).toMatchObject({ prompt: 'A cat', resolution: '768P' })
  })

  it('marks a transport failure indeterminate so callers hold the charge', async () => {
    process.env.FAL_KEY = 'test-key'
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('socket hang up')))
    await expect(submitFalMinimaxH3Job({ endpointId: 'minimax/h3-max/text-to-video', prompt: 'A cat', options: options() }))
      .rejects.toMatchObject({ failureClass: 'indeterminate' })
  })

  it('polls, cancels and reads results under the model-family queue id', async () => {
    process.env.FAL_KEY = 'test-key'
    expect(falQueueIdForEndpoint('minimax/h3-max/reference-to-video')).toBe('minimax/h3-max')
    expect(falQueueIdForEndpoint('fal-ai/kling-video/v3/pro/text-to-video')).toBe('fal-ai/kling-video')

    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ status: 'COMPLETED' }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ video: { url: 'https://example.com/v.mp4' } }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ status: 'CANCELLATION_REQUESTED' }), { status: 202 }))
    vi.stubGlobal('fetch', fetchMock)

    await expect(pollFalKlingJob('minimax/h3-max/text-to-video', 'req-1'))
      .resolves.toMatchObject({ status: 'succeeded', videoUrl: 'https://example.com/v.mp4' })
    expect(fetchMock.mock.calls[0][0]).toBe('https://queue.fal.run/minimax/h3-max/requests/req-1/status')
    expect(fetchMock.mock.calls[1][0]).toBe('https://queue.fal.run/minimax/h3-max/requests/req-1')

    await expect(cancelFalKlingJob('req-1', 'minimax/h3-max/text-to-video')).resolves.toBe('cancelled')
    expect(fetchMock.mock.calls[2][0]).toBe('https://queue.fal.run/minimax/h3-max/requests/req-1/cancel')
  })
})
