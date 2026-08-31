import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const {
  MockDashScopeTtsRequestError,
  mockCloneAdapter,
  mockCloneSynthesis,
  mockDashscopeSynthesis,
  mockIlmuSynthesis,
  mockQwenAudioSynthesis,
} = vi.hoisted(() => ({
  MockDashScopeTtsRequestError: class MockDashScopeTtsRequestError extends Error {
    constructor(message: string, public readonly diagnostic: unknown) {
      super(message)
    }
  },
  mockCloneAdapter: vi.fn(),
  mockCloneSynthesis: vi.fn(),
  mockDashscopeSynthesis: vi.fn(),
  mockIlmuSynthesis: vi.fn(),
  mockQwenAudioSynthesis: vi.fn(),
}))

vi.mock('../dashscope-tts', () => ({
  DashScopeTtsRequestError: MockDashScopeTtsRequestError,
  getDashScopeVoiceCloneAdapter: (providerAdapter: 'qwen_tts_legacy' | 'qwen_audio') => {
    mockCloneAdapter(providerAdapter)
    return {
      deleteVoice: vi.fn(),
      synthesize: providerAdapter === 'qwen_tts_legacy'
        ? mockCloneSynthesis
        : mockQwenAudioSynthesis,
    }
  },
  synthesizeCloneSpeech: mockCloneSynthesis,
  synthesizeSpeech: mockDashscopeSynthesis,
}))
vi.mock('../ilmu-tts', () => ({ ilmuSynthesize: mockIlmuSynthesis }))

import {
  StudioVoiceSynthesisError,
  synthesizeStudioVoice,
  type ResolvedStudioVoice,
} from '../studio-voice-synthesis'
import {
  chunkTextForTTS,
  concatenateWavBuffers,
  generateSilence,
  parsePcmWav,
  wavDurationSec,
} from '../audio-utils'

const CLONE = {
  type: 'clone' as const,
  dashscopeVoiceId: 'clone-provider-1',
  model: 'qwen3-tts-vc-2026-01-22',
  providerAdapter: 'qwen_tts_legacy' as const,
}

const DASHSCOPE = {
  type: 'dashscope' as const,
  voiceId: 'Neil',
  model: 'qwen3-tts-flash',
} satisfies ResolvedStudioVoice

function writeFourCc(bytes: Uint8Array, offset: number, value: string) {
  for (let index = 0; index < 4; index++) bytes[offset + index] = value.charCodeAt(index)
}

function pcmWav({
  sampleRate = 24_000,
  channels = 1,
  bitsPerSample = 16,
  dataBytes = 48_000,
  junkBytes = 0,
}: {
  sampleRate?: number
  channels?: number
  bitsPerSample?: number
  dataBytes?: number
  junkBytes?: number
} = {}): ArrayBuffer {
  const paddedJunkBytes = junkBytes + (junkBytes % 2)
  const dataOffset = 36 + (junkBytes > 0 ? 8 + paddedJunkBytes : 0)
  const totalBytes = dataOffset + 8 + dataBytes
  const buffer = new ArrayBuffer(totalBytes)
  const bytes = new Uint8Array(buffer)
  const view = new DataView(buffer)
  const bytesPerSample = bitsPerSample / 8
  const blockAlign = channels * bytesPerSample

  writeFourCc(bytes, 0, 'RIFF')
  view.setUint32(4, totalBytes - 8, true)
  writeFourCc(bytes, 8, 'WAVE')
  writeFourCc(bytes, 12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, channels, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * blockAlign, true)
  view.setUint16(32, blockAlign, true)
  view.setUint16(34, bitsPerSample, true)

  if (junkBytes > 0) {
    writeFourCc(bytes, 36, 'JUNK')
    view.setUint32(40, junkBytes, true)
  }
  writeFourCc(bytes, dataOffset, 'data')
  view.setUint32(dataOffset + 4, dataBytes, true)
  bytes.fill(0x3f, dataOffset + 8)
  return buffer
}

