import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  deleteQwenAudioVoice,
  queryQwenAudioVoice,
  registerQwenAudioVoice,
  synthesizeQwenAudioCloneSpeech,
} from '../dashscope-qwen-audio-voice-clones'
import { getDashScopeVoiceCloneAdapter } from '../dashscope-tts'

const BASE_URL = 'https://workspace1.ap-southeast-1.maas.aliyuncs.com/api/v1'

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    text: async () => JSON.stringify(body),
  } as Response
}

function pcmWav(): ArrayBuffer {
  const buffer = new ArrayBuffer(46)
  const bytes = new Uint8Array(buffer)
  const view = new DataView(buffer)
  const writeFourCc = (offset: number, value: string) => {
    for (let index = 0; index < 4; index += 1) bytes[offset + index] = value.charCodeAt(index)
  }
  writeFourCc(0, 'RIFF')
  view.setUint32(4, 38, true)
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
  view.setUint32(40, 2, true)
  return buffer
}

describe('Qwen-Audio voice clone adapter', () => {
  beforeEach(() => {
    vi.stubEnv('DASHSCOPE_API_KEY', 'test-key')
    vi.stubEnv('DASHSCOPE_BASE_URL', BASE_URL)
    vi.stubEnv('DASHSCOPE_QWEN_AUDIO_OUTPUT_HOST', 'audio.example')
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })

  it('sends only the documented Qwen-Audio enrollment fields', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({
      output: { voice_id: 'qwen-audio-voice-1' },
      usage: { count: 1 },
      request_id: 'request-create-1',
    }))
    vi.stubGlobal('fetch', fetchMock)

    await expect(registerQwenAudioVoice({
      signedAudioUrl: 'https://storage.example/sample.wav?token=private-token',
      prefix: 'a47Ab12Cd3',
      languageHint: 'ms',
      deadlineMs: Date.now() + 30_000,
    })).resolves.toEqual({
      voiceId: 'qwen-audio-voice-1',
      model: 'qwen-audio-3.0-tts-flash',
      status: 'deploying',
      requestId: 'request-create-1',
    })

    expect(fetchMock).toHaveBeenCalledOnce()
    expect(fetchMock).toHaveBeenCalledWith(
      `${BASE_URL}/services/audio/tts/customization`,
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({
          model: 'voice-enrollment',
          input: {
            action: 'create_voice',
            target_model: 'qwen-audio-3.0-tts-flash',
            prefix: 'a47Ab12Cd3',
            url: 'https://storage.example/sample.wav?token=private-token',
            language_hints: ['ms'],
            max_prompt_audio_length: 20,
            enable_preprocess: true,
            enable_volume_normalization: 'false',
          },
        }),
      }),
    )
  })

  it('rejects a prefix that is not exactly 10 alphanumeric characters before fetch', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    await expect(registerQwenAudioVoice({
      signedAudioUrl: 'https://storage.example/sample.wav?token=private-token',
      prefix: 'a47_bad',
      languageHint: 'en',
      deadlineMs: Date.now() + 30_000,
    })).rejects.toMatchObject({ code: 'VALIDATION', providerRequestStarted: false })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it.each([
    ['DEPLOYING', 'deploying'],
    ['OK', 'ok'],
    ['UNDEPLOYED', 'rejected'],
    ['NEW_PROVIDER_STATE', 'unknown'],
  ] as const)('maps provider status %s to %s', async (providerStatus, status) => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({
      output: {
        status: providerStatus,
        target_model: 'qwen-audio-3.0-tts-flash',
        resource_link: 'https://provider.example/private-resource',
      },
      usage: { count: 1 },
      request_id: `request-${providerStatus}`,
    })))

    await expect(queryQwenAudioVoice({ voiceId: 'voice-1' })).resolves.toEqual({
      status,
      requestId: `request-${providerStatus}`,
    })
  })

  it('classifies only the structured missing-voice response as absence', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({
      code: 'BadRequest.VoiceNotFound',
      message: 'missing-voice and provider internals',
    }, 400)))

    await expect(deleteQwenAudioVoice('missing-voice'))
      .rejects.toMatchObject({ code: 'VOICE_NOT_FOUND', message: 'DashScope voice does not exist.' })
  })

  it('does not expose provider bodies or signed URLs in adapter errors', async () => {
    const privateUrl = 'https://storage.example/sample.wav?token=private-token'
    const providerMessage = `Could not fetch ${privateUrl}`
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({
      code: 'InvalidParameter.AudioUrl',
      message: providerMessage,
      request_id: 'request-error-1',
    }, 400)))

    const error = await registerQwenAudioVoice({
      signedAudioUrl: privateUrl,
      prefix: 'a47Ab12Cd3',
      languageHint: 'en',
      deadlineMs: Date.now() + 30_000,
    }).catch((caught: unknown) => caught)

    expect(error).toMatchObject({
      code: 'VALIDATION',
      status: 400,
      providerCode: 'InvalidParameter.AudioUrl',
      requestId: 'request-error-1',
    })
    expect(String(error)).not.toContain(privateUrl)
    expect(String(error)).not.toContain(providerMessage)
  })

  it('drops malformed provider metadata instead of reflecting it into diagnostics', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({
      code: 'Invalid Parameter: https://private.example/token',
      message: 'private provider detail',
      request_id: 'request/id?secret=true',
    }, 400)))

    const error = await registerQwenAudioVoice({
      signedAudioUrl: 'https://storage.example/sample.wav?token=private-token',
      prefix: 'a47Ab12Cd3',
      languageHint: 'en',
      deadlineMs: Date.now() + 30_000,
    }).catch((caught: unknown) => caught)

    expect(error).toMatchObject({ code: 'VALIDATION', providerCode: undefined, requestId: undefined })
    expect(String(error)).not.toContain('private provider detail')
    expect(String(error)).not.toContain('private.example')
  })

  it('does not retain raw transport failures that could contain a signed URL', async () => {
    const privateUrl = 'https://storage.example/sample.wav?token=private-token'
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError(`fetch failed for ${privateUrl}`)))

    const error = await registerQwenAudioVoice({
      signedAudioUrl: privateUrl,
      prefix: 'a47Ab12Cd3',
      languageHint: 'en',
      deadlineMs: Date.now() + 30_000,
    }).catch((caught: unknown) => caught)

    expect(error).toMatchObject({ code: 'PROVIDER', message: 'DashScope voice registration failed.' })
    expect(error).not.toHaveProperty('cause')
    expect(String(error)).not.toContain(privateUrl)
  })

  it.each([null, [], 'invalid'])('rejects a successful non-object provider response safely', async (body) => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse(body)))

    await expect(queryQwenAudioVoice({ voiceId: 'voice-1' })).rejects.toMatchObject({
      code: 'PROVIDER',
      message: 'DashScope voice status query returned an invalid response.',
    })
  })

  it('uses the configured Singapore base URL and rejects a non-provider host', async () => {
    vi.stubEnv('DASHSCOPE_BASE_URL', 'https://untrusted.example/api/v1')
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    await expect(queryQwenAudioVoice({ voiceId: 'voice-1' }))
      .rejects.toMatchObject({ code: 'CONFIG', providerRequestStarted: false })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('returns only a valid PCM WAV from Qwen-Audio synthesis', async () => {
    const audio = pcmWav()
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonResponse({
        output: { audio: { url: 'http://audio.example/result.wav?token=private' } },
        request_id: 'request-synthesis-1',
      }))
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        arrayBuffer: async () => audio,
      } as Response)
    vi.stubGlobal('fetch', fetchMock)

    await expect(synthesizeQwenAudioCloneSpeech({
      text: 'Selamat pagi',
      voiceId: 'voice-1',
      deadlineMs: Date.now() + 30_000,
    })).resolves.toEqual({ audioBuffer: audio, requestId: 'request-synthesis-1' })

    expect(fetchMock.mock.calls[0][0]).toBe(`${BASE_URL}/services/audio/tts/SpeechSynthesizer`)
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toEqual({
      model: 'qwen-audio-3.0-tts-flash',
      input: {
        text: 'Selamat pagi',
        voice: 'voice-1',
        format: 'wav',
        sample_rate: 24_000,
      },
    })
    expect(fetchMock.mock.calls[1][0]).toBe('https://audio.example/result.wav?token=private')
  })

  it('rejects provider audio that is not compatible with the Voice Studio WAV contract', async () => {
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(jsonResponse({
        output: { audio: { url: 'https://audio.example/result.mp3' } },
        request_id: 'request-synthesis-2',
      }))
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        arrayBuffer: async () => new TextEncoder().encode('not a wav').buffer,
      } as Response))

    await expect(synthesizeQwenAudioCloneSpeech({ text: 'Hello', voiceId: 'voice-1' }))
      .rejects.toMatchObject({ code: 'PROVIDER', message: 'DashScope returned incompatible voice audio.' })
  })

  it('rejects an unapproved Qwen-Audio output host before fetching the provider URL', async () => {
    const unapprovedUrl = 'https://unapproved.example/private/result.wav?token=provider-secret'
    const fetchMock = vi.fn().mockResolvedValueOnce(jsonResponse({
      output: { audio: { url: unapprovedUrl } },
      request_id: 'request-synthesis-unapproved',
    }))
    vi.stubGlobal('fetch', fetchMock)

    const error = await synthesizeQwenAudioCloneSpeech({
      text: 'Hello',
      voiceId: 'voice-1',
      deadlineMs: Date.now() + 30_000,
    }).catch((caught: unknown) => caught)

    expect(error).toMatchObject({
      code: 'PROVIDER',
      message: 'DashScope returned an unapproved voice audio URL.',
    })
    expect(fetchMock).toHaveBeenCalledOnce()
    expect(String(error)).not.toContain(unapprovedUrl)
  })

  it.each([
    'https://user:pass@audio.example/result.wav',
    'https://audio.example:8443/result.wav',
    'ftp://audio.example/result.wav',
    'https://audio.example.evil.test/result.wav',
  ])('rejects unsafe Qwen-Audio output URL %s before download', async (unsafeUrl) => {
    const fetchMock = vi.fn().mockResolvedValueOnce(jsonResponse({
      output: { audio: { url: unsafeUrl } },
      request_id: 'request-synthesis-unsafe',
    }))
    vi.stubGlobal('fetch', fetchMock)

    await expect(synthesizeQwenAudioCloneSpeech({ text: 'Hello', voiceId: 'voice-1' }))
      .rejects.toMatchObject({ code: 'PROVIDER', message: 'DashScope returned an unapproved voice audio URL.' })
    expect(fetchMock).toHaveBeenCalledOnce()
  })

  it('requires an exact configured Qwen-Audio output host before synthesis starts', async () => {
    vi.stubEnv('DASHSCOPE_QWEN_AUDIO_OUTPUT_HOST', '')
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    await expect(synthesizeQwenAudioCloneSpeech({ text: 'Hello', voiceId: 'voice-1' }))
      .rejects.toMatchObject({ code: 'CONFIG', providerRequestStarted: false })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it.each(['*.aliyuncs.com', '127.0.0.1', 'audio..example'])(
    'rejects non-exact or non-DNS output host configuration %s',
    async (configuredHost) => {
      vi.stubEnv('DASHSCOPE_QWEN_AUDIO_OUTPUT_HOST', configuredHost)
      const fetchMock = vi.fn()
      vi.stubGlobal('fetch', fetchMock)

      await expect(synthesizeQwenAudioCloneSpeech({ text: 'Hello', voiceId: 'voice-1' }))
        .rejects.toMatchObject({ code: 'CONFIG', providerRequestStarted: false })
      expect(fetchMock).not.toHaveBeenCalled()
    },
  )

  it('dispatches deletion and synthesis through the selected adapter', async () => {
    const audio = pcmWav()
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ output: {}, usage: { count: 1 }, request_id: 'delete-1' }))
      .mockResolvedValueOnce(jsonResponse({
        output: { audio: { url: 'https://audio.example/result.wav' } }, request_id: 'synthesis-1',
      }))
      .mockResolvedValueOnce({ ok: true, status: 200, arrayBuffer: async () => audio } as Response)
    vi.stubGlobal('fetch', fetchMock)

    const adapter = getDashScopeVoiceCloneAdapter('qwen_audio')
    await expect(adapter.deleteVoice('voice-1')).resolves.toBe('delete-1')
    await expect(adapter.synthesize({ text: 'Hello', voiceId: 'voice-1' }))
      .resolves.toMatchObject({ requestId: 'synthesis-1' })

    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toEqual({
      model: 'voice-enrollment',
      input: { action: 'delete_voice', voice_id: 'voice-1' },
    })
    expect(JSON.parse(String(fetchMock.mock.calls[1][1]?.body))).toEqual({
      model: 'qwen-audio-3.0-tts-flash',
      input: { text: 'Hello', voice: 'voice-1', format: 'wav', sample_rate: 24_000 },
    })
    expect(fetchMock.mock.calls[1][0]).toBe(`${BASE_URL}/services/audio/tts/SpeechSynthesizer`)
  })
})
