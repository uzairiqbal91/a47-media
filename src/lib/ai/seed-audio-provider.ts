import 'server-only'
import { request, type RequestOptions } from 'node:https'
import type { ClientRequest, IncomingMessage } from 'node:http'
import { AUDIO_SCENE_MODEL, AUDIO_SCENE_DURATION, AUDIO_SCENE_MAX_PROMPT_CHARS, AUDIO_SCENE_MAX_REFERENCES, type AudioSceneOutputConfig, type AudioScenePromptPart } from './audio-scene-model'
import { previewMp3Buffer } from '@/lib/ops/preview-media-fixtures'
import { previewVendorsMustMock } from '@/lib/ops/preview-vendor-safety'

const SEED_AUDIO_ENDPOINT = 'https://voice.ap-southeast-1.bytepluses.com/api/v3/tts/create'
const RESPONSE_BYTE_CAP = 16 * 1024 * 1024
const AUDIO_BYTE_CAP = 10 * 1024 * 1024
const REQUEST_TIMEOUT_MS = 180_000
const UUID_SOURCE = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
const UUID = new RegExp(`^${UUID_SOURCE}$`, 'i')

export interface SeedAudioReference {
  token: `@Audio${1 | 2 | 3}`
  kind: 'audio' | 'image'
  signedUrl: string
}
export interface SeedAudioRequestInput {
  requestId: string
  promptParts: AudioScenePromptPart[]
  targetDurationSeconds: number
  references: SeedAudioReference[]
  config: AudioSceneOutputConfig
  timingEnabled: boolean
}
export interface SeedAudioResult {
  audio: Buffer
  mimeType: 'audio/mpeg'
  durationSeconds: number
  originalDurationSeconds: number
  statusCode: number
  providerCode: number | null
}
export class SeedAudioError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly outcome: 'definite' | 'indeterminate',
    readonly retryableBeforeAcceptance: boolean,
    readonly statusCode: number | null = null,
    readonly providerCode: number | null = null,
  ) { super(message); this.name = 'SeedAudioError' }
}
function invalidInput(): never {
  throw new SeedAudioError('This audio request is invalid.', 'invalid_request', 'definite', false)
}
function uncertain(code: string, statusCode: number | null = null, providerCode: number | null = null) {
  return new SeedAudioError('Audio generation requires an outcome check.', code, 'indeterminate', false, statusCode, providerCode)
}
function referenceUrl(reference: SeedAudioReference, requestId: string): URL {
  try {
    const value = reference.signedUrl
    if (typeof value !== 'string' || value.length > 8192 || /[%\\\s]/.test(value)) return invalidInput()
    const url = new URL(value)
    const filename = reference.kind === 'audio' ? `${Number(reference.token.at(-1)) - 1}\\.mp3` : 'image\\.(jpg|png|webp)'
    const path = new RegExp(`^/storage/v1/object/sign/audio-scenes/${UUID_SOURCE}/generations/${requestId}/inputs/${filename}$`, 'i')
    if (url.href !== value || url.protocol !== 'https:' || !/^[a-z0-9-]+\.supabase\.co$/.test(url.hostname)
      || url.port || url.username || url.password || url.hash || !path.test(url.pathname)
      || !/^\?token=[A-Za-z0-9._~-]+$/.test(url.search)) return invalidInput()
    return url
  } catch { return invalidInput() }
}