function appendRiffChunk(
  wav: ArrayBuffer,
  chunkId: string,
  payload: Uint8Array,
  includeInDeclaredSize = true,
): ArrayBuffer {
  const paddedPayloadBytes = payload.byteLength + (payload.byteLength % 2)
  const result = new ArrayBuffer(wav.byteLength + 8 + paddedPayloadBytes)
  const bytes = new Uint8Array(result)
  const view = new DataView(result)
  bytes.set(new Uint8Array(wav))
  writeFourCc(bytes, wav.byteLength, chunkId)
  view.setUint32(wav.byteLength + 4, payload.byteLength, true)
  bytes.set(payload, wav.byteLength + 8)
  if (includeInDeclaredSize) view.setUint32(4, result.byteLength - 8, true)
  return result
}

function expectStudioError(error: unknown, code: StudioVoiceSynthesisError['code']) {
  expect(error).toBeInstanceOf(StudioVoiceSynthesisError)
  expect(error).toMatchObject({ code })
}

describe('synthesizeStudioVoice', () => {
  beforeEach(() => {
    mockCloneSynthesis.mockReset()
    mockCloneAdapter.mockReset()
    mockDashscopeSynthesis.mockReset()
    mockIlmuSynthesis.mockReset()
    mockQwenAudioSynthesis.mockReset()
  })

  afterEach(() => vi.restoreAllMocks())

  it('routes stock voices to the existing ILMU MP3 path', async () => {
    const audio = new ArrayBuffer(1_024)
    const deadlineMs = Date.now() + 30_000
    mockIlmuSynthesis.mockResolvedValue(audio)

    const result = await synthesizeStudioVoice(
      'Hello',
      { type: 'stock', voiceId: 'voice_1' },
      deadlineMs,
    )

    expect(mockIlmuSynthesis).toHaveBeenCalledWith('Hello', 'voice_1', 'mp3', { deadlineMs })
    expect(result).toEqual({
      audio,
      extension: 'mp3',
      contentType: 'audio/mpeg',
      durationSec: null,
      providerModel: 'ilmu-tts-v2',
    })
  })

  it('returns a single clone chunk as WAV with metadata-derived duration', async () => {
    const audio = pcmWav({ dataBytes: 24_000 })
    const deadlineMs = Date.now() + 30_000
    mockCloneSynthesis.mockResolvedValue({ audioBuffer: audio, requestId: 'request-1' })

    const result = await synthesizeStudioVoice('Hello', CLONE, deadlineMs)

    expect(mockCloneSynthesis).toHaveBeenCalledWith({
      text: 'Hello',
      voiceId: 'clone-provider-1',
      deadlineMs,
    })
    expect(result).toMatchObject({
      audio,
      extension: 'wav',
      contentType: 'audio/wav',
      durationSec: 0.5,
      providerModel: 'qwen3-tts-vc-2026-01-22',
    })
  })

  it('routes legacy clones only through the stored legacy adapter', async () => {
    const deadlineMs = Date.now() + 30_000
    mockCloneSynthesis.mockResolvedValue({ audioBuffer: pcmWav(), requestId: 'legacy-request' })

    await synthesizeStudioVoice('Legacy clone text', {
      type: 'clone',
      dashscopeVoiceId: 'legacy-1',
      model: 'qwen3-tts-vc-2026-01-22',
      providerAdapter: 'qwen_tts_legacy',
    }, deadlineMs)

    expect(mockCloneAdapter).toHaveBeenCalledWith('qwen_tts_legacy')
    expect(mockCloneSynthesis).toHaveBeenCalledWith({
      text: 'Legacy clone text',
      voiceId: 'legacy-1',
      deadlineMs,
    })
    expect(mockQwenAudioSynthesis).not.toHaveBeenCalled()
  })

  it('routes Qwen-Audio clones only through the stored Qwen-Audio adapter', async () => {
    const deadlineMs = Date.now() + 30_000
    mockQwenAudioSynthesis.mockResolvedValue({ audioBuffer: pcmWav(), requestId: 'audio-request' })

    await synthesizeStudioVoice('Qwen Audio clone text', {
      type: 'clone',
      dashscopeVoiceId: 'audio-1',
      model: 'qwen-audio-3.0-tts-flash',
      providerAdapter: 'qwen_audio',
    }, deadlineMs)

    expect(mockCloneAdapter).toHaveBeenCalledWith('qwen_audio')
    expect(mockQwenAudioSynthesis).toHaveBeenCalledWith({
      text: 'Qwen Audio clone text',
      voiceId: 'audio-1',
      deadlineMs,
    })
    expect(mockCloneSynthesis).not.toHaveBeenCalled()
  })

  it('rejects an adapter/model mismatch before either clone provider is called', async () => {
    const error = await synthesizeStudioVoice('Mismatch', {
      type: 'clone',
      dashscopeVoiceId: 'audio-1',
      model: 'qwen3-tts-vc-2026-01-22',
      providerAdapter: 'qwen_audio',
    }, Date.now() + 30_000).catch((caught) => caught)

    expectStudioError(error, 'PROVIDER')
    expect(mockCloneSynthesis).not.toHaveBeenCalled()
    expect(mockQwenAudioSynthesis).not.toHaveBeenCalled()
  })

  it('chunks at sentence boundaries under 500 characters and concatenates valid WAV output', async () => {
    const text = 'This is a complete sentence. '.repeat(45).trim()
    const deadlineMs = Date.now() + 30_000
    mockCloneSynthesis.mockImplementation(async () => ({
      audioBuffer: pcmWav({ dataBytes: 4_800, junkBytes: 3 }),
      requestId: 'request-1',
    }))

    const result = await synthesizeStudioVoice(text, CLONE, deadlineMs)
    const calls = mockCloneSynthesis.mock.calls.map(([options]) => options)
    const parsed = parsePcmWav(result.audio)

    expect(calls.length).toBeGreaterThan(1)
    expect(calls.every((options) => options.text.length <= 500)).toBe(true)
    expect(calls.slice(0, -1).every((options) => /[.!?]$/.test(options.text))).toBe(true)
    expect(calls.every((options) => options.deadlineMs === deadlineMs)).toBe(true)
    expect(parsed.dataSize).toBe(calls.length * 4_800)
    expect(result.audio.byteLength).toBe(44 + calls.length * 4_800)
    expect(result.durationSec).toBe(calls.length / 10)
  })

  it('falls back to whole-word boundaries when no sentence boundary is available', async () => {
    const text = Array.from({ length: 240 }, (_, index) => `word${index}`).join(' ')
    mockCloneSynthesis.mockImplementation(async () => ({
      audioBuffer: pcmWav({ dataBytes: 4_800 }),
      requestId: 'request-1',
    }))

    await synthesizeStudioVoice(text, CLONE, Date.now() + 30_000)
    const chunks = mockCloneSynthesis.mock.calls.map(([options]) => options.text as string)

    expect(chunks.length).toBeGreaterThan(1)
    expect(chunks.every((chunk) => chunk.length <= 500)).toBe(true)
    expect(chunks.join(' ')).toBe(text)
  })

  it('rejects clone chunks whose PCM formats do not match', async () => {
    mockCloneSynthesis
      .mockResolvedValueOnce({ audioBuffer: pcmWav({ sampleRate: 24_000 }), requestId: 'one' })
      .mockResolvedValueOnce({ audioBuffer: pcmWav({ sampleRate: 16_000 }), requestId: 'two' })

    const error = await synthesizeStudioVoice('Sentence. '.repeat(70), CLONE, Date.now() + 30_000)
      .catch((caught) => caught)

    expectStudioError(error, 'INVALID_AUDIO')
    expect((error as Error).message).not.toContain('clone-provider-1')
  })

  it('fails before starting the next clone chunk when the shared deadline is exhausted', async () => {
    let now = 1_000
    vi.spyOn(Date, 'now').mockImplementation(() => now)
    mockCloneSynthesis.mockImplementationOnce(async () => {
      now = 2_001
      return { audioBuffer: pcmWav(), requestId: 'one' }
    })

    const error = await synthesizeStudioVoice('Sentence. '.repeat(70), CLONE, 2_000)
      .catch((caught) => caught)

    expectStudioError(error, 'TIMEOUT')
    expect(mockCloneSynthesis).toHaveBeenCalledTimes(1)
  })

  it('translates provider aborts into a controlled timeout without leaking provider details', async () => {
    mockCloneSynthesis.mockRejectedValue(new DOMException('secret provider timeout detail', 'AbortError'))

    const error = await synthesizeStudioVoice('Hello', CLONE, Date.now() + 30_000)
      .catch((caught) => caught)

    expectStudioError(error, 'TIMEOUT')
    expect((error as Error).message).not.toMatch(/secret|DashScope|clone-provider-1/i)
  })

  it('rejects oversized clone input before calling a provider', async () => {
    const error = await synthesizeStudioVoice('x'.repeat(6_001), CLONE, Date.now() + 30_000)
      .catch((caught) => caught)

    expectStudioError(error, 'INPUT_LIMIT')
    expect(mockCloneSynthesis).not.toHaveBeenCalled()
  })

  it('rejects clone input that would exceed the conservative chunk count', async () => {
    const error = await synthesizeStudioVoice('word '.repeat(1_040).trim(), CLONE, Date.now() + 30_000)
      .catch((caught) => caught)

    expectStudioError(error, 'CHUNK_LIMIT')
    expect(mockCloneSynthesis).not.toHaveBeenCalled()
  })

  it('rejects clone audio before it can exceed the private bucket output cap', async () => {
    mockCloneSynthesis.mockResolvedValue({
      audioBuffer: pcmWav({ dataBytes: 24 * 1_024 * 1_024 }),
      requestId: 'request-1',
    })

    const error = await synthesizeStudioVoice('Hello', CLONE, Date.now() + 30_000)
      .catch((caught) => caught)

    expectStudioError(error, 'OUTPUT_LIMIT')
  })

  it('does not expose raw provider failures through the adapter error', async () => {
    mockCloneSynthesis.mockRejectedValue(new Error('upstream echoed clone-provider-1 and account secret'))

    const error = await synthesizeStudioVoice('Hello', CLONE, Date.now() + 30_000)
      .catch((caught) => caught)

    expectStudioError(error, 'PROVIDER')
    expect((error as Error).message).not.toMatch(/upstream|clone-provider-1|account secret/i)
  })

  it('synthesizes curated DashScope voices in bounded WAV chunks', async () => {
    const deadlineMs = Date.now() + 30_000
    mockDashscopeSynthesis.mockImplementation(async () => ({
      audioBuffer: pcmWav({ dataBytes: 4_800 }),
      requestId: 'request-1',
    }))

    const result = await synthesizeStudioVoice('Sentence. '.repeat(80), DASHSCOPE, deadlineMs)

    const calls = mockDashscopeSynthesis.mock.calls.map(([options]) => options)
    expect(calls.length).toBeGreaterThan(1)
    expect(calls.every((options) => options.model === 'qwen3-tts-flash')).toBe(true)
    expect(calls.every((options) => options.voice === 'Neil')).toBe(true)
    expect(calls.every((options) => options.text.length <= 600)).toBe(true)
    expect(calls.every((options) => options.deadlineMs === deadlineMs)).toBe(true)
    expect(result).toMatchObject({
      extension: 'wav',
      contentType: 'audio/wav',
      providerModel: 'qwen3-tts-flash',
    })
  })

  it('rejects a non-Flash DashScope model before a provider request', async () => {
    const malformedVoice = {
      type: 'dashscope',
      voiceId: 'Neil',
      model: 'ilmu-tts-v2',
    } as unknown as ResolvedStudioVoice

    const error = await synthesizeStudioVoice('x'.repeat(1_000), malformedVoice, Date.now() + 30_000)
      .catch((caught) => caught)

    expectStudioError(error, 'PROVIDER')
    expect(mockDashscopeSynthesis).not.toHaveBeenCalled()
    expect((error as Error).message).not.toMatch(/ilmu|Neil|1_000/i)
  })

  it('translates DashScope aborts into a controlled timeout', async () => {
    mockDashscopeSynthesis.mockRejectedValue(new DOMException('secret provider timeout detail', 'AbortError'))

    const error = await synthesizeStudioVoice('Hello', DASHSCOPE, Date.now() + 30_000)
      .catch((caught) => caught)

    expect(mockDashscopeSynthesis).toHaveBeenCalledTimes(1)
    expectStudioError(error, 'TIMEOUT')
    expect((error as Error).message).not.toMatch(/secret|DashScope|Neil/i)
  })

  it('redacts raw DashScope provider failures', async () => {
    mockDashscopeSynthesis.mockRejectedValue(new Error('upstream echoed Neil and account secret'))

    const error = await synthesizeStudioVoice('Hello', DASHSCOPE, Date.now() + 30_000)
      .catch((caught) => caught)

    expect(mockDashscopeSynthesis).toHaveBeenCalledTimes(1)
    expectStudioError(error, 'PROVIDER')
    expect((error as Error).message).not.toMatch(/upstream|Neil|account secret/i)
  })

  it('rejects DashScope chunks whose PCM formats do not match', async () => {
    mockDashscopeSynthesis
      .mockResolvedValueOnce({ audioBuffer: pcmWav({ sampleRate: 24_000 }), requestId: 'one' })
      .mockResolvedValueOnce({ audioBuffer: pcmWav({ sampleRate: 16_000 }), requestId: 'two' })

    const error = await synthesizeStudioVoice('Sentence. '.repeat(80), DASHSCOPE, Date.now() + 30_000)
      .catch((caught) => caught)

    expectStudioError(error, 'INVALID_AUDIO')
  })

  it('stops before a second DashScope chunk when the propagated deadline expires', async () => {
    let now = 1_000
    vi.spyOn(Date, 'now').mockImplementation(() => now)
    mockDashscopeSynthesis.mockImplementationOnce(async () => {
      now = 2_001
      return { audioBuffer: pcmWav(), requestId: 'one' }
    })

    const error = await synthesizeStudioVoice('Sentence. '.repeat(80), DASHSCOPE, 2_000)
      .catch((caught) => caught)

    expectStudioError(error, 'TIMEOUT')
    expect(mockDashscopeSynthesis).toHaveBeenCalledTimes(1)
    expect(mockDashscopeSynthesis).toHaveBeenCalledWith(expect.objectContaining({ deadlineMs: 2_000 }))
  })
})

