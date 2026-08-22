import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  deleteDashScopeVoice,
  DashScopeTtsRequestError,
  registerVoiceClone,
  synthesizeCloneSpeech,
  synthesizeSpeech,
  synthesizeSpeechWithConfig,
} from '../dashscope-tts'
import { parsePcmWav } from '../audio-utils'

function synthesisApiResponse(onJson?: () => void) {
  return {
    ok: true,
    status: 200,
    json: async () => {
      onJson?.()
      return { output: { audio: { url: 'https://audio.example/result.wav' } }, request_id: 'request-1' }
    },
  } as Response
}

function audioResponse() {
  return {
    ok: true,
    status: 200,
    arrayBuffer: async () => new ArrayBuffer(44),
  } as Response
}

function streamingPcmWav(): ArrayBuffer {
  const buffer = new ArrayBuffer(48)
  const bytes = new Uint8Array(buffer)
  const view = new DataView(buffer)
  const writeFourCc = (offset: number, value: string) => {
    for (let index = 0; index < 4; index++) bytes[offset + index] = value.charCodeAt(index)
  }

  writeFourCc(0, 'RIFF')
  view.setUint32(4, 0x7fffffbf, true)
  writeFourCc(8, 'WAVE')
  writeFourCc(12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, 24_000, true)
  view.setUint32(28, 48_000, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  writeFourCc(36, 'data')
  view.setUint32(40, 0x7fffff9b, true)
  return buffer
}

describe('registerVoiceClone deadline', () => {
  beforeEach(() => {
    process.env.DASHSCOPE_API_KEY = 'test-key'
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ output: { voice: 'provider-1', target_model: 'clone-model' }, request_id: 'request-1' }),
    }))
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('bounds the one-shot enrollment request by the caller deadline', async () => {
    await registerVoiceClone({
      audioBuffer: Buffer.alloc(1_024),
      mimeType: 'audio/mpeg',
      preferredName: 'a47_baLOwTUr4thA',
      deadlineMs: Date.now() + 30_000,
    })
    expect(vi.mocked(fetch).mock.calls[0][1]).toEqual(expect.objectContaining({ signal: expect.any(AbortSignal) }))
  })

  it('keeps the exact legacy Qwen3 base64 enrollment request shape', async () => {
    await registerVoiceClone({
      audioBuffer: Buffer.from('legacy-audio'),
      mimeType: 'audio/mpeg',
      preferredName: 'a47_legacy1',
      refText: 'Legacy transcript',
      language: 'en',
      targetModel: 'qwen3-tts-vc-2026-01-22',
      deadlineMs: Date.now() + 30_000,
    })

    expect(JSON.parse(String(vi.mocked(fetch).mock.calls[0][1]?.body))).toEqual({
      model: 'qwen-voice-enrollment',
      input: {
        action: 'create',
        target_model: 'qwen3-tts-vc-2026-01-22',
        preferred_name: 'a47_legacy1',
        audio: { data: 'data:audio/mpeg;base64,bGVnYWN5LWF1ZGlv' },
        language: 'en',
        text: 'Legacy transcript',
      },
    })
  })

  it('uses the exact remaining enrollment duration under fake time', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-08-19T00:00:00.000Z'))
    const timeoutSpy = vi.spyOn(AbortSignal, 'timeout')

    await registerVoiceClone({
      audioBuffer: Buffer.alloc(1_024),
      mimeType: 'audio/mpeg',
      preferredName: 'a47_baLOwTUr4thA',
      deadlineMs: Date.now() + 42_321,
    })

    expect(timeoutSpy).toHaveBeenCalledOnce()
    expect(timeoutSpy).toHaveBeenCalledWith(42_321)
  })

  it('translates the enrollment timeout abort without exposing the raw provider failure', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-08-19T00:00:00.000Z'))
    vi.mocked(fetch).mockRejectedValueOnce(new DOMException('The operation timed out', 'TimeoutError'))

    await expect(registerVoiceClone({
      audioBuffer: Buffer.alloc(1_024),
      mimeType: 'audio/mpeg',
      preferredName: 'a47_baLOwTUr4thA',
      deadlineMs: Date.now() + 90_000,
    })).rejects.toMatchObject({ code: 'TIMEOUT', message: 'Voice enrollment timed out.' })
  })

  it('does not start enrollment after its deadline is exhausted', async () => {
    await expect(registerVoiceClone({
      audioBuffer: Buffer.alloc(1_024),
      mimeType: 'audio/mpeg',
      preferredName: 'a47_baLOwTUr4thA',
      deadlineMs: Date.now() - 1,
    })).rejects.toMatchObject({ code: 'TIMEOUT' })
    expect(fetch).not.toHaveBeenCalled()
  })

  it('classifies only the structured DashScope missing-voice code as absence', async () => {
    vi.mocked(fetch).mockResolvedValueOnce({
      ok: false,
      status: 400,
      text: async () => JSON.stringify({ code: 'BadRequest.VoiceNotFound', message: "Voice 'provider-1' not found." }),
    } as Response)
    await expect(deleteDashScopeVoice('provider-1')).rejects.toMatchObject({ code: 'VOICE_NOT_FOUND' })
  })

  it('keeps a generic HTTP 404 fatal instead of treating a bad route or gateway as voice absence', async () => {
    vi.mocked(fetch).mockResolvedValueOnce({
      ok: false,
      status: 404,
      text: async () => '<html>gateway route not found</html>',
    } as Response)
    await expect(deleteDashScopeVoice('provider-1')).rejects.toMatchObject({ code: 'PROVIDER' })
  })

  it('threads the caller abort signal into provider deletion', async () => {
    const controller = new AbortController()
    await deleteDashScopeVoice('provider-1', { signal: controller.signal })
    expect(vi.mocked(fetch).mock.calls[0][1]).toEqual(expect.objectContaining({ signal: controller.signal }))
  })

  it('does not classify auth/config copy containing "not found" as voice-not-found', async () => {
    vi.mocked(fetch).mockResolvedValueOnce({
      ok: false,
      status: 401,
      text: async () => 'API key not found in configuration',
    } as Response)
    await expect(deleteDashScopeVoice('provider-1')).rejects.toMatchObject({ code: 'AUTH' })
  })
})

