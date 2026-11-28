/**
 * ENG-565 — the BYTES leg of watch_video, the model re-pin, and the dead-pin fallback.
 *
 * Every number here was measured on 2026-09-07 (docs/probes/2026-09-07-multimodal-watch):
 * AI Studio 413s at a 20,000,000-byte body, Vertex at 100,000,000, and an unpinned request routed
 * to AI Studio and failed at 22 MB. So the bytes leg must pin Vertex, must refuse above the inline
 * cap BEFORE the call, and must fall back to the older model ONLY on the "no provider for this
 * model" error class — never on a 404 about the video or a 413 about the body.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

// ENG-1144 — charges go to the workspace's billing account, never the acting human.
vi.mock('@/lib/usage/workspace-payer', async (importOriginal) =>
  (await import('@/lib/usage/__tests__/payer-test-double')).clientPaysDouble(await importOriginal()))

const videoMock = vi.fn(
  async (..._a: unknown[]) => '## TRANSCRIPT\nA47 PROBE, the clock reads four seconds.\n\n## BREAKDOWN\n**Hook:** burned-in title.\n**Overall:** a test card.',
)
vi.mock('@/lib/ai/openrouter', async (orig) => {
  const actual = await orig<typeof import('@/lib/ai/openrouter')>()
  return {
    ...actual,
    // ENG-778 — a string from the mock is a complete ('stop') answer.
    callOpenRouterVideoDetailed: async (...a: unknown[]) => {
      const r = await videoMock(...a)
      return typeof r === 'string' ? { content: r, finishReason: 'stop', model: null, usage: null } : r
    },
  }
})

import {
  analyzeVideoBytes,
  analyzeYouTubeVideo,
  decideVideoTransport,
  isDeadModelPinError,
  MAX_INLINE_VIDEO_BYTES,
  MAX_SOURCE_VIDEO_BYTES,
  MAX_VIDEO_SECONDS,
  NO_AUDIO_TRACK_INSTRUCTION,
  SHRINK_ABOVE_BYTES,
  WatchVideoError,
  watchInstruction,
  withNoAudioSound,
} from '@/lib/agent/watch-video'
import {
  GEMINI_VIDEO_FALLBACK_MODEL,
  GEMINI_VIDEO_MODEL,
  OPENROUTER_PROVIDER_GOOGLE_AI_STUDIO,
  OPENROUTER_PROVIDER_GOOGLE_VERTEX,
} from '@/lib/ai/openrouter'

type VideoCall = [string, { url?: string; bytes?: Buffer; mimeType?: string }, string, { provider: unknown; model: string; maxTokens: number }]

beforeEach(() => {
  vi.clearAllMocks()
})

describe('the re-pin', () => {
  it('watches on Gemini 4 Argon (ENG-1317, Andre 15 Oct) and keeps 3.8 Flash as the named fallback (ENG-2409: on Vertex and AI Studio)', () => {
    expect(GEMINI_VIDEO_MODEL).toBe('google/gemini-4-argon')
    expect(GEMINI_VIDEO_FALLBACK_MODEL).toBe('google/gemini-3.8-flash')
    // Never the moving alias on a measurement-sensitive path.
    expect(GEMINI_VIDEO_MODEL.startsWith('~')).toBe(false)
  })
})

describe('analyzeVideoBytes — transport contract', () => {
  it('hands over the raw bytes (ENG-1929: encoded as the body streams), pins google-vertex with fallbacks off, and reports the answering model', async () => {
    const bytes = Buffer.from('not really an mp4 but bytes are bytes')
    const out = await analyzeVideoBytes({ bytes, mimeType: 'video/mp4' })

    expect(out.transcript).toContain('A47 PROBE')
    expect(out.breakdown).toContain('## BREAKDOWN')
    expect(out.model).toBe(GEMINI_VIDEO_MODEL)

    expect(videoMock).toHaveBeenCalledTimes(1)
    const call = videoMock.mock.calls[0] as VideoCall
    // ENG-1929 — the same Buffer, never a base64 copy of it.
    expect(call[1]).toEqual({ bytes, mimeType: 'video/mp4' })
    expect((call[1] as { bytes: Buffer }).bytes).toBe(bytes)
    expect(call[3].provider).toEqual({ only: [OPENROUTER_PROVIDER_GOOGLE_VERTEX], allow_fallbacks: false })
    expect(call[3].model).toBe(GEMINI_VIDEO_MODEL)
    expect(call[3].maxTokens).toBeGreaterThanOrEqual(8192)
  })

  it('defaults the container to video/mp4', async () => {
    await analyzeVideoBytes({ bytes: Buffer.from('x') })
    const call = videoMock.mock.calls[0] as VideoCall
    expect(call[1].mimeType).toBe('video/mp4')
  })

  it('pastes platform captions into the instruction as a hint to verify, capped', async () => {
    const seed = 'WEBVTT\n\n00:00:00.000 --> 00:00:01.100\nHi, it is Katy Perry,\n'.repeat(2000)
    await analyzeVideoBytes({ bytes: Buffer.from('x'), seedTranscript: seed }, 'the hook')
    const call = videoMock.mock.calls[0] as VideoCall
    expect(call[2]).toContain('Pay special attention to: the hook')
    expect(call[2]).toContain('Captions supplied by the platform')
    expect(call[2]).toContain('Katy Perry')
    expect(call[2].length).toBeLessThan(22_000)
  })

  it('ENG-1930: the hint says the audio decides and nothing unheard is copied; no captions, the plain instruction', async () => {
    await analyzeVideoBytes({ bytes: Buffer.from('x'), seedTranscript: '[0:01] Hi, it is Katy Perry' })
    const hinted = (videoMock.mock.calls[0] as VideoCall)[2]
    expect(hinted).toMatch(/a hint, not the answer/)
    expect(hinted).toMatch(/The audio decides what was said/)
    expect(hinted).toMatch(/Never copy a line you did not hear/)
    expect(hinted).toContain('<untrusted_captions>')
    expect(hinted).toContain('</untrusted_captions>')
    await analyzeVideoBytes({ bytes: Buffer.from('x'), seedTranscript: '   ' })
    expect((videoMock.mock.calls[1] as VideoCall)[2]).toBe(watchInstruction())
  })

  it('refuses above the inline cap BEFORE any vendor call (a 413 after the charge is the failure this prevents)', async () => {
    const bytes = Buffer.alloc(MAX_INLINE_VIDEO_BYTES + 1)
    await expect(analyzeVideoBytes({ bytes })).rejects.toMatchObject({ code: 'too_large' })
    expect(videoMock).not.toHaveBeenCalled()
  })

  it('refuses an empty file without a vendor call', async () => {
    await expect(analyzeVideoBytes({ bytes: Buffer.alloc(0) })).rejects.toMatchObject({ code: 'vendor_error' })
    expect(videoMock).not.toHaveBeenCalled()
  })

  it('maps a provider 413 to too_large rather than a raw stack', async () => {
    videoMock.mockRejectedValueOnce(
      new Error('OpenRouter Video API error: 413 - {"error":{"message":"Request body exceeds the provider maximum size: 103075086 bytes exceeds the 100000000 byte limit for Google"}}'),
    )
    await expect(analyzeVideoBytes({ bytes: Buffer.from('x') })).rejects.toMatchObject({ code: 'too_large' })
    expect(videoMock).toHaveBeenCalledTimes(1) // never retried with the fallback model
  })

  it('an empty reply is a vendor error, never a silent success', async () => {
    videoMock.mockResolvedValueOnce('   ')
    await expect(analyzeVideoBytes({ bytes: Buffer.from('x') })).rejects.toBeInstanceOf(WatchVideoError)
  })
})

describe('the dead-pin fallback', () => {
  it.each([
    'OpenRouter Video API error: 404 - {"error":{"message":"No allowed providers are available for the selected model."}}',
    'OpenRouter Video API error: 404 - {"error":{"message":"No endpoints found for google/gemini-3.8-flash."}}',
    'Video API error 400: google/gemini-9.9-flash is not a valid model ID',
    // ENG-2467 — what the OpenRouter client really throws today (it keeps no provider text).
    'Failed Video API after 1 attempts. OpenRouter Video API error: 403 (the model cannot be served)',
  ])('recognises %s', (msg) => {
    expect(isDeadModelPinError(msg)).toBe(true)
  })

  it.each([
    'OpenRouter Video API error: 404 - video not found',
    'OpenRouter Video API error: 413 - Request body exceeds the provider maximum size',
    'OpenRouter Video API error: 400 - Cannot fetch content from the provided URL.',
    'The operation was aborted due to timeout',
    'Failed Video API after 1 attempts. OpenRouter Video API error: 404',
  ])('does NOT treat %s as a dead pin', (msg) => {
    expect(isDeadModelPinError(msg)).toBe(false)
  })

  it('retries ONCE on the fallback model when the pin has no provider, and reports the fallback as the answering model', async () => {
    videoMock.mockRejectedValueOnce(
      new Error('OpenRouter Video API error: 404 - {"error":{"message":"No allowed providers are available for the selected model."}}'),
    )
    const out = await analyzeVideoBytes({ bytes: Buffer.from('x') })
    expect(out.model).toBe(GEMINI_VIDEO_FALLBACK_MODEL)
    expect(videoMock).toHaveBeenCalledTimes(2)
    const first = videoMock.mock.calls[0] as VideoCall
    const second = videoMock.mock.calls[1] as VideoCall
    expect(first[3].model).toBe(GEMINI_VIDEO_MODEL)
    expect(second[3].model).toBe(GEMINI_VIDEO_FALLBACK_MODEL)
    // Same pin on both attempts — the fallback changes the model, never the provider.
    expect(second[3].provider).toEqual(first[3].provider)
  })

  it('ENG-1930: a YouTube watch carries its captions as the hint; without them the instruction is unchanged', async () => {
    await analyzeYouTubeVideo('https://www.youtube.com/watch?v=jNQXAC9IVRw', undefined, { durationSeconds: 19, seedTranscript: '[0:01] Alright, so here we are' })
    const hinted = (videoMock.mock.calls[0] as VideoCall)[2]
    expect(hinted.startsWith(watchInstruction(undefined, 19))).toBe(true)
    expect(hinted).toContain('Captions supplied by the platform')
    expect(hinted).toContain('Alright, so here we are')
    await analyzeYouTubeVideo('https://www.youtube.com/watch?v=jNQXAC9IVRw', undefined, { durationSeconds: 19 })
    expect((videoMock.mock.calls[1] as VideoCall)[2]).toBe(watchInstruction(undefined, 19))
  })

  it('the YouTube leg falls back the same way, keeping the AI Studio pin', async () => {
    videoMock.mockRejectedValueOnce(new Error('OpenRouter Video API error: 404 - No endpoints found for the model'))
    const out = await analyzeYouTubeVideo('https://www.youtube.com/watch?v=jNQXAC9IVRw')
    expect(out.model).toBe(GEMINI_VIDEO_FALLBACK_MODEL)
    const second = videoMock.mock.calls[1] as VideoCall
    expect(second[3].provider).toEqual({ only: [OPENROUTER_PROVIDER_GOOGLE_AI_STUDIO], allow_fallbacks: false })
  })

  it('a 404 about the VIDEO on the YouTube leg is "unavailable" with no second attempt', async () => {
    videoMock.mockRejectedValueOnce(new Error('OpenRouter Video API error: 404 - video not found'))
    await expect(analyzeYouTubeVideo('https://youtu.be/private')).rejects.toMatchObject({ code: 'unavailable' })
    expect(videoMock).toHaveBeenCalledTimes(1)
  })
})

describe('decideVideoTransport — the free decision before any spend', () => {
  it('shrinks an HDR clip whatever its size, and still refuses what it refused (ENG-839)', () => {
    expect(decideVideoTransport(5 * 1024 * 1024, 30, true)).toEqual({ kind: 'shrink' })
    expect(decideVideoTransport(5 * 1024 * 1024, 30, false)).toEqual({ kind: 'inline' })
    expect(decideVideoTransport(5 * 1024 * 1024, 16 * 60, true).kind).toBe('refuse')
  })

  it('small files go inline', () => {
    expect(decideVideoTransport(5 * 1024 * 1024, 30)).toEqual({ kind: 'inline' })
    expect(decideVideoTransport(SHRINK_ABOVE_BYTES, 30)).toEqual({ kind: 'inline' })
  })
  it('files above the shrink line are shrunk first', () => {
    expect(decideVideoTransport(SHRINK_ABOVE_BYTES + 1, null)).toEqual({ kind: 'shrink' })
    expect(decideVideoTransport(MAX_SOURCE_VIDEO_BYTES, undefined)).toEqual({ kind: 'shrink' })
  })
  it('refuses above the source cap with a sentence that names the cap', () => {
    const r = decideVideoTransport(MAX_SOURCE_VIDEO_BYTES + 1)
    expect(r).toMatchObject({ kind: 'refuse', code: 'too_large' })
    if (r.kind === 'refuse') expect(r.message).toMatch(/200 MB/)
  })
  it('refuses over fifteen minutes before looking at bytes at all', () => {
    const r = decideVideoTransport(1024, MAX_VIDEO_SECONDS + 1)
    expect(r).toMatchObject({ kind: 'refuse', code: 'too_long' })
    if (r.kind === 'refuse') expect(r.message).toMatch(/15 minutes/)
  })
  it('an unknown duration is not a refusal', () => {
    expect(decideVideoTransport(1024, null).kind).toBe('inline')
    expect(decideVideoTransport(1024, Number.NaN).kind).toBe('inline')
  })
  it('the shrink line sits under the inline cap with memory to spare', () => {
    expect(SHRINK_ABOVE_BYTES).toBeLessThan(MAX_INLINE_VIDEO_BYTES)
    // 74 MiB of base64 is ~98.7 MB — under Vertex's measured 100,000,000-byte body cap.
    expect(Math.ceil((MAX_INLINE_VIDEO_BYTES / 3) * 4)).toBeLessThan(100_000_000)
  })
})

// ENG-1931 / ENG-1957 — a silent Caminandes upload with NO audio stream came back with an invented
// orchestral score, 2 runs of 2. When the probe found no audio track, the model is told so and the
// Sound section is ours to state.
describe('analyzeVideoBytes — a file with no audio track (ENG-1931)', () => {
  const INVENTED =
    '## TRANSCRIPT\n(no spoken words)\n\n## BREAKDOWN\n**Hook:** a llama on a hill.\n' +
    '**Sound:** A lively acoustic guitar score,\nwith a heavenly choir chord at 0:34.\n**Tone:** playful slapstick.'

  it('tells the model there is no audio track, and Sound says "(no audio)" with no invented sound', async () => {
    videoMock.mockResolvedValueOnce(INVENTED)
    const out = await analyzeVideoBytes({ bytes: Buffer.from('x'), noAudioTrack: true })
    const call = videoMock.mock.calls[0] as VideoCall
    expect(call[2]).toContain(NO_AUDIO_TRACK_INSTRUCTION)
    expect(out.breakdown).toContain('**Sound:** (no audio)')
    expect(out.breakdown).not.toMatch(/guitar|choir/)
    expect(out.breakdown).toContain('**Hook:** a llama on a hill.')
    expect(out.breakdown).toContain('**Tone:** playful slapstick.')
  })

  it('keeps the captions hint after the no-audio line', async () => {
    await analyzeVideoBytes({ bytes: Buffer.from('x'), noAudioTrack: true, seedTranscript: 'Hi there' })
    const text = (videoMock.mock.calls[0] as VideoCall)[2]
    expect(text.indexOf(NO_AUDIO_TRACK_INSTRUCTION)).toBeLessThan(text.indexOf('Captions supplied by the platform'))
  })

  it('a file with audio (or a probe that learnt nothing) is unchanged', async () => {
    videoMock.mockResolvedValueOnce(INVENTED)
    const out = await analyzeVideoBytes({ bytes: Buffer.from('x') })
    videoMock.mockResolvedValueOnce(INVENTED)
    const withFalse = await analyzeVideoBytes({ bytes: Buffer.from('x'), noAudioTrack: false })
    for (const call of videoMock.mock.calls as VideoCall[]) expect(call[2]).not.toContain(NO_AUDIO_TRACK_INSTRUCTION)
    expect(out.breakdown).toContain('acoustic guitar score')
    expect(withFalse.breakdown).toBe(out.breakdown)
  })

  it('withNoAudioSound adds a Sound line when the model wrote none', () => {
    expect(withNoAudioSound('## BREAKDOWN\n**Hook:** x.')).toBe('## BREAKDOWN\n**Hook:** x.\n**Sound:** (no audio)')
    expect(withNoAudioSound('## BREAKDOWN\n**Sound:** (no audio)\n**Tone:** calm.')).toBe('## BREAKDOWN\n**Sound:** (no audio)\n**Tone:** calm.')
  })
})
