import { describe, expect, it, vi } from 'vitest'
import { pollVideoGenerationIds } from './power-studio-run-video'
import {
  IMAGE_SUBMIT_KEYS_OPTION,
  imageSubmitKeysFor,
  runImageGenerationUntilSettled,
  withImageSubmitKeys,
  withoutImageSubmitKeys,
} from './power-studio-run-image'

// ENG-1984 — a dropped connection or a run still being made is unknown, never failed.

const reply = (body: unknown, status = 200) => ({ ok: status < 400, status, json: async () => body })
const noWait = async (_ms: number) => {}

describe('video status checks during a network drop', () => {
  it('keeps checking when a status fetch throws, and lands the clip once the network is back', async () => {
    const fetchImpl = vi.fn()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(reply({ status: 'processing' }))
      .mockResolvedValueOnce(reply({ status: 'completed', video_url: 'https://cdn/clip.mp4' }))
    const sleep = vi.fn(noWait)
    const result = await pollVideoGenerationIds(['gen-1'], { fetchImpl: fetchImpl as unknown as typeof fetch, sleep, intervalMs: 5_000 })
    expect(result).toMatchObject({ ok: true, videoUrl: 'https://cdn/clip.mp4', generationId: 'gen-1' })
    expect(fetchImpl).toHaveBeenCalledTimes(4)
    // Backs off while offline: 5s, then 10s.
    expect(sleep.mock.calls.slice(0, 2).map(call => call[0])).toEqual([5_000, 10_000])
  })

  it('does not spend its attempts on network failures', async () => {
    const fetchImpl = vi.fn()
    for (let i = 0; i < 5; i++) fetchImpl.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    fetchImpl.mockResolvedValueOnce(reply({ status: 'completed', video_url: 'https://cdn/clip.mp4' }))
    const result = await pollVideoGenerationIds(['gen-1'], {
      fetchImpl: fetchImpl as unknown as typeof fetch,
      sleep: noWait,
      maxAttempts: 1,
    })
    expect(result.ok).toBe(true)
  })

  it('caps the wait between checks at a minute', async () => {
    const fetchImpl = vi.fn()
    for (let i = 0; i < 10; i++) fetchImpl.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    fetchImpl.mockResolvedValueOnce(reply({ status: 'completed', video_url: 'https://cdn/clip.mp4' }))
    const sleep = vi.fn(noWait)
    await pollVideoGenerationIds(['gen-1'], { fetchImpl: fetchImpl as unknown as typeof fetch, sleep, intervalMs: 5_000 })
    expect(Math.max(...sleep.mock.calls.map(call => call[0] as number))).toBe(60_000)
  })

  it('still stops when the check is cancelled', async () => {
    const abort = Object.assign(new Error('aborted'), { name: 'AbortError' })
    const fetchImpl = vi.fn().mockRejectedValue(abort)
    await expect(
      pollVideoGenerationIds(['gen-1'], { fetchImpl: fetchImpl as unknown as typeof fetch, sleep: noWait }),
    ).rejects.toBe(abort)
  })
})