describe('canonical PCM WAV helpers', () => {
  it('derives fractional duration from the fmt byte rate and data chunk size', () => {
    const wav = pcmWav({ sampleRate: 16_000, dataBytes: 12_000, junkBytes: 5 })
    expect(wavDurationSec(wav)).toBe(0.375)
  })

  it('builds valid matching silence from a WAV with non-canonical metadata chunks', () => {
    const silence = generateSilence(pcmWav({ sampleRate: 16_000, junkBytes: 5 }), 0.25)
    const parsed = parsePcmWav(silence)

    expect(parsed).toMatchObject({ sampleRate: 16_000, channels: 1, bitsPerSample: 16 })
    expect(wavDurationSec(silence)).toBe(0.25)
  })

  it('rejects a duplicate fmt chunk instead of accepting an ambiguous format', () => {
    const duplicateFmt = appendRiffChunk(pcmWav(), 'fmt ', new Uint8Array(pcmWav(), 20, 16))
    expect(() => parsePcmWav(duplicateFmt)).toThrow(/duplicate fmt/i)
  })

  it('rejects a duplicate data chunk instead of silently dropping later audio', () => {
    const duplicateData = appendRiffChunk(pcmWav(), 'data', new Uint8Array([1, 2, 3, 4]))
    expect(() => concatenateWavBuffers([pcmWav(), duplicateData])).toThrow(/duplicate data/i)
  })

  // The parser is strict about FORMAT and tolerant about LENGTH. Bytes past the declared RIFF end are
  // outside the file by definition, and every real WAV reader ignores them — refusing them would fail
  // a generation the user has already been charged for over a header quirk that costs nothing.
  it('ignores a chunk sitting entirely outside the declared RIFF boundary', () => {
    const outsideRiff = appendRiffChunk(pcmWav(), 'JUNK', new Uint8Array([1, 2, 3, 4]), false)
    expect(parsePcmWav(outsideRiff)).toMatchObject({ audioFormat: 1, dataOffset: 44 })
  })

  it('ignores trailing structural bytes outside the declared RIFF boundary', () => {
    const wav = pcmWav()
    const withTrailingBytes = new Uint8Array(wav.byteLength + 4)
    withTrailingBytes.set(new Uint8Array(wav))
    writeFourCc(withTrailingBytes, wav.byteLength, 'JUNK')
    expect(parsePcmWav(withTrailingBytes.buffer)).toMatchObject({ audioFormat: 1, dataOffset: 44 })
  })

  it('uses the frames actually present when a data chunk declares more than the buffer holds', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const truncated = pcmWav({ dataBytes: 4 })
    new DataView(truncated).setUint32(40, 8, true)

    // A streaming provider writes its length before it knows it. Clamp to what arrived — but SAY so,
    // otherwise a provider that starts truncating everything looks like a healthy day.
    expect(parsePcmWav(truncated)).toMatchObject({ dataSize: 4 })
    expect(concatenateWavBuffers([truncated]).byteLength).toBe(48)
    expect(warn).toHaveBeenCalled()
  })

  it('still rejects a data chunk whose declared length leaves no whole frame', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const empty = pcmWav({ dataBytes: 0 })
    new DataView(empty).setUint32(40, 64, true)
    expect(() => parsePcmWav(empty)).toThrow(/no complete audio frame/i)
  })

  it('canonicalizes one valid WAV while preserving its duration and audio bytes', () => {
    const input = pcmWav({ dataBytes: 4_800, junkBytes: 5 })
    const output = concatenateWavBuffers([input])
    const view = new DataView(output)

    expect(output.byteLength).toBe(4_844)
    expect(view.getUint32(4, true)).toBe(4_836)
    expect(String.fromCharCode(...new Uint8Array(output, 36, 4))).toBe('data')
    expect(view.getUint32(40, true)).toBe(4_800)
    expect(new Uint8Array(output, 44, 4)).toEqual(new Uint8Array([0x3f, 0x3f, 0x3f, 0x3f]))
    expect(wavDurationSec(output)).toBe(0.1)
  })

  it('rejects a non-PCM WAV instead of treating its payload as concatenable PCM', () => {
    const wav = pcmWav()
    new DataView(wav).setUint16(20, 3, true)
    expect(() => concatenateWavBuffers([wav, wav])).toThrow(/PCM WAV/i)
  })

  it.each([
    ['channels', pcmWav({ channels: 2 })],
    ['bit depth', pcmWav({ bitsPerSample: 24 })],
    ['data layout', (() => {
      const wav = pcmWav()
      new DataView(wav).setUint16(32, 4, true)
      return wav
    })()],
  ])('rejects a %s mismatch during concatenation', (_field, mismatched) => {
    expect(() => concatenateWavBuffers([pcmWav(), mismatched])).toThrow(/PCM WAV/i)
  })
})

