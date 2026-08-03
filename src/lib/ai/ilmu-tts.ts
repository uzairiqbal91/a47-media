/**
 * ILMU TTS provider (YTL AI Labs) — Malaysian-accented BM/English/Manglish voices.
 *
 * Speaks the OpenAI /v1/audio/speech shape. Verified against the live API
 * 2026-08-03: model `ilmu-tts-v2` only, voices voice_1/voice_2/voice_3, formats
 * mp3/wav/opus/flac, 10,000-char input cap, billed per input character with
 * failed requests never billed (no provider-side refund path needed).
 *
 * Two entry points:
 * - `ilmuSynthesize(text, voiceId, format)` — direct call used by the AI Voice
 *   studio route, which stores MP3 (WAV at 48kHz mono is ~6x larger and a
 *   10,000-char synthesis would blow the 25MB bucket cap).
 * - `IlmuProvider` — TTSProvider adapter for the shared abstraction. Returns
 *   WAV because the shared pipeline concatenates WAV buffers.
 */

import type { TTSProvider, TTSOptions } from './tts-provider'
import { ILMU_TTS_MODEL } from './ai-voice-models'

const API_BASE = 'https://api.ilmu.ai/v1'
const MAX_RETRIES = 3
const RETRY_BASE_DELAY_MS = 1000
// Generation is roughly 2.4x realtime (measured: 7.2s clip in ~3s), so a
// 10,000-char (~10min audio) synthesis can run minutes. Callers own the outer
// route budget (maxDuration); this bounds a single hung request.
const FETCH_TIMEOUT_MS = 240_000

export type IlmuAudioFormat = 'mp3' | 'wav'

/**
 * ILMU PAYG is a PREPAID org-wide RM pool — when it empties, generation fails
 * for every user at once. Classify billing/quota failures so the route can
 * raise a single ops alert (plan U7) instead of surfacing N user errors.
 */
export function isIlmuQuotaError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error)
  return /\[ilmu-quota\]/.test(msg)
}

export async function ilmuSynthesize(
  text: string,
  voiceId: string,
  format: IlmuAudioFormat = 'mp3'
): Promise<ArrayBuffer> {
  const apiKey = process.env.ILMU_API_KEY
  if (!apiKey) throw new Error('ILMU_API_KEY is not configured. Add it to your environment variables.')

  let lastError: Error | null = null

  for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
    try {
      const response = await fetch(`${API_BASE}/audio/speech`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model: ILMU_TTS_MODEL,
          input: text,
          voice: voiceId,
          response_format: format,
        }),
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      })

      if (!response.ok) {
        const errorBody = await response.text().catch(() => '')
        // Truncate the upstream body — never log provider payloads verbatim.
        console.error(`[ILMU TTS] API error ${response.status}: ${errorBody.slice(0, 200)}`)

        if (response.status === 401) {
          throw new Error('[non-retryable] ILMU API key is invalid. Check your ILMU_API_KEY.')
        }
        // Prepaid pool exhausted or account billing problem — tag for U7 alerting.
        if (response.status === 402 || response.status === 403 || /quota|balance|credit|insufficient/i.test(errorBody)) {
          throw new Error('[non-retryable] [ilmu-quota] ILMU account cannot be billed — the prepaid PAYG pool may be empty.')
        }
        if (response.status >= 400 && response.status < 500 && response.status !== 429) {
          // ILMU error bodies carry {"error":{"message","code"}} — surface the message.
          let detail = ''
          try { detail = JSON.parse(errorBody)?.error?.message ?? '' } catch { /* not JSON */ }
          throw new Error(`[non-retryable] ILMU API error (${response.status})${detail ? `: ${detail.slice(0, 160)}` : ''}`)
        }
        // 429 and 5xx are retryable
        throw new Error(`ILMU API error (${response.status}). Retrying...`)
      }

      const buffer = await response.arrayBuffer()
      if (buffer.byteLength === 0) {
        throw new Error('ILMU returned an empty audio buffer. Retrying...')
      }
      return buffer
    } catch (error) {
      lastError = error instanceof Error ? error : new Error(String(error))
      console.error(`[ILMU TTS] Attempt ${attempt + 1}/${MAX_RETRIES} failed:`, lastError.message)

      if (lastError.message.includes('[non-retryable]')) {
        throw lastError
      }
      if (attempt < MAX_RETRIES - 1) {
        await new Promise((resolve) => setTimeout(resolve, RETRY_BASE_DELAY_MS * 2 ** attempt))
      }
    }
  }

  throw lastError ?? new Error('ILMU TTS synthesis failed after retries')
}

export class IlmuProvider implements TTSProvider {
  name = 'ilmu'
  modelName = ILMU_TTS_MODEL
  defaultChunkSize = 2000

  async synthesize(text: string, voiceId: string, _options?: TTSOptions): Promise<ArrayBuffer> {
    // WAV for the shared pipeline — concatenateWavBuffers expects WAV chunks.
    return ilmuSynthesize(text, voiceId, 'wav')
  }

  prepareText(text: string): string {
    // ILMU has no inline tag/markup syntax — plain text in, plain speech out.
    return text.trim()
  }
}