/** References are assigned tokens by the caller in stable-key first-appearance order. */
export function buildSeedAudioRequest(input: SeedAudioRequestInput): Record<string, unknown> {
  if (!input || !UUID.test(input.requestId) || !Array.isArray(input.promptParts) || input.promptParts.length > AUDIO_SCENE_MAX_PROMPT_CHARS
    || !Array.isArray(input.references) || input.references.length > AUDIO_SCENE_MAX_REFERENCES) return invalidInput()
  const { config, targetDurationSeconds, references } = input
  if (!Number.isInteger(targetDurationSeconds) || targetDurationSeconds < AUDIO_SCENE_DURATION.min || targetDurationSeconds > AUDIO_SCENE_DURATION.max
    || !config || config.format !== 'mp3' || config.sampleRate !== 44100) return invalidInput()
  for (const [value, min, max] of [[config.speechRate, -50, 100], [config.loudness, -50, 100], [config.pitch, -12, 12]]) {
    if (!Number.isInteger(value) || value < min || value > max) return invalidInput()
  }
  const tokens = new Set<string>()
  for (const reference of references) {
    if (!reference || !/^@Audio[123]$/.test(reference.token) || !['audio', 'image'].includes(reference.kind) || tokens.has(reference.token)) return invalidInput()
    tokens.add(reference.token)
    referenceUrl(reference, input.requestId)
  }
  const imageMode = references.some(reference => reference.kind === 'image')
  if (imageMode && (references.length !== 1 || references[0].token !== '@Audio1')) return invalidInput()
  const orderedKeys = new Map<string, string>()
  let consecutiveText = ''
  const userPrompt = input.promptParts.map(part => {
    if (!part) return invalidInput()
    if (part.type === 'text') {
      if (typeof part.text !== 'string') return invalidInput()
      consecutiveText += part.text
      if (/@Audio\d/i.test(consecutiveText)) return invalidInput()
      return part.text
    }
    if (part.type === 'timing') {
      if (!input.timingEnabled || !Number.isInteger(part.startMilliseconds) || !Number.isInteger(part.endMilliseconds)
        || part.startMilliseconds < 0 || part.startMilliseconds >= part.endMilliseconds || part.endMilliseconds > targetDurationSeconds * 1000
        || part.startMilliseconds % 100 !== 0 || part.endMilliseconds % 100 !== 0) return invalidInput()
      consecutiveText = ''
      return `[${(part.startMilliseconds / 1000).toFixed(1)}s:${(part.endMilliseconds / 1000).toFixed(1)}s]`
    }
    if (part.type !== 'reference' || imageMode || typeof part.referenceKey !== 'string' || !part.referenceKey || part.referenceKey.length > 255) return invalidInput()
    consecutiveText = ''
    if (!orderedKeys.has(part.referenceKey)) orderedKeys.set(part.referenceKey, `@Audio${orderedKeys.size + 1}`)
    const token = orderedKeys.get(part.referenceKey)!
    if (!tokens.has(token)) return invalidInput()
    return token
  }).join('')
  if (!imageMode && orderedKeys.size !== references.length) return invalidInput()
  const textPrompt = `${userPrompt}\nTarget duration: ${targetDurationSeconds} seconds.`
  if (!userPrompt.trim() || textPrompt.length > AUDIO_SCENE_MAX_PROMPT_CHARS) return invalidInput()
  const orderedReferences = [...references].sort((a, b) => a.token.localeCompare(b.token))
  // Verified against docs.byteplus.com/en/docs/byteplusvoice/seedaudio-01; paid acceptance is still required.
  return {
    model: AUDIO_SCENE_MODEL,
    text_prompt: textPrompt,
    ...(references.length ? { references: orderedReferences.map(reference => reference.kind === 'audio'
      ? { audio_url: reference.signedUrl } : { image_url: reference.signedUrl }) } : {}),
    audio_config: { format: 'mp3', sample_rate: 44100, speech_rate: config.speechRate, loudness_rate: config.loudness, pitch_rate: config.pitch, enable_subtitle: false },
    watermark: { aigc_watermark: false, aigc_metadata: { enable: true, content_producer: 'A47' } },
  }
}
function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null
}
function numericCode(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= 999_999_999 ? value : null
}
async function readResult(response: IncomingMessage): Promise<SeedAudioResult> {
  const chunks: Buffer[] = []
  let byteCount = 0
  const status = response.statusCode ?? 0
  for await (const chunk of response) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    byteCount += bytes.length
    if (byteCount > RESPONSE_BYTE_CAP) throw uncertain('provider_response_too_large', status)
    chunks.push(bytes)
  }
  if (!response.complete) throw uncertain('provider_response_truncated', status)
  let payload: Record<string, unknown> | null = null
  try { payload = record(JSON.parse(Buffer.concat(chunks).toString('utf8'))) } catch { /* A complete rejection need not contain JSON. */ }
  const providerCode = numericCode(payload?.code)
  if ([400, 401, 403, 404, 413, 415, 422, 429].includes(status)) {
    throw new SeedAudioError('The audio provider rejected this request.', 'provider_rejected', 'definite', false, status, providerCode)
  }
  if (status !== 200) throw uncertain('provider_unavailable', status, providerCode)
  if (!payload || (payload.code !== undefined && providerCode !== 0)) throw uncertain('provider_response_invalid', status, providerCode)
  const data = payload.data === undefined ? payload : record(payload.data)
  if (!data || (data.code !== undefined && numericCode(data.code) !== 0)) throw uncertain('provider_response_invalid', status, providerCode)
  const { audio: encoded, duration, original_duration: originalDuration } = data
  if (typeof encoded !== 'string' || !encoded.length) throw uncertain('provider_response_invalid', status, providerCode)
  if (encoded.length > Math.ceil(AUDIO_BYTE_CAP / 3) * 4) throw uncertain('provider_response_too_large', status, providerCode)
  if (encoded.length % 4 || !/^[A-Za-z0-9+/]*={0,2}$/.test(encoded)) throw uncertain('provider_response_invalid', status, providerCode)
  const audio = Buffer.from(encoded, 'base64')
  if (audio.length > AUDIO_BYTE_CAP) throw uncertain('provider_response_too_large', status, providerCode)
  const isMp3 = audio.subarray(0, 3).toString('ascii') === 'ID3' || (audio.length > 3 && audio[0] === 0xff && (audio[1] & 0xe0) === 0xe0)
  if (!isMp3 || audio.toString('base64') !== encoded || typeof duration !== 'number' || !Number.isFinite(duration) || duration <= 0 || duration > 240
    || typeof originalDuration !== 'number' || !Number.isFinite(originalDuration) || originalDuration <= 0 || originalDuration > 120) throw uncertain('provider_response_invalid', status, providerCode)
  return { audio, mimeType: 'audio/mpeg', durationSeconds: duration, originalDurationSeconds: originalDuration, statusCode: status, providerCode }
}

