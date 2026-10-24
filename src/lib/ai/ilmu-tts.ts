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
import type { CostAttribution } from './usage-meter'
import { stripPacingCues } from './dashscope-tts'
import { ILMU_TTS_MODEL, SYNTHESIS_BUDGET_MS } from './ai-voice-models'
import { assertLiveVendorCallsAllowed } from '@/lib/ops/preview-vendor-safety'
import { recordVendorCost } from '@/lib/costs/record-vendor-cost'
import { priceVoiceover } from '@/lib/costs/vendor-rates'

const API_BASE = 'https://api.ilmu.ai/v1'
const MAX_RETRIES = 3
const RETRY_BASE_DELAY_MS = 1000
/**
 * Ceiling on ONE attempt. The real bound is the caller's deadline (below) — this
 * only stops a single hung socket from eating a budget that a retry could still
 * have used.
 */
const FETCH_TIMEOUT_MS = 240_000

/**
 * Below this much remaining budget, do not start another attempt.
 *
 * Starting one anyway is how the charge gets stranded: the attempt cannot finish,
 * the platform kills the invocation mid-flight, and the route's refunding `catch`
 * never runs. Better to fail now, with time left to refund.
 */
const MIN_ATTEMPT_MS = 15_000

function httpFailureCategory(status: number): string {
  if (status === 401) return 'authentication'
  if (status === 402 || status === 403) return 'quota'
  if (status === 429) return 'rate_limit'
  if (status >= 500) return 'server'
  return 'client'
}

function attemptFailureCategory(error: Error): string {
  if (error.name === 'TimeoutError' || error.name === 'AbortError') return 'timeout'
  if (error.message.includes('[non-retryable]')) return 'non_retryable'
  return 'retryable'
}

export type IlmuAudioFormat = 'mp3' | 'wav'

export interface IlmuSynthesizeOptions {
  /**
   * Absolute epoch-ms by which `ilmuSynthesize` must have returned or thrown.
   *
   * Per-attempt timeouts DO NOT COMPOSE: three attempts at 240s each is a 720s
   * worst case inside a 300s route. The caller owns the real budget, so it passes
   * the deadline and every attempt is sized from what is actually left.
   */
  deadlineMs?: number
  /** ENG-1642 — the run / workspace / user this voiceover is for, on its cost row (an audio piece is charged its characters). */
  attribution?: CostAttribution
}

/**
 * ILMU PAYG is a PREPAID org-wide RM pool — when it empties, generation fails
 * for every user at once. Classify billing/quota failures so the route can
 * raise a single ops alert (plan U7) instead of surfacing N user errors.
 */
export function isIlmuQuotaError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error)
  return /\[ilmu-quota\]/.test(msg)
}

/**
 * Does this buffer actually start like the audio we asked for?
 *
 * A non-empty body is NOT proof of audio: a proxy or upstream regression can
 * return HTML or JSON with a 200, and the only previous check (`byteLength === 0`)
 * passed it straight through to be uploaded as `audio/mpeg` and billed as a
 * completed generation. The user pays for an unplayable file and no refund runs,
 * because nothing ever threw.
 */
const MIN_PLAUSIBLE_AUDIO_BYTES = 512

function looksLikeAudio(buffer: ArrayBuffer, format: IlmuAudioFormat): boolean {
  const b = new Uint8Array(buffer)
  // A handful of bytes with the right first two is not audio. Without a floor, a
  // 4-byte body passes, uploads, and bills as a completed generation whose
  // duration rounds to zero and whose file will not play.
  if (b.length < MIN_PLAUSIBLE_AUDIO_BYTES) return false
  if (format === 'wav') {
    // "RIFF"
    return b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46
  }
  // "ID3" tag, or a raw MPEG frame sync (11 set bits).
  if (b[0] === 0x49 && b[1] === 0x44 && b[2] === 0x33) return true
  // `FF FE` and `FF FF` satisfy the 11-bit sync test but are the UTF-16 BOMs — a
  // UTF-16-encoded error page would otherwise read as an MP3 frame.
  if (b[0] === 0xff && (b[1] === 0xfe || b[1] === 0xff)) return false
  return b[0] === 0xff && (b[1] & 0xe0) === 0xe0
}

