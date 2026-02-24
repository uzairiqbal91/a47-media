/**
 * ElevenLabs TTS provider for audio-lab CLI.
 *
 * Requests raw PCM (24kHz, 16-bit, mono) and wraps it in a WAV header
 * for compatibility with the existing concatenateWavBuffers pipeline.
 *
 * API docs: https://elevenlabs.io/docs/api-reference/text-to-speech
 */

import type { TTSProvider, TTSOptions } from './types'

const API_BASE = 'https://api.elevenlabs.io/v1'
const OUTPUT_FORMAT = 'pcm_24000' // 24kHz, 16-bit, mono PCM
const SAMPLE_RATE = 24000
const BITS_PER_SAMPLE = 16
const NUM_CHANNELS = 1
const MAX_RETRIES = 3
const RETRY_BASE_DELAY_MS = 1000

export class ElevenLabsProvider implements TTSProvider {
  name = 'elevenlabs'
  defaultChunkSize = 2000 // ElevenLabs handles much longer text than DashScope

  async synthesize(text: string, voiceId: string, _options?: TTSOptions): Promise<ArrayBuffer> {
    const apiKey = process.env.ELEVENLABS_API_KEY
    if (!apiKey) throw new Error('ELEVENLABS_API_KEY is not configured')

    let lastError: Error | null = null

    for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
      try {
        const response = await fetch(`${API_BASE}/text-to-speech/${voiceId}`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'xi-api-key': apiKey,
            'Accept': 'audio/pcm',
          },
          body: JSON.stringify({
            text,
            model_id: 'eleven_multilingual_v2',
            output_format: OUTPUT_FORMAT,
          }),
        })

        if (!response.ok) {
          const errorBody = await response.text().catch(() => '')
          throw new Error(`ElevenLabs API error ${response.status}: ${errorBody}`)
        }

        const pcmBuffer = await response.arrayBuffer()
        return wrapPcmInWav(pcmBuffer)
      } catch (error) {
        lastError = error instanceof Error ? error : new Error(String(error))
        console.error(`[ElevenLabs TTS] Attempt ${attempt + 1}/${MAX_RETRIES} failed:`, lastError.message)

        if (attempt < MAX_RETRIES - 1) {
          const delay = RETRY_BASE_DELAY_MS * Math.pow(2, attempt)
          await new Promise(resolve => setTimeout(resolve, delay))
        }
      }
    }

    throw lastError || new Error('ElevenLabs TTS synthesis failed after retries')
  }

  async listVoices(): Promise<{ id: string; name: string }[]> {
    const apiKey = process.env.ELEVENLABS_API_KEY
    if (!apiKey) throw new Error('ELEVENLABS_API_KEY is not configured')

    const response = await fetch(`${API_BASE}/voices`, {
      headers: { 'xi-api-key': apiKey },
    })

    if (!response.ok) {
      throw new Error(`ElevenLabs list voices error: ${response.status}`)
    }

    const data = await response.json() as { voices: { voice_id: string; name: string }[] }
    return (data.voices || []).map(v => ({ id: v.voice_id, name: v.name }))
  }
}

/**
 * Wrap raw PCM data in a 44-byte WAV header.
 * This makes it compatible with the existing concatenateWavBuffers utility.
 */
function wrapPcmInWav(pcmBuffer: ArrayBuffer): ArrayBuffer {
  const dataSize = pcmBuffer.byteLength
  const byteRate = SAMPLE_RATE * NUM_CHANNELS * (BITS_PER_SAMPLE / 8)
  const blockAlign = NUM_CHANNELS * (BITS_PER_SAMPLE / 8)
  const headerSize = 44

  const buffer = new ArrayBuffer(headerSize + dataSize)
  const view = new DataView(buffer)
  const bytes = new Uint8Array(buffer)

  // RIFF header
  writeString(bytes, 0, 'RIFF')
  view.setUint32(4, headerSize + dataSize - 8, true) // File size - 8
  writeString(bytes, 8, 'WAVE')

  // fmt sub-chunk
  writeString(bytes, 12, 'fmt ')
  view.setUint32(16, 16, true)          // Sub-chunk size (16 for PCM)
  view.setUint16(20, 1, true)           // Audio format (1 = PCM)
  view.setUint16(22, NUM_CHANNELS, true)
  view.setUint32(24, SAMPLE_RATE, true)
  view.setUint32(28, byteRate, true)
  view.setUint16(32, blockAlign, true)
  view.setUint16(34, BITS_PER_SAMPLE, true)

  // data sub-chunk
  writeString(bytes, 36, 'data')
  view.setUint32(40, dataSize, true)

  // Copy PCM data
  bytes.set(new Uint8Array(pcmBuffer), headerSize)

  return buffer
}

function writeString(bytes: Uint8Array, offset: number, str: string) {
  for (let i = 0; i < str.length; i++) {
    bytes[offset + i] = str.charCodeAt(i)
  }
}
