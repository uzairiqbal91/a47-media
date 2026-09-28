import { previewMp3Buffer } from '@/lib/ops/preview-media-fixtures'
import { previewVendorsMustMock } from '@/lib/ops/preview-vendor-safety'
import type { MusicLyricMode, MusicTrackType, musicModel } from './music-model'

const LYRIA_URL = 'https://generativelanguage.googleapis.com/v1beta/interactions'
const MAX_RESPONSE_BYTES = 36 * 1024 * 1024
const MAX_MP3_BYTES = 25 * 1024 * 1024

export class LyriaError extends Error {
  constructor(public readonly code: string, public readonly outcome: 'definite' | 'indeterminate',
    public readonly details: { httpStatus?: number; interactionId?: string;
      reason?: 'invalid_json' | 'invalid_envelope' | 'missing_steps' | 'unexpected_parse_error';
      responseBytes?: number } = {}) {
    super(code)
    this.name = 'LyriaError'
  }

  get httpStatus() { return this.details.httpStatus }
  get interactionId() { return this.details.interactionId }
  get reason() { return this.details.reason }
  get responseBytes() { return this.details.responseBytes }
}

export interface LyriaInput {
  model: ReturnType<typeof musicModel>
  trackType: MusicTrackType
  brief: string
  lyricMode: MusicLyricMode
  providedLyrics: string | null
}

export interface LyriaOutput {
  audio: Buffer
  generatedLyrics: string | null
  interactionId: string | null
}

export function buildMusicPrompt(input: LyriaInput): string {
  const sections = [`Music direction: ${input.brief.trim()}`]
  if (input.trackType === 'background') {
    sections.push('Instrumental only. No vocals, spoken words, or sung lyrics.')
  } else if (input.lyricMode === 'provided' && input.providedLyrics) {
    sections.push(`User-provided lyrics:\n${input.providedLyrics.trim()}`)
    sections.push('Use these lyrics as supplied. A short clip may not fit every line.')
  } else {
    sections.push('Write original lyrics for this song and sing them.')
  }
  return sections.join('\n\n')
}

async function readCappedResponse(response: Response): Promise<string> {
  const length = Number(response.headers.get('content-length'))
  if (Number.isFinite(length) && length > MAX_RESPONSE_BYTES) {
    throw new LyriaError('response_too_large', 'indeterminate')
  }
  if (!response.body) throw new LyriaError('empty_response', 'indeterminate')
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > MAX_RESPONSE_BYTES) throw new LyriaError('response_too_large', 'indeterminate')
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }
  return Buffer.concat(chunks, size).toString('utf8')
}

function decodeAudio(value: unknown): Buffer {
  if (typeof value !== 'string' || value.length === 0 || value.length % 4 !== 0) {
    throw new LyriaError('invalid_audio', 'indeterminate')
  }
  if (value.length > Math.ceil(MAX_MP3_BYTES / 3) * 4 + 4) {
    throw new LyriaError('audio_too_large', 'indeterminate')
  }
  const padding = value.endsWith('==') ? 2 : value.endsWith('=') ? 1 : 0
  for (let index = 0; index < value.length - padding; index++) {
    const char = value.charCodeAt(index)
    if (!((char >= 65 && char <= 90) || (char >= 97 && char <= 122) ||
      (char >= 48 && char <= 57) || char === 43 || char === 47)) {
      throw new LyriaError('invalid_audio', 'indeterminate')
    }
  }
  const bytes = Buffer.from(value, 'base64')
  if (bytes.byteLength === 0 || bytes.byteLength > MAX_MP3_BYTES) {
    throw new LyriaError('invalid_audio', 'indeterminate')
  }
  return bytes
}