export async function ilmuSynthesize(
  text: string,
  voiceId: string,
  format: IlmuAudioFormat = 'mp3',
  options: IlmuSynthesizeOptions = {}
): Promise<ArrayBuffer> {
  assertLiveVendorCallsAllowed('ilmu')
  const apiKey = process.env.ILMU_API_KEY
  if (!apiKey) throw new Error('ILMU_API_KEY is not configured. Add it to your environment variables.')

  // Fail safe: a caller that forgets to pass a deadline still gets a bounded
  // TOTAL, not a bounded attempt.
  const deadlineMs = options.deadlineMs ?? Date.now() + SYNTHESIS_BUDGET_MS

  let lastError: Error | null = null

  for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
    const remainingMs = deadlineMs - Date.now()
    if (remainingMs < MIN_ATTEMPT_MS) {
      throw new Error('[non-retryable] [ilmu-timeout] ILMU synthesis ran out of time before it could finish.')
    }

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
        // Never longer than what the caller's budget actually has left.
        signal: AbortSignal.timeout(Math.min(FETCH_TIMEOUT_MS, remainingMs)),
      })

      if (!response.ok) {
        const errorBody = await response.text().catch(() => '')
        console.error(
          `[ILMU TTS] request failed (status=${response.status}, category=${httpFailureCategory(response.status)})`,
        )

        if (response.status === 401) {
          throw new Error('[non-retryable] ILMU API key is invalid. Check your ILMU_API_KEY.')
        }
        /**
         * Quota is decided by STATUS ALONE — never by matching the response body.
         *
         * The body is provider text and the user controls `input`, so any regex over
         * it is a channel the user can drive: a script containing "quota" (or, once
         * the body is echoed, our own control tag) raised a false org-wide "the
         * prepaid pool is empty" alert that pages on behalf of every user. Narrowing
         * which statuses were allowed to consult the body did not close that — it
         * only made the script slightly longer. 402/403 are the billing statuses and
         * they are sufficient; a 429 is rate limiting and stays retryable.
         */
        if (response.status === 402 || response.status === 403) {
          throw new Error('[non-retryable] [ilmu-quota] ILMU account cannot be billed — the prepaid PAYG pool may be empty.')
        }
        if (response.status >= 400 && response.status < 500 && response.status !== 429) {
          // ILMU error bodies carry {"error":{"message","code"}} — surface the message.
          let detail = ''
          try { detail = JSON.parse(errorBody)?.error?.message ?? '' } catch { /* not JSON */ }
          /**
           * Square brackets are RESERVED for our control tags, so provider text
           * loses them entirely.
           *
           * Deleting the tag patterns instead is not enough, and the near-miss is
           * instructive: a single pass over `[ilmu-[ilmu-quota]quota]` removes the
           * inner match and rejoins the outer halves into a working `[ilmu-quota]`.
           * A sanitiser whose own output can satisfy the pattern it removes has to
           * run to a fixpoint — or, as here, delete the delimiter so no tag can be
           * spelled at all. The user controls `input`, and a provider that echoes it
           * back is all this needs.
           */
          detail = detail.replace(/[[\]]/g, '')
          throw new Error(`[non-retryable] ILMU API error (${response.status})${detail ? `: ${detail.slice(0, 160)}` : ''}`)
        }
        // 429 and 5xx are retryable
        throw new Error(`ILMU API error (${response.status}). Retrying...`)
      }

      const buffer = await response.arrayBuffer()
      if (buffer.byteLength === 0) {
        throw new Error('ILMU returned an empty audio buffer. Retrying...')
      }
      if (!looksLikeAudio(buffer, format)) {
        // Not retryable: a 200 carrying the wrong content type is a contract
        // break, not a blip. Throwing routes it into the route's refund path
        // instead of billing the user for an unplayable object.
        throw new Error(`[non-retryable] ILMU returned a 200 that is not ${format.toUpperCase()} audio.`)
      }
      // ENG-1141 — ILMU's list price per character (no usage is returned).
      recordVendorCost({
        provider: 'ilmu',
        operation: 'voiceover',
        ...priceVoiceover('ilmu', text.length),
        units: { model: ILMU_TTS_MODEL, characters: text.length },
        ...(options.attribution ? { attribution: options.attribution } : {}),
      })
      return buffer
    } catch (error) {
      lastError = error instanceof Error ? error : new Error(String(error))
      console.error(
        `[ILMU TTS] attempt failed (attempt=${attempt + 1}/${MAX_RETRIES}, category=${attemptFailureCategory(lastError)})`,
      )

      if (lastError.message.includes('[non-retryable]')) {
        throw lastError
      }
      // A timeout means the provider is slow, and a retry would have to be slower
      // still to help. Retrying one was what pushed the charged request past the
      // route ceiling, so an abort ends the call instead.
      // Tagged, not phrased. The route classifies on the bracket tag, and brackets
      // are stripped from provider text above — so a vendor message that merely
      // contains the word "timeout" can no longer be mislabelled as one.
      if (lastError.name === 'TimeoutError' || lastError.name === 'AbortError') {
        throw new Error('[non-retryable] [ilmu-timeout] ILMU synthesis timed out.')
      }
      if (attempt < MAX_RETRIES - 1) {
        const backoffMs = RETRY_BASE_DELAY_MS * 2 ** attempt
        // Do not sleep past the deadline — that spends the refund's headroom on
        // a wait for an attempt that will be refused anyway.
        if (deadlineMs - Date.now() - backoffMs < MIN_ATTEMPT_MS) break
        await new Promise((resolve) => setTimeout(resolve, backoffMs))
      }
    }
  }

  throw lastError ?? new Error('ILMU TTS synthesis failed after retries')
}

export class IlmuProvider implements TTSProvider {
  name = 'ilmu'
  modelName = ILMU_TTS_MODEL
  defaultChunkSize = 2000

  /**
   * One budget for the whole instance, not one per chunk.
   *
   * The shared pipeline calls `synthesize` once per ~2,000-char chunk. Letting each
   * call mint a fresh `Date.now() + SYNTHESIS_BUDGET_MS` is the same "per-leg
   * deadlines do not compose" defect this module was just fixed for, one level up:
   * ten chunks would be a 40-minute worst case inside whatever ceiling the caller
   * declared.
   */
  private deadlineMs: number

  /**
   * ENG-1642 — the deadline is fixed when the provider is made, so `getProvider` makes one per piece
   * (a shared instance would refuse every call once its process was older than the budget).
   */
  constructor(options: { deadlineMs?: number } = {}) {
    this.deadlineMs = options.deadlineMs ?? Date.now() + SYNTHESIS_BUDGET_MS
  }

  async synthesize(text: string, voiceId: string, options?: TTSOptions): Promise<ArrayBuffer> {
    // WAV for the shared pipeline — concatenateWavBuffers expects WAV chunks.
    return ilmuSynthesize(text, voiceId, 'wav', {
      deadlineMs: this.deadlineMs,
      ...(options?.attribution ? { attribution: options.attribution } : {}),
    })
  }

  prepareText(text: string): string {
    // ILMU has no inline tag/markup syntax — plain text in, plain speech out. ENG-1642: a script's
    // pacing cues ("(PAUSE)", "(SLOWER)") become pauses or go, never read aloud.
    return stripPacingCues(text)
  }
}