describe('DashScope synthesis deadline compatibility', () => {
  beforeEach(() => {
    vi.stubEnv('DASHSCOPE_API_KEY', 'test-key')
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })

  it('keeps the legacy stock, clone, and config call shapes free of implicit deadlines', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(synthesisApiResponse())
      .mockResolvedValueOnce(audioResponse())
      .mockResolvedValueOnce(synthesisApiResponse())
      .mockResolvedValueOnce(audioResponse())
      .mockResolvedValueOnce(synthesisApiResponse())
      .mockResolvedValueOnce(audioResponse())
    vi.stubGlobal('fetch', fetchMock)

    await synthesizeSpeech({ text: 'Stock legacy call' })
    await synthesizeCloneSpeech({ text: 'Clone legacy call', dashscopeVoiceId: 'provider-1' })
    await synthesizeSpeechWithConfig('Config legacy call', { type: 'stock', voiceId: 'Cherry' })

    expect(fetchMock).toHaveBeenCalledTimes(6)
    for (const [, init] of fetchMock.mock.calls) {
      expect(init).not.toEqual(expect.objectContaining({ signal: expect.anything() }))
    }
  })

  it('uses the remaining absolute deadline for both synthesis and audio download fetches', async () => {
    const timeoutSpy = vi.spyOn(AbortSignal, 'timeout')
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(synthesisApiResponse())
      .mockResolvedValueOnce(audioResponse())
    vi.stubGlobal('fetch', fetchMock)
    const deadlineMs = Date.now() + 30_000

    await synthesizeCloneSpeech({
      text: 'Deadline-aware call',
      dashscopeVoiceId: 'provider-1',
      deadlineMs,
    })

    expect(timeoutSpy).toHaveBeenCalledTimes(2)
    expect(timeoutSpy.mock.calls.every(([remaining]) => remaining > 0 && remaining <= 30_000)).toBe(true)
    expect(fetchMock.mock.calls[0][1]).toEqual(expect.objectContaining({ signal: expect.any(AbortSignal) }))
    expect(fetchMock.mock.calls[1][1]).toEqual(expect.objectContaining({ signal: expect.any(AbortSignal) }))
  })

  it('normalizes DashScope streaming WAV size placeholders after download', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(synthesisApiResponse())
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        arrayBuffer: async () => streamingPcmWav(),
      } as Response)
    vi.stubGlobal('fetch', fetchMock)

    const result = await synthesizeCloneSpeech({
      text: 'Streaming WAV',
      dashscopeVoiceId: 'provider-1',
      deadlineMs: Date.now() + 30_000,
    })

    expect(parsePcmWav(result.audioBuffer)).toMatchObject({ dataOffset: 44, dataSize: 4 })
    expect(new DataView(result.audioBuffer).getUint32(4, true)).toBe(40)
  })

  it('does not start synthesis after an opted-in deadline is exhausted', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    await expect(synthesizeCloneSpeech({
      text: 'Too late',
      dashscopeVoiceId: 'provider-1',
      deadlineMs: Date.now() - 1,
    })).rejects.toThrow(/\[dashscope-timeout\]/)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('does not begin the audio download when the shared deadline expires after synthesis', async () => {
    let now = 1_000
    vi.spyOn(Date, 'now').mockImplementation(() => now)
    const fetchMock = vi.fn().mockResolvedValueOnce(synthesisApiResponse(() => { now = 2_001 }))
    vi.stubGlobal('fetch', fetchMock)

    await expect(synthesizeCloneSpeech({
      text: 'One budget',
      dashscopeVoiceId: 'provider-1',
      deadlineMs: 2_000,
    })).rejects.toThrow(/\[dashscope-timeout\]/)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('refuses a retry whose backoff cannot fit inside the remaining deadline', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(1_000)
    const fetchMock = vi.fn().mockResolvedValue({
      ok: false,
      status: 500,
      text: async () => 'temporary provider failure',
    } as Response)
    vi.stubGlobal('fetch', fetchMock)

    await expect(synthesizeCloneSpeech({
      text: 'No retry budget',
      dashscopeVoiceId: 'provider-1',
      deadlineMs: 1_500,
    })).rejects.toThrow(/\[dashscope-timeout\]/)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('logs safe DashScope rejection metadata without the provider response body', async () => {
    const providerMessage = 'Voice provider-1 rejected script: private input text'
    const fetchMock = vi.fn().mockResolvedValue({
      ok: false,
      status: 400,
      text: async () => JSON.stringify({
        code: 'InvalidParameter.VoiceNotReady',
        message: providerMessage,
        request_id: 'dashscope-request-123',
      }),
    } as Response)
    vi.stubGlobal('fetch', fetchMock)

    await expect(synthesizeCloneSpeech({
      text: 'private input text',
      dashscopeVoiceId: 'provider-1',
      deadlineMs: Date.now() + 500,
    })).rejects.toThrow(/\[dashscope-timeout\]/)

    expect(console.error).toHaveBeenCalledWith(
      '[DashScope TTS] Attempt 1/3 failed.',
      {
        stage: 'synthesis',
        status: 400,
        code: 'InvalidParameter.VoiceNotReady',
        requestId: 'dashscope-request-123',
      },
    )
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain(providerMessage)
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain('provider-1')
  })

  it('logs safe transport metadata when the synthesis connection fails', async () => {
    const connectionError = Object.assign(new TypeError('secret network detail'), {
      cause: { code: 'ENETUNREACH' },
    })
    const fetchMock = vi.fn().mockRejectedValue(connectionError)
    vi.stubGlobal('fetch', fetchMock)

    await expect(synthesizeCloneSpeech({
      text: 'private input text',
      dashscopeVoiceId: 'provider-1',
      deadlineMs: Date.now() + 500,
    })).rejects.toThrow(/\[dashscope-timeout\]/)

    expect(console.error).toHaveBeenCalledWith(
      '[DashScope TTS] Attempt 1/3 failed.',
      {
        stage: 'transport',
        status: null,
        code: null,
        requestId: null,
        transportCode: 'ENETUNREACH',
      },
    )
    const logged = JSON.stringify(vi.mocked(console.error).mock.calls)
    expect(logged).not.toContain('secret network detail')
    expect(logged).not.toContain('private input text')
    expect(logged).not.toContain('provider-1')
  })

  it('logs the request ID when DashScope returns no audio URL', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ output: {}, request_id: 'dashscope-request-456' }),
    } as Response)
    vi.stubGlobal('fetch', fetchMock)

    await expect(synthesizeCloneSpeech({
      text: 'Short test',
      dashscopeVoiceId: 'provider-1',
      deadlineMs: Date.now() + 500,
    })).rejects.toThrow(/\[dashscope-timeout\]/)

    expect(console.error).toHaveBeenCalledWith(
      '[DashScope TTS] Attempt 1/3 failed.',
      {
        stage: 'synthesis-response',
        status: 200,
        code: null,
        requestId: 'dashscope-request-456',
      },
    )
  })

  it('labels an audio-download connection failure without logging its signed URL', async () => {
    const signedUrl = 'https://audio-download.example/private/signed-token'
    const synthesisResponse = {
        ok: true,
        status: 200,
        json: async () => ({ output: { audio: { url: signedUrl } }, request_id: 'dashscope-request-999' }),
      } as Response
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(synthesisResponse).mockRejectedValueOnce(new TypeError('fetch failed'))
      .mockResolvedValueOnce(synthesisResponse).mockRejectedValueOnce(new TypeError('fetch failed'))
      .mockResolvedValueOnce(synthesisResponse).mockRejectedValueOnce(new TypeError('fetch failed'))
    vi.stubGlobal('fetch', fetchMock)

    await expect(synthesizeCloneSpeech({
      text: 'Short test', dashscopeVoiceId: 'provider-1',
    })).rejects.toMatchObject({
      diagnostic: {
        stage: 'audio-download', status: null, code: null, requestId: 'dashscope-request-999', host: 'audio-download.example',
      },
    } satisfies Partial<DashScopeTtsRequestError>)
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain(signedUrl)
  })

  it('translates an opted-in fetch abort to a tagged timeout without retrying', async () => {
    const fetchMock = vi.fn().mockRejectedValue(new DOMException('provider detail', 'AbortError'))
    vi.stubGlobal('fetch', fetchMock)

    await expect(synthesizeCloneSpeech({
      text: 'Abort',
      dashscopeVoiceId: 'provider-1',
      deadlineMs: Date.now() + 30_000,
    })).rejects.toThrow(/^\[dashscope-timeout\]/)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})