function recognizableLyrics(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const text = value.trim()
  if (!text || text.length > 10_000) return null
  try { JSON.parse(text); return null } catch { /* ordinary lyric text */ }
  if (/^lyrics\s*:/i.test(text) || /^\[(?:verse|chorus|bridge|pre-chorus|intro|outro|hook)\b/i.test(text)) {
    return text
  }
  // Lyria also emits prose song outlines. Without an explicit lyric marker,
  // plain text is ambiguous and should stay out of the Lyrics panel.
  return null
}

function parseLyriaResponse(raw: string, trackType: MusicTrackType): LyriaOutput {
  const responseBytes = Buffer.byteLength(raw, 'utf8')
  let parsed: unknown
  try { parsed = JSON.parse(raw) } catch {
    throw new LyriaError('invalid_response', 'indeterminate', { reason: 'invalid_json', responseBytes })
  }
  if (!parsed || typeof parsed !== 'object') {
    throw new LyriaError('invalid_response', 'indeterminate', { reason: 'invalid_envelope', responseBytes })
  }
  const envelope = parsed as Record<string, unknown>
  const interaction = envelope.interaction && typeof envelope.interaction === 'object'
    ? envelope.interaction as Record<string, unknown> : envelope
  const interactionId = typeof interaction.id === 'string' && interaction.id.length <= 500
    ? interaction.id : undefined
  const steps = interaction.steps
  if (!Array.isArray(steps)) {
    throw new LyriaError('invalid_response', 'indeterminate', {
      interactionId, reason: 'missing_steps', responseBytes,
    })
  }
  const audioParts: Buffer[] = []
  const lyricParts: string[] = []
  for (const step of steps) {
    if (!step || typeof step !== 'object' || step.type !== 'model_output' || !Array.isArray(step.content)) continue
    for (const block of step.content) {
      if (!block || typeof block !== 'object') continue
      if (block.type === 'audio') {
        try { audioParts.push(decodeAudio(block.data)) }
        catch (error) {
          if (error instanceof LyriaError) throw new LyriaError(error.code, error.outcome, { interactionId })
          throw error
        }
      }
      if (block.type === 'text') {
        const lyrics = recognizableLyrics(block.text)
        if (lyrics) lyricParts.push(lyrics)
      }
    }
  }
  const totalBytes = audioParts.reduce((sum, part) => sum + part.byteLength, 0)
  if (totalBytes === 0 || totalBytes > MAX_MP3_BYTES) {
    throw new LyriaError('missing_audio', 'indeterminate', { interactionId })
  }
  return {
    audio: Buffer.concat(audioParts, totalBytes),
    generatedLyrics: trackType === 'song' && lyricParts.length ? lyricParts.join('\n\n') : null,
    interactionId: interactionId ?? null,
  }
}

export async function createLyriaMusic(input: LyriaInput): Promise<LyriaOutput> {
  if (previewVendorsMustMock()) {
    return { audio: previewMp3Buffer(), generatedLyrics: null, interactionId: null }
  }
  const key = process.env.GEMINI_API_KEY?.trim()
  if (!key) throw new LyriaError('provider_not_configured', 'definite')

  let response: Response
  try {
    response = await fetch(LYRIA_URL, {
      method: 'POST',
      headers: { 'x-goog-api-key': key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: input.model, input: buildMusicPrompt(input),
        response_format: { type: 'audio' } }),
      signal: AbortSignal.timeout(180_000),
    })
  } catch (error) {
    const timedOut = error instanceof Error && ['TimeoutError', 'AbortError'].includes(error.name)
    throw new LyriaError(timedOut ? 'provider_timeout' : 'provider_transport', 'indeterminate')
  }

  if (!response.ok) {
    if (response.status >= 400 && response.status < 500 && response.status !== 408) {
      throw new LyriaError(response.status === 400 ? 'content_policy' : 'invalid_request', 'definite',
        { httpStatus: response.status })
    }
    throw new LyriaError('provider_unavailable', 'indeterminate', { httpStatus: response.status })
  }
  try {
    return parseLyriaResponse(await readCappedResponse(response), input.trackType)
  } catch (error) {
    if (error instanceof LyriaError) {
      throw new LyriaError(error.code, error.outcome, {
        httpStatus: response.status, interactionId: error.interactionId,
        reason: error.reason, responseBytes: error.responseBytes,
      })
    }
    throw new LyriaError('invalid_response', 'indeterminate', {
      httpStatus: response.status, reason: 'unexpected_parse_error',
    })
  }
}