describe('image run that is still being made', () => {
  const request = { prompt: 'p', model: 'seedream-pro' as const, quality: 'medium' as const, gpt_size: '1:1' as const, size: '2K', reference_image_urls: [], count: 1 }
  const keyOf = (call: unknown[]) => JSON.parse((call[1] as { body: string }).body).idempotencyKey

  it('keeps asking with the same key while the replay says processing, then shows the picture', async () => {
    const fetchImpl = vi.fn()
      .mockResolvedValueOnce(reply({ images: [{ id: 'gen-1', status: 'processing' }], replayed: true }))
      .mockResolvedValueOnce(reply({ images: [{ id: 'gen-1', status: 'processing' }], replayed: true }))
      .mockResolvedValueOnce(reply({ images: [{ id: 'gen-1', status: 'completed', image_url: 'https://cdn/1.png' }], replayed: true }))
    const result = await runImageGenerationUntilSettled(request, ['key-1'], { fetchImpl: fetchImpl as unknown as typeof fetch, sleep: noWait })
    expect(result).toMatchObject({ ok: true, generationId: 'gen-1', imageUrl: 'https://cdn/1.png' })
    expect(fetchImpl.mock.calls.map(keyOf)).toEqual(['key-1', 'key-1', 'key-1'])
  })

  it('says processing, not failed, when it is still being made at the end', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(reply({ images: [{ id: 'gen-1', status: 'processing' }] }))
    const result = await runImageGenerationUntilSettled(request, ['key-1'], { fetchImpl: fetchImpl as unknown as typeof fetch, sleep: noWait })
    expect(result).toMatchObject({ ok: false, code: 'processing' })
    expect(new Set(fetchImpl.mock.calls.map(keyOf))).toEqual(new Set(['key-1']))
  })

  it('treats a gateway timeout as unknown and asks again with the same key', async () => {
    const fetchImpl = vi.fn()
      .mockResolvedValueOnce(reply({}, 504))
      .mockResolvedValueOnce(reply({ images: [{ id: 'gen-1', status: 'completed', image_url: 'https://cdn/1.png' }], replayed: true }))
    const result = await runImageGenerationUntilSettled(request, ['key-1'], { fetchImpl: fetchImpl as unknown as typeof fetch, sleep: noWait })
    expect(result.ok).toBe(true)
    expect(fetchImpl.mock.calls.map(keyOf)).toEqual(['key-1', 'key-1'])
  })

  it('stops at once on a real failure', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(reply({ images: [{ id: 'gen-1', status: 'failed', error_message: 'blocked' }] }))
    const result = await runImageGenerationUntilSettled(request, ['key-1'], { fetchImpl: fetchImpl as unknown as typeof fetch, sleep: noWait })
    expect(result).toEqual({ ok: false, message: 'blocked' })
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  it('reuses the saved keys for the same run only, so Try again is never charged twice', () => {
    const options = withImageSubmitKeys({ size: '2K' }, ['key-1'], request)
    expect(imageSubmitKeysFor(options, request)).toEqual(['key-1'])
    const other = imageSubmitKeysFor(options, { ...request, prompt: 'a different picture' })
    expect(other).toHaveLength(1)
    expect(other[0]).not.toBe('key-1')
    expect(withoutImageSubmitKeys(options)).toEqual({ size: '2K' })
    expect(IMAGE_SUBMIT_KEYS_OPTION in withoutImageSubmitKeys(options)).toBe(false)
  })

  it('reuses the saved keys when a reference link only refreshed its token', () => {
    const saved = { ...request, reference_image_urls: ['https://s.test/a.png?token=1'] }
    const options = withImageSubmitKeys({}, ['key-1'], saved)
    const refreshed = { ...saved, reference_image_urls: ['https://s.test/a.png?token=2#x'] }
    expect(imageSubmitKeysFor(options, refreshed)).toEqual(['key-1'])
    const otherFile = { ...saved, reference_image_urls: ['https://s.test/b.png?token=2'] }
    expect(imageSubmitKeysFor(options, otherFile)[0]).not.toBe('key-1')
  })

  it('makes one key per request when a run is split (2 GPT takes)', () => {
    const gpt = { ...request, model: 'gpt-image-2.5-sunburst' as const, count: 2 }
    const keys = imageSubmitKeysFor({}, gpt)
    expect(keys).toHaveLength(2)
    expect(imageSubmitKeysFor(withImageSubmitKeys({}, keys, gpt), gpt)).toEqual(keys)
  })
})

describe('upscaleStartKey (ENG-1984)', () => {
  it('is the same for an upload whose signed link was refreshed, and differs for another target', async () => {
    const { upscaleStartKey } = await import('@/components/video-upscale/use-upscale-job')
    const quote = { target: '4k' as const, choice: { model: 'prob-4', settings: {} } }
    const a = upscaleStartKey({ uploadUrl: 'https://s.test/v/a.mp4?token=1' }, quote)
    expect(upscaleStartKey({ uploadUrl: 'https://s.test/v/a.mp4?token=2' }, quote)).toBe(a)
    expect(upscaleStartKey({ uploadUrl: 'https://s.test/v/a.mp4?token=2' }, { ...quote, target: '1080p' })).not.toBe(a)
  })
})