describe('Unicode-safe TTS chunking', () => {
  it('rejects maxChars of 1 at the public boundary', () => {
    expect(() => chunkTextForTTS('x', 1)).toThrow(/integer.*at least 2/i)
  })

  it.each([
    ['zero', 0],
    ['negative', -1],
    ['fractional', 2.5],
    ['NaN', Number.NaN],
    ['infinite', Number.POSITIVE_INFINITY],
  ])('rejects a %s maxChars value', (_label, maxChars) => {
    expect(() => chunkTextForTTS('x', maxChars)).toThrow(/integer.*at least 2/i)
  })

  it('chunks emoji normally at the minimum complete-code-point boundary', () => {
    const input = '😀'.repeat(2)
    const chunks = chunkTextForTTS(input, 2)

    expect(chunks).toEqual(['😀', '😀'])
    expect(chunks.join('')).toBe(input)
  })

  it.each([
    ['emoji', `A${'😀'.repeat(300)}`],
    ['supplementary CJK', `文${'𠀀'.repeat(300)}`],
  ])('does not split a %s surrogate pair at the hard 500-unit boundary', (_label, input) => {
    const chunks = chunkTextForTTS(input, 500)

    expect(chunks.length).toBeGreaterThan(1)
    expect(chunks.every((chunk) => chunk.length <= 500)).toBe(true)
    expect(chunks.join('')).toBe(input)
    for (const chunk of chunks) {
      const firstCodeUnit = chunk.charCodeAt(0)
      const lastCodeUnit = chunk.charCodeAt(chunk.length - 1)
      expect(firstCodeUnit >= 0xdc00 && firstCodeUnit <= 0xdfff).toBe(false)
      expect(lastCodeUnit >= 0xd800 && lastCodeUnit <= 0xdbff).toBe(false)
    }
  })
})
