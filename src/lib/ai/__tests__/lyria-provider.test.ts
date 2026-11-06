import { afterEach, describe, expect, it, vi } from 'vitest'
import { createLyriaMusic, LyriaError } from '../lyria-provider'

const originalFetch = global.fetch
const originalKey = process.env.GEMINI_API_KEY
const originalPreview = process.env.PREVIEW_FORCE_VENDOR_MOCK
const mp3 = Buffer.from('ID3fake-mp3').toString('base64')
const song = { model: 'lyria-3.5' as const, trackType: 'song' as const,
  brief: 'Warm pop with piano', lyricMode: 'generated' as const, providedLyrics: null }

function output(text = '[Verse]\nUnder the stars we sing') {
  return { id: 'interaction-123', steps: [
    { type: 'user_input', content: [{ type: 'audio', data: 'ZmFrZQ==' }] },
    { type: 'model_output', content: [{ type: 'text', text }, { type: 'audio', data: mp3 }] },
  ] }
}

afterEach(() => {
  global.fetch = originalFetch
  process.env.GEMINI_API_KEY = originalKey
  process.env.PREVIEW_FORCE_VENDOR_MOCK = originalPreview
  vi.restoreAllMocks()
})

describe('Lyria provider', () => {
  it('requests the audio format and reads only model output', async () => {
    process.env.GEMINI_API_KEY = 'test-key'
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify(output()), { status: 200 }))
    global.fetch = fetchMock
    const result = await createLyriaMusic(song)
    expect(result.audio.toString()).toBe('ID3fake-mp3')
    expect(result.generatedLyrics).toBe('[Verse]\nUnder the stars we sing')
    expect(result.interactionId).toBe('interaction-123')
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('https://generativelanguage.googleapis.com/v1beta/interactions')
    expect(init.method).toBe('POST')
    expect(init.headers['x-goog-api-key']).toBe('test-key')
    expect(JSON.parse(init.body)).toMatchObject({ model: 'lyria-3.5', response_format: { type: 'audio' } })
  })

  it('keeps supplied lyrics distinct from music direction', async () => {
    process.env.GEMINI_API_KEY = 'test-key'
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify(output()), { status: 200 }))
    global.fetch = fetchMock
    await createLyriaMusic({ ...song, lyricMode: 'provided', providedLyrics: 'My own chorus' })
    const input = JSON.parse(fetchMock.mock.calls[0][1].body).input as string
    expect(input).toContain('Music direction: Warm pop with piano')
    expect(input).toContain('User-provided lyrics:\nMy own chorus')
  })

  it('makes background music instrumental and ignores structure JSON as lyrics', async () => {
    process.env.GEMINI_API_KEY = 'test-key'
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify(output('{"sections":["intro","outro"]}')), { status: 200 }))
    global.fetch = fetchMock
    const result = await createLyriaMusic({ model: 'lyria-3-clip-preview', trackType: 'background',
      brief: 'Gentle ambient pads', lyricMode: null, providedLyrics: null })
    expect(result.generatedLyrics).toBeNull()
    const input = JSON.parse(fetchMock.mock.calls[0][1].body).input as string
    expect(input).toContain('Instrumental only')
    expect(input).not.toContain('User-provided lyrics:')
  })

  it('does not present a plain-text arrangement outline as lyrics', async () => {
    process.env.GEMINI_API_KEY = 'test-key'
    global.fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify(output(
      'Intro piano motif\nVerse with guitar and drums\nOutro fading strings',
    )), { status: 200 }))
    const result = await createLyriaMusic(song)
    expect(result.generatedLyrics).toBeNull()
  })

  it('treats a complete 400 rejection as definite', async () => {
    process.env.GEMINI_API_KEY = 'test-key'
    global.fetch = vi.fn().mockResolvedValue(new Response('{"error":"blocked"}', { status: 400 }))
    await expect(createLyriaMusic(song)).rejects.toMatchObject({
      code: 'content_policy', outcome: 'definite',
    } satisfies Partial<LyriaError>)
  })

  it.each([500, 503])('keeps HTTP %i outcomes indeterminate', async status => {
    process.env.GEMINI_API_KEY = 'test-key'
    global.fetch = vi.fn().mockResolvedValue(new Response('unavailable', { status }))
    await expect(createLyriaMusic(song)).rejects.toMatchObject({ code: 'provider_unavailable', outcome: 'indeterminate', httpStatus: status })
  })

  it('retains the interaction ID when a successful response contains unusable audio', async () => {
    process.env.GEMINI_API_KEY = 'test-key'
    global.fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      id: 'interaction-recoverable',
      steps: [{ type: 'model_output', content: [{ type: 'audio', data: 'not base64' }] }],
    }), { status: 200 }))
    await expect(createLyriaMusic(song)).rejects.toMatchObject({
      code: 'invalid_audio', outcome: 'indeterminate', interactionId: 'interaction-recoverable',
    })
  })

  it('accepts a full-length audio response without overflowing the validator', async () => {
    process.env.GEMINI_API_KEY = 'test-key'
    const audio = Buffer.alloc(4 * 1024 * 1024, 0x41)
    global.fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      id: 'interaction-long',
      steps: [{ type: 'model_output', content: [{ type: 'audio', data: audio.toString('base64') }] }],
    }), { status: 200 }))

    const result = await createLyriaMusic(song)
    expect(result.audio).toEqual(audio)
    expect(result.interactionId).toBe('interaction-long')
    // CPU-bound by design (4 MB of base64 through the validator): ~4 s alone, 15–35 s when the
    // full suite saturates every core. A wider budget keeps it a test of overflow, not of load.
  }, 60_000)

  it('distinguishes invalid JSON from a response missing steps without logging response content', async () => {
    process.env.GEMINI_API_KEY = 'test-key'
    global.fetch = vi.fn().mockResolvedValueOnce(new Response('{"id":"partial"', { status: 200 }))
      .mockResolvedValueOnce(new Response('{"id":"interaction-123","status":"completed"}', { status: 200 }))

    await expect(createLyriaMusic(song)).rejects.toMatchObject({
      code: 'invalid_response', outcome: 'indeterminate', httpStatus: 200,
      reason: 'invalid_json', responseBytes: 15,
    })
    await expect(createLyriaMusic(song)).rejects.toMatchObject({
      code: 'invalid_response', outcome: 'indeterminate', httpStatus: 200,
      reason: 'missing_steps', interactionId: 'interaction-123',
    })
  })

  it('keeps transport errors indeterminate', async () => {
    process.env.GEMINI_API_KEY = 'test-key'
    global.fetch = vi.fn().mockRejectedValue(new DOMException('Timed out', 'TimeoutError'))
    await expect(createLyriaMusic(song)).rejects.toMatchObject({ outcome: 'indeterminate' })
  })

  it.each([
    { steps: [{ type: 'model_output', content: [{ type: 'text', text: '[Verse]\nNo audio' }] }] },
    { steps: [{ type: 'model_output', content: [{ type: 'audio', data: 'not base64' }] }] },
  ])('rejects malformed successful audio as indeterminate', async body => {
    process.env.GEMINI_API_KEY = 'test-key'
    global.fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status: 200 }))
    await expect(createLyriaMusic(song)).rejects.toMatchObject({ outcome: 'indeterminate' })
  })

  it('rejects an oversized response before reading its body', async () => {
    process.env.GEMINI_API_KEY = 'test-key'
    global.fetch = vi.fn().mockResolvedValue(new Response('small body', {
      status: 200, headers: { 'content-length': String(37 * 1024 * 1024) },
    }))
    await expect(createLyriaMusic(song)).rejects.toMatchObject({
      code: 'response_too_large', outcome: 'indeterminate',
    })
  })

  it('rejects audio above the private bucket limit', async () => {
    process.env.GEMINI_API_KEY = 'test-key'
    const hugeAudio = Buffer.alloc(25 * 1024 * 1024 + 1).toString('base64')
    global.fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      steps: [{ type: 'model_output', content: [{ type: 'audio', data: hugeAudio }] }],
    }), { status: 200 }))
    await expect(createLyriaMusic(song)).rejects.toMatchObject({ outcome: 'indeterminate' })
  })

  it('uses a local fixture before reading a key in branch preview', async () => {
    delete process.env.GEMINI_API_KEY
    process.env.PREVIEW_FORCE_VENDOR_MOCK = 'true'
    const fetchMock = vi.fn()
    global.fetch = fetchMock
    const result = await createLyriaMusic(song)
    expect(result.audio.byteLength).toBeGreaterThan(100)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
