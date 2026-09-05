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
/** Most-expressive model (GA 2026-03-14) — supports inline audio tags ([tense], [somber], …). */
const ELEVEN_V3_MODEL = 'eleven_v3'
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

/** eleven_v3 delivery controls. speed 0.7–1.2, style/stability/similarity 0–1. */
export interface V3VoiceSettings {
  speed?: number
  style?: number
  stability?: number
  similarityBoost?: number
}

/** Per-character alignment for the exact text sent (indices are 1:1 with that string). */
export interface CharAlignment {
  characters: string[]
  startTimesS: number[]
  endTimesS: number[]
}

/** Result of synthesizeWithTimestamps: audio + alignment + true fractional duration. */
export interface TimestampedSpeech {
  wav: ArrayBuffer
  alignment: CharAlignment
  /** Real length in seconds = last character's end time (NOT the whole-second round-up). */
  durationS: number
}

// ============================================
// PROVIDER IMPLEMENTATION
// ============================================

export class ElevenLabsProvider implements TTSProvider {
  name = 'elevenlabs'
  modelName = 'eleven_multilingual_v2'
  defaultChunkSize = 2000 // ElevenLabs handles much longer text than DashScope

  /**
   * `options.instructions` is DELIBERATELY unused, and that is a real behaviour difference.
   *
   * `synthesizeAudio` passes a delivery note on every chunk — per-format pacing, per-turn cues —
   * and DashScope honours it on the models that support instructions. The ElevenLabs API has no
   * equivalent free-text parameter; delivery there is a property of the voice and its settings.
   * So an ElevenLabs brand voice reads the same script more evenly than the DashScope voice it
   * replaced. Since ENG-481 PR 2 a workspace can choose one, which makes this reachable rather
   * than theoretical: it is a known limitation of that choice, not an oversight to be silently
   * patched over.
   */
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
   * Synthesize with per-character timestamps (eleven_v3 + expressive audio tags).
   *
   * Uses the /with-timestamps endpoint so the caller gets the audio AND the exact time each
   * character is spoken in ONE call — no Whisper, no separate forced-alignment step. `durationS`
   * is the true fractional length (last character's end time), which replaces the whole-second
   * round-up of `wavDurationSeconds` for anything that must sync visuals to the VO.
   *
   * `text` MAY contain v3 audio tags (e.g. "[tense] But then—"); they survive `prepareText` (it
   * only strips parenthetical cues) and appear in the returned alignment 1:1 with the input, so
   * downstream mapping stays offset-accurate. Pass the SAME string you sent here to any beat mapper.
   */
  async synthesizeWithTimestamps(
    text: string,
    voiceId: string,
    settings?: V3VoiceSettings,
  ): Promise<TimestampedSpeech> {
    const apiKey = process.env.ELEVENLABS_API_KEY
    if (!apiKey) throw new Error('ELEVENLABS_API_KEY is not configured. Add it to your environment variables.')

    const voice_settings = {
      speed: settings?.speed ?? 1.08, // v2 default read too slow; ~1.08 lifts pace without clipping
      style: settings?.style ?? 0.4,
      stability: settings?.stability ?? 0.4,
      similarity_boost: settings?.similarityBoost ?? 0.8,
    }

    let lastError: Error | null = null
    for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
      try {
        const response = await fetch(`${API_BASE}/text-to-speech/${voiceId}/with-timestamps?output_format=${OUTPUT_FORMAT}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'xi-api-key': apiKey, 'Accept': 'application/json' },
          body: JSON.stringify({ text, model_id: ELEVEN_V3_MODEL, output_format: OUTPUT_FORMAT, voice_settings }),
          signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        })

        if (!response.ok) {
          const errorBody = await response.text().catch(() => '')
          console.error(`[ElevenLabs v3] API error ${response.status}: ${errorBody.slice(0, 120)}`)
          if (response.status === 401) throw new Error('ElevenLabs API key is invalid. Check your ELEVENLABS_API_KEY.')
          if (response.status === 402) throw new Error('ElevenLabs quota exceeded. Please check your ElevenLabs plan.')
          if (response.status >= 400 && response.status < 500 && response.status !== 429) {
            throw new Error(`[non-retryable] ElevenLabs API error (${response.status}).`)
          }
          throw new Error(`ElevenLabs API error (${response.status}). Retrying...`)
        }

        const json = await response.json() as {
          audio_base64?: string
          alignment?: { characters?: string[]; character_start_times_seconds?: number[]; character_end_times_seconds?: number[] }
        }
        const al = json.alignment
        if (!json.audio_base64 || !al || !Array.isArray(al.characters) || !Array.isArray(al.character_end_times_seconds)) {
          throw new Error('ElevenLabs v3 returned no audio/alignment. Retrying...')
        }

        const pcm = Buffer.from(json.audio_base64, 'base64')
        const wav = wrapPcmInWav(pcm.buffer.slice(pcm.byteOffset, pcm.byteOffset + pcm.byteLength))
        const endTimesS = al.character_end_times_seconds
        const durationS = endTimesS.length > 0 ? endTimesS[endTimesS.length - 1] : wavDurationSeconds(wav)
        return {
          wav,
          alignment: {
            characters: al.characters,
            startTimesS: al.character_start_times_seconds ?? [],
            endTimesS,
          },
          durationS,
        }
      } catch (error) {
        lastError = error instanceof Error ? error : new Error(String(error))
        console.error(`[ElevenLabs v3] Attempt ${attempt + 1}/${MAX_RETRIES} failed:`, lastError.message)
        if (lastError.message.includes('[non-retryable]') || lastError.message.includes('API key is invalid') || lastError.message.includes('quota exceeded')) {
          throw lastError
        }
        if (attempt < MAX_RETRIES - 1) {
          const jitter = Math.random() * 0.5 + 0.75
          await new Promise((resolve) => setTimeout(resolve, Math.round(RETRY_BASE_DELAY_MS * Math.pow(2, attempt) * jitter)))
        }
      }
    }
    throw lastError || new Error('ElevenLabs v3 timestamped synthesis failed after retries')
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
 * Prepare text for ElevenLabs synthesis. Strips parenthetical stage cues but PRESERVES the
 * delivery punctuation v3 acts on — single ellipses (pauses), CAPS (emphasis), and [audio tags]
 * (only runs of ellipses are collapsed). The script writer authors this pacing deliberately.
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
