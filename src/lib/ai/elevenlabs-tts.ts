/**
 * ElevenLabs TTS provider for production audio synthesis.
 *
 * Requests raw PCM (24kHz, 16-bit, mono) and wraps it in a WAV header
 * for compatibility with the existing concatenateWavBuffers pipeline.
 *
 * Adapted from scripts/audio-lab/tts-providers/elevenlabs.ts
 */

import type { TTSProvider, TTSOptions } from './tts-provider'

const API_BASE = 'https://api.elevenlabs.io/v1'
const OUTPUT_FORMAT = 'pcm_24000' // 24kHz, 16-bit, mono PCM
const SAMPLE_RATE = 24000
const BITS_PER_SAMPLE = 16
const NUM_CHANNELS = 1
const MAX_RETRIES = 3
const RETRY_BASE_DELAY_MS = 1000
const FETCH_TIMEOUT_MS = 30_000

/** Byte length of the WAV header written by wrapPcmInWav (RIFF + fmt + data). */
export const WAV_HEADER_BYTES = 44

/**
 * Whole audio seconds in a PCM WAV produced by this provider (24kHz / 16-bit / mono),
 * rounded up, minimum 1. This is the billing unit for avatar renders, so it lives next
 * to the format constants it depends on rather than being re-derived at the call site.
 */
export function wavDurationSeconds(wav: ArrayBuffer): number {
  const bytesPerSecond = SAMPLE_RATE * NUM_CHANNELS * (BITS_PER_SAMPLE / 8)
  return Math.max(1, Math.ceil((wav.byteLength - WAV_HEADER_BYTES) / bytesPerSecond))
}

// ============================================
// PROVIDER IMPLEMENTATION
// ============================================

export class ElevenLabsProvider implements TTSProvider {
  name = 'elevenlabs'
  modelName = 'eleven_multilingual_v2'
  defaultChunkSize = 2000 // ElevenLabs handles much longer text than DashScope

  async synthesize(text: string, voiceId: string, _options?: TTSOptions): Promise<ArrayBuffer> {
    const apiKey = process.env.ELEVENLABS_API_KEY
    if (!apiKey) throw new Error('ELEVENLABS_API_KEY is not configured. Add it to your environment variables.')

    let lastError: Error | null = null

    for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
      try {
        // output_format MUST be a query param — ElevenLabs ignores it in the body
        // and falls back to MP3, which then gets mis-wrapped in a PCM/WAV header.
        const response = await fetch(`${API_BASE}/text-to-speech/${voiceId}?output_format=${OUTPUT_FORMAT}`, {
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
          signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        })

        if (!response.ok) {
          const errorBody = await response.text().catch(() => '')

          // Truncate the upstream body — ElevenLabs 401/402 payloads can carry account
          // identifiers, quota, and voice metadata; never log it verbatim.
          console.error(`[ElevenLabs TTS] API error ${response.status}: ${errorBody.slice(0, 120)}`)

          // Non-retryable 4xx errors (all except 429 Too Many Requests)
          if (response.status === 401) {
            throw new Error('ElevenLabs API key is invalid. Check your ELEVENLABS_API_KEY.')
          }
          if (response.status === 402) {
            throw new Error('ElevenLabs quota exceeded. Please check your ElevenLabs plan or switch to DashScope.')
          }
          if (response.status >= 400 && response.status < 500 && response.status !== 429) {
            throw new Error(`[non-retryable] ElevenLabs API error (${response.status}). Please try again or switch to a different voice.`)
          }

          // 429 and 5xx are retryable
          throw new Error(`ElevenLabs API error (${response.status}). Retrying...`)
        }

        const pcmBuffer = await response.arrayBuffer()
        return wrapPcmInWav(pcmBuffer)
      } catch (error) {
        lastError = error instanceof Error ? error : new Error(String(error))
        console.error(`[ElevenLabs TTS] Attempt ${attempt + 1}/${MAX_RETRIES} failed:`, lastError.message)

        // Don't retry non-retryable errors (auth, quota, other 4xx)
        if (lastError.message.includes('[non-retryable]') || lastError.message.includes('API key is invalid') || lastError.message.includes('quota exceeded')) {
          throw lastError
        }

        if (attempt < MAX_RETRIES - 1) {
          const jitter = Math.random() * 0.5 + 0.75 // 0.75x–1.25x
          const delay = Math.round(RETRY_BASE_DELAY_MS * Math.pow(2, attempt) * jitter)
          await new Promise(resolve => setTimeout(resolve, delay))
        }
      }
    }

    throw lastError || new Error('ElevenLabs TTS synthesis failed after retries')
  }

  /**
   * Prepare text for ElevenLabs TTS.
   * Lighter touch than DashScope — ElevenLabs handles prosody natively.
   * Only strips unsupported pacing cues.
   */
  prepareText(text: string): string {
    return prepareElevenLabsText(text)
  }
}

// ============================================
// TEXT PREPARATION
// ============================================

/**
 * Prepare text for ElevenLabs synthesis.
 * Unlike DashScope's prepareTTSText, this only strips parenthetical cues
 * without injecting ellipsis or line breaks — ElevenLabs handles prosody natively.
 */
export function prepareElevenLabsText(text: string): string {
  return text
    // Convert pause cues to ellipsis (ElevenLabs also pauses on "...")
    .replace(/\((?:PAUSE|LONGER\s+PAUSE|BEAT)\)/gi, '...')
    // Remove unsupported cues
    .replace(/\((?:SLOWER|FASTER|SOFTER|LOUDER|EMPHASIZE(?::\s*(?:"[^"]*"|'[^']*'))?)\)/gi, '')
    // Collapse multiple consecutive ellipses
    .replace(/(?:\.{3}\s*){2,}/g, '... ')
    // Collapse multiple spaces
    .replace(/\s{2,}/g, ' ')
    .trim()
}

// ============================================
// WAV WRAPPING
// ============================================

/**
 * Wrap raw PCM data in a 44-byte WAV header.
 * Makes it compatible with the existing concatenateWavBuffers utility.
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
  view.setUint32(4, headerSize + dataSize - 8, true)
  writeString(bytes, 8, 'WAVE')

  // fmt sub-chunk
  writeString(bytes, 12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)           // PCM format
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
