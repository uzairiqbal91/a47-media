import { describe, expect, it } from 'vitest'

import { parsePcmWav } from '@/lib/ai/audio-utils'
import {
  encodeMonoPcmWav,
  inspectBrowserVoiceSample,
  mixAudioChannels,
  normalizeBrowserVoiceSample,
  resampleMonoPcm,
  type BrowserAudioDecoder,
} from '../browser-pcm-wav'

describe('browser voice sample normalization', () => {
  it('mixes channels without amplifying or discarding either side', () => {
    expect([...mixAudioChannels([
      new Float32Array([1, 0.5, -1]),
      new Float32Array([-1, 0.5, 1]),
    ])]).toEqual([0, 0.5, 0])
  })

  it('resamples mono PCM to the requested frame rate', () => {
    expect([...resampleMonoPcm(new Float32Array([0, 0.5, 1, 0.5]), 4, 2)]).toEqual([0, 1])
  })

  it('encodes a canonical mono 16-bit PCM WAV', () => {
    const wav = encodeMonoPcmWav(new Float32Array([-1, -0.5, 0, 0.5, 1]), 24_000)
    const info = parsePcmWav(wav)
    const samples = new Int16Array(wav.slice(info.dataOffset, info.dataOffset + info.dataSize))

    expect(info).toMatchObject({ channels: 1, sampleRate: 24_000, bitsPerSample: 16, dataSize: 10 })
    expect([...samples]).toEqual([-32_768, -16_384, 0, 16_384, 32_767])
  })

  it('measures documented uploads without changing their bytes', async () => {
    const file = new File(['original'], 'sample.mp3', { type: 'audio/mpeg' })
    const decode: BrowserAudioDecoder = async () => ({
      sampleRate: 24_000,
      channels: [new Float32Array(24_000 * 12)],
    })

    await expect(inspectBrowserVoiceSample(file, decode)).resolves.toEqual({ durationSeconds: 12 })
    expect(await file.text()).toBe('original')
  })

  it('converts browser-only audio to 24 kHz mono WAV and reports duration', async () => {
    const decode: BrowserAudioDecoder = async () => ({
      sampleRate: 48_000,
      channels: [new Float32Array(48_000 * 10).fill(0.25), new Float32Array(48_000 * 10).fill(-0.25)],
    })

    const result = await normalizeBrowserVoiceSample(
      new File(['webm'], 'recording.webm', { type: 'audio/webm' }),
      decode,
    )
    const wav = await result.file.arrayBuffer()

    expect(result.durationSeconds).toBe(10)
    expect(result.file.name).toBe('recording.wav')
    expect(result.file.type).toBe('audio/wav')
    expect(parsePcmWav(wav)).toMatchObject({ channels: 1, sampleRate: 24_000, dataSize: 480_000 })
  })

  it.each([9.99, 60.01])('rejects a decoded duration outside the 10–60 second contract: %s', async (seconds) => {
    const sampleRate = 100
    const decode: BrowserAudioDecoder = async () => ({
      sampleRate,
      channels: [new Float32Array(Math.round(sampleRate * seconds))],
    })

    await expect(inspectBrowserVoiceSample(
      new File(['audio'], 'sample.mp3', { type: 'audio/mpeg' }),
      decode,
    )).rejects.toThrow(/10–60 second/)
  })
})