export async function createSeedAudio(input: SeedAudioRequestInput): Promise<SeedAudioResult> {
  if (previewVendorsMustMock()) {
    const audio = previewMp3Buffer()
    return {
      audio,
      mimeType: 'audio/mpeg',
      durationSeconds: 1,
      originalDurationSeconds: 1,
      statusCode: 200,
      providerCode: 0,
    }
  }
  const body = JSON.stringify(buildSeedAudioRequest(input))
  const apiKey = process.env.BYTEPLUS_SEED_AUDIO_API_KEY
  if (!apiKey?.trim()) throw new SeedAudioError('Audio generation is not configured.', 'provider_not_configured', 'definite', false)
  for (const reference of input.references) {
    if (referenceUrl(reference, input.requestId).origin !== process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/, '')) return invalidInput()
  }
  const options: RequestOptions = {
    method: 'POST', agent: false,
    headers: { 'X-Api-Key': apiKey, 'X-Api-Request-Id': input.requestId, 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) },
  }
  return new Promise((resolve, reject) => {
    let transmitted = false
    let settled = false
    let outgoing: ClientRequest | undefined
    const finish = (error?: SeedAudioError, result?: SeedAudioResult) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (error) { reject(error); outgoing?.destroy() }
      else resolve(result!)
    }
    const timer = setTimeout(() => finish(uncertain('provider_timeout')), REQUEST_TIMEOUT_MS)
    try {
      outgoing = request(SEED_AUDIO_ENDPOINT, options, response => {
        void readResult(response).then(result => finish(undefined, result)).catch(error => finish(
          error instanceof SeedAudioError ? error : uncertain('provider_response_truncated', response.statusCode),
        ))
      })
      outgoing.once('socket', socket => socket.once('connect', () => { transmitted = true }))
      outgoing.once('finish', () => { transmitted = true })
      outgoing.once('error', error => {
        const code = (error as NodeJS.ErrnoException).code
        if (!transmitted && (code === 'ENOTFOUND' || code === 'EAI_AGAIN')) {
          finish(new SeedAudioError('The audio provider is unavailable.', 'provider_unavailable', 'definite', true))
        } else finish(uncertain(code === 'ETIMEDOUT' ? 'provider_timeout' : 'provider_unavailable'))
      })
      outgoing.end(body)
    } catch { finish(uncertain('provider_unavailable')) }
  })
}
