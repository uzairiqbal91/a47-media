import { afterEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { buildWanInput, cancelPendingWanJob, storeWanTaskUnlessCancelled } from '../dashscope-video-provider'

const OWN = (name: string) => `https://projectref.supabase.co/storage/v1/object/public/ai_videos/user-1/uploads/${name}`

describe('buildWanInput', () => {
  it('serializes I2V driving audio in media without input audio_url', () => {
    const input = buildWanInput('wan2.7-i2v', 'The presenter speaks', undefined, {
      media: [
        { type: 'first_frame', url: OWN('presenter.png'), name: 'presenter.png' },
        { type: 'driving_audio', url: OWN('line.wav'), name: 'line.wav', durationSec: 4 },
      ],
    })

    expect(input).toMatchObject({ media: [
      { type: 'first_frame', url: OWN('presenter.png'), name: 'presenter.png' },
      { type: 'driving_audio', url: OWN('line.wav'), name: 'line.wav', durationSec: 4 },
    ] })
    expect(input).not.toHaveProperty('audio_url')
  })

  it('serializes an I2V continuation clip as first_clip media', () => {
    expect(buildWanInput('wan2.7-i2v', 'Continue the motion', undefined, {
      media: [{ type: 'first_clip', url: OWN('clip.mp4'), name: 'clip.mp4', durationSec: 5 }],
    })).toMatchObject({ media: [{ type: 'first_clip', url: OWN('clip.mp4'), name: 'clip.mp4', durationSec: 5 }] })
  })

  it('serializes a legacy I2V imgUrl retry as first_frame media', () => {
    expect(buildWanInput('wan2.7-i2v', 'Animate the still', undefined, {
      imgUrl: OWN('legacy.png'),
    })).toMatchObject({ media: [{ type: 'first_frame', url: OWN('legacy.png'), name: 'input.jpg' }] })
  })

  // ENG-1743: the exact Wan 3.0 payloads proven live on wan3.0-video-prime.
  it.each([
    ['text only', 'wan3.0-t2v', { ratio: '16:9' }, {}],
    ['start frame', 'wan3.0-i2v', { imgUrl: OWN('start.png') }, {
      media: [{ type: 'first_frame', url: OWN('start.png'), name: 'input.jpg' }],
    }],
    ['start + last frame', 'wan3.0-i2v', { imgUrl: OWN('start.png'), lastFrameUrl: OWN('end.png') }, {
      media: [
        { type: 'first_frame', url: OWN('start.png'), name: 'input.jpg' },
        { type: 'last_frame', url: OWN('end.png'), name: 'last.jpg' },
      ],
    }],
    ['references', 'wan3.0-r2v', {
      media: [
        { type: 'image', url: OWN('a.png'), name: 'a.png' },
        { type: 'video', url: OWN('clip.mp4'), name: 'clip.mp4', durationSec: 5 },
      ],
    }, {
      media: [
        { type: 'reference_image', url: OWN('a.png'), name: 'a.png' },
        { type: 'reference_video', url: OWN('clip.mp4'), name: 'clip.mp4' },
      ],
    }],
  ] as const)('serializes Wan 3.0 %s', (_label, model, opts, expected) => {
    const input = buildWanInput(model, 'A scene', undefined, { ...opts, audioUrl: OWN('ignored.mp3') })
    expect(input).toEqual({ prompt: 'A scene', negative_prompt: undefined, ...expected })
  })

  it('ignores a last frame on an image-to-video model without first + last support', () => {
    expect(buildWanInput('happyhorse-1.1-i2v', 'Animate', undefined, {
      imgUrl: OWN('start.png'), lastFrameUrl: OWN('end.png'),
    })).toMatchObject({ media: [{ type: 'first_frame', url: OWN('start.png'), name: 'input.jpg' }] })
  })

  it('preserves R2V voice beside its visual reference', () => {
    expect(buildWanInput('wan2.7-r2v', 'Image 1 speaks', undefined, {
      media: [{ type: 'reference_image', url: OWN('person.png'), name: 'person.png', reference_voice: OWN('voice.wav') }],
    })).toMatchObject({
      media: [{ type: 'reference_image', reference_voice: OWN('voice.wav') }],
    })
  })
})

describe('cancelPendingWanJob', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    delete process.env.DASHSCOPE_API_KEY
  })

  it('cancels only a PENDING task', async () => {
    process.env.DASHSCOPE_API_KEY = 'test-key'
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ output: { task_status: 'PENDING' } }), { status: 200 }))
      .mockResolvedValueOnce(new Response('', { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    await expect(cancelPendingWanJob('task-1')).resolves.toBe('not_started')
    expect(fetchMock.mock.calls[1][0]).toBe('https://dashscope-intl.aliyuncs.com/api/v1/tasks/task-1/cancel')
    expect(fetchMock.mock.calls[1][1]).toMatchObject({ method: 'POST' })
  })

  it('does not cancel a RUNNING task, including a 400 from the cancel call', async () => {
    process.env.DASHSCOPE_API_KEY = 'test-key'
    const running = vi.fn().mockResolvedValue(new Response(
      JSON.stringify({ output: { task_status: 'RUNNING' } }),
      { status: 200 },
    ))
    vi.stubGlobal('fetch', running)
    await expect(cancelPendingWanJob('task-1')).resolves.toBe('running')
    expect(running).toHaveBeenCalledTimes(1)

    const raced = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ output: { task_status: 'PENDING' } }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ code: 'UnsupportedOperation' }), { status: 400 }))
    vi.stubGlobal('fetch', raced)
    await expect(cancelPendingWanJob('task-1')).resolves.toBe('running')
  })
})

describe('storeWanTaskUnlessCancelled', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    delete process.env.DASHSCOPE_API_KEY
  })

  function client(match: boolean) {
    const filters: Array<[string, unknown]> = []
    const builder = {
      update() { return builder },
      eq(column: string, value: unknown) { filters.push([column, value]); return builder },
      is(column: string, value: unknown) { filters.push([column, value]); return builder },
      select() { return builder },
      maybeSingle: async () => ({ data: match ? { id: 'row-1' } : null, error: null }),
    }
    return {
      filters,
      from() { return builder },
    }
  }

  it('stores the task only from the pre-submit status', async () => {
    const db = client(true)
    await expect(storeWanTaskUnlessCancelled(db as unknown as SupabaseClient, 'row-1', 'task-1', 'pending')).resolves.toBe('stored')
    expect(db.filters).toEqual([['id', 'row-1'], ['status', 'pending'], ['external_task_id', null]])
  })

  it('cancels the DashScope task when cancel already won, and does not refund', async () => {
    process.env.DASHSCOPE_API_KEY = 'test-key'
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ output: { task_status: 'PENDING' } }), { status: 200 }))
      .mockResolvedValueOnce(new Response('', { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    const db = client(false)
    await expect(storeWanTaskUnlessCancelled(db as unknown as SupabaseClient, 'row-1', 'task-1', 'processing')).resolves.toBe('missed')
    expect(db.filters).toContainEqual(['status', 'processing'])
    expect(fetchMock.mock.calls[1][0]).toBe('https://dashscope-intl.aliyuncs.com/api/v1/tasks/task-1/cancel')
    expect(fetchMock.mock.calls[1][1]).toMatchObject({ method: 'POST' })
  })
})
