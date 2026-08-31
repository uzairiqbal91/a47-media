import { parsePcmWav } from './audio-utils'
import {
  DashScopeVoiceCloneError,
  synthesizeCloneSpeech,
  type DashScopeVoiceErrorCode,
  type SynthesizeResult,
} from './dashscope-tts'
import type { QwenAudioCloneLanguage, VoiceCloneProviderStatus } from './voice-clones'

const DEFAULT_DASHSCOPE_BASE_URL = 'https://dashscope-intl.aliyuncs.com/api/v1'
const QWEN_AUDIO_TTS_MODEL = 'qwen-audio-3.0-tts-flash' as const
const VOICE_ENROLLMENT_MODEL = 'voice-enrollment'
const DEFAULT_QUERY_TIMEOUT_MS = 30_000
const PREFIX_PATTERN = /^[A-Za-z0-9]{10}$/
const WORKSPACE_SINGAPORE_HOST_PATTERN = /^[A-Za-z0-9-]+\.ap-southeast-1\.maas\.aliyuncs\.com$/
const EXACT_DNS_HOST_PATTERN = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/
const PROVIDER_METADATA_PATTERN = /^[A-Za-z0-9_.-]{1,100}$/

export interface QwenAudioRegistration {
  voiceId: string
  model: 'qwen-audio-3.0-tts-flash'
  status: 'deploying' | 'ok'
  requestId: string
}

interface ProviderResponse {
  output?: Record<string, unknown>
  request_id?: unknown
}

function providerRequestId(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function safeProviderMetadata(value: unknown): string | undefined {
  return typeof value === 'string' && PROVIDER_METADATA_PATTERN.test(value) ? value : undefined
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function qwenAudioConfiguration(): {
  apiKey: string
  customizationEndpoint: string
  speechSynthesisEndpoint: string
} {
  const apiKey = process.env.DASHSCOPE_API_KEY
  if (!apiKey) {
    throw new DashScopeVoiceCloneError(
      'CONFIG',
      'DASHSCOPE_API_KEY is not configured',
      undefined,
      false,
    )
  }

  let baseUrl: URL
  try {
    baseUrl = new URL(process.env.DASHSCOPE_BASE_URL?.trim() || DEFAULT_DASHSCOPE_BASE_URL)
  } catch {
    throw new DashScopeVoiceCloneError(
      'CONFIG',
      'DASHSCOPE_BASE_URL is invalid.',
      undefined,
      false,
    )
  }

  const basePath = baseUrl.pathname.replace(/\/+$/, '')
  const allowedHost = baseUrl.hostname === 'dashscope-intl.aliyuncs.com'
    || WORKSPACE_SINGAPORE_HOST_PATTERN.test(baseUrl.hostname)
  if (
    baseUrl.protocol !== 'https:'
    || !allowedHost
    || basePath !== '/api/v1'
    || baseUrl.username !== ''
    || baseUrl.password !== ''
    || baseUrl.search !== ''
    || baseUrl.hash !== ''
  ) {
    throw new DashScopeVoiceCloneError(
      'CONFIG',
      'DASHSCOPE_BASE_URL must be an approved Singapore DashScope API base URL.',
      undefined,
      false,
    )
  }

  return {
    apiKey,
    customizationEndpoint: `${baseUrl.origin}${basePath}/services/audio/tts/customization`,
    speechSynthesisEndpoint: `${baseUrl.origin}${basePath}/services/audio/tts/SpeechSynthesizer`,
  }
}

function providerErrorCode(status: number, providerCode: unknown): DashScopeVoiceErrorCode {
  if (status === 400 && providerCode === 'BadRequest.VoiceNotFound') return 'VOICE_NOT_FOUND'
  if (status === 401 || status === 403) return 'AUTH'
  if (status === 408 || status === 504) return 'TIMEOUT'
  if (status >= 400 && status < 500 && status !== 429) return 'VALIDATION'
  return 'PROVIDER'
}

function providerErrorMessage(code: DashScopeVoiceErrorCode, operation: string): string {
  if (code === 'VOICE_NOT_FOUND') return 'DashScope voice does not exist.'
  if (code === 'AUTH') return 'DashScope voice request was not authorized.'
  if (code === 'TIMEOUT') return `DashScope voice ${operation} timed out.`
  if (code === 'VALIDATION') return `DashScope voice ${operation} was rejected.`
  return `DashScope voice ${operation} failed.`
}

function isTimeoutError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null || !('name' in error)) return false
  const name = String(error.name)
  return name === 'AbortError' || name === 'TimeoutError'
}

async function postVoiceManagement(
  requestBody: Record<string, unknown>,
  options: {
    operation: string
    deadlineMs?: number
    signal?: AbortSignal
  },
): Promise<ProviderResponse> {
  const { apiKey, customizationEndpoint } = qwenAudioConfiguration()
  let signal = options.signal
  if (options.deadlineMs !== undefined) {
    const remainingMs = options.deadlineMs - Date.now()
    if (remainingMs <= 0) {
      throw new DashScopeVoiceCloneError(
        'TIMEOUT',
        `DashScope voice ${options.operation} deadline exhausted.`,
        undefined,
        false,
      )
    }
    signal = AbortSignal.timeout(remainingMs)
  }

  let response: Response
  try {
    response = await fetch(customizationEndpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`,
      },
      body: JSON.stringify(requestBody),
      ...(signal ? { signal } : {}),
    })
  } catch (error) {
    const code: DashScopeVoiceErrorCode = isTimeoutError(error) ? 'TIMEOUT' : 'PROVIDER'
    throw new DashScopeVoiceCloneError(
      code,
      providerErrorMessage(code, options.operation),
      undefined,
      true,
    )
  }

  if (!response.ok) {
    const body = await response.text().catch(() => '')
    let providerCode: unknown
    let requestId: unknown
    try {
      const parsed = JSON.parse(body)
      providerCode = parsed?.code
      requestId = parsed?.request_id
    } catch { /* no structured metadata */ }
    const code = providerErrorCode(response.status, providerCode)
    throw new DashScopeVoiceCloneError(
      code,
      providerErrorMessage(code, options.operation),
      response.status,
      true,
      undefined,
      {
        providerCode: safeProviderMetadata(providerCode),
        requestId: safeProviderMetadata(requestId),
      },
    )
  }

  try {
    const data: unknown = await response.json()
    if (!isRecord(data)) throw new Error('invalid response shape')
    return data as ProviderResponse
  } catch {
    throw new DashScopeVoiceCloneError(
      'PROVIDER',
      `DashScope voice ${options.operation} returned an invalid response.`,
      response.status,
    )
  }
}

function configuredQwenAudioOutputHost(): string {
  const host = process.env.DASHSCOPE_QWEN_AUDIO_OUTPUT_HOST?.trim().toLowerCase()
  if (!host) {
    throw new DashScopeVoiceCloneError(
      'CONFIG',
      'DASHSCOPE_QWEN_AUDIO_OUTPUT_HOST is not configured.',
      undefined,
      false,
    )
  }

  let parsed: URL
  try {
    parsed = new URL(`https://${host}`)
  } catch {
    throw new DashScopeVoiceCloneError(
      'CONFIG',
      'DASHSCOPE_QWEN_AUDIO_OUTPUT_HOST is invalid.',
      undefined,
      false,
    )
  }
  if (
    !EXACT_DNS_HOST_PATTERN.test(host)
    || parsed.hostname !== host
    || parsed.port !== ''
    || parsed.pathname !== '/'
    || parsed.search !== ''
    || parsed.hash !== ''
  ) {
    throw new DashScopeVoiceCloneError(
      'CONFIG',
      'DASHSCOPE_QWEN_AUDIO_OUTPUT_HOST must be one exact hostname.',
      undefined,
      false,
    )
  }
  return host
}

function prepareApprovedQwenAudioOutputUrl(value: string, approvedHost: string): string | null {
  try {
    const url = new URL(value)
    if (
      (url.protocol !== 'http:' && url.protocol !== 'https:')
      || url.hostname !== approvedHost
      || url.username !== ''
      || url.password !== ''
      || url.port !== ''
      || url.hash !== ''
    ) return null
    url.protocol = 'https:'
    return url.toString()
  } catch {
    return null
  }
}

export async function registerQwenAudioVoice(options: {
  signedAudioUrl: string
  prefix: string
  languageHint: QwenAudioCloneLanguage
  deadlineMs: number
}): Promise<QwenAudioRegistration> {
  if (!PREFIX_PATTERN.test(options.prefix)) {
    throw new DashScopeVoiceCloneError(
      'VALIDATION',
      'Qwen-Audio voice prefix must be exactly 10 alphanumeric characters.',
      undefined,
      false,
    )
  }

  let signedAudioUrl: URL
  try {
    signedAudioUrl = new URL(options.signedAudioUrl)
  } catch {
    throw new DashScopeVoiceCloneError(
      'VALIDATION',
      'Voice sample URL is invalid.',
      undefined,
      false,
    )
  }
  if (
    signedAudioUrl.protocol !== 'https:'
    || signedAudioUrl.username !== ''
    || signedAudioUrl.password !== ''
  ) {
    throw new DashScopeVoiceCloneError(
      'VALIDATION',
      'Voice sample URL must use HTTPS without embedded credentials.',
      undefined,
      false,
    )
  }

  const data = await postVoiceManagement({
    model: VOICE_ENROLLMENT_MODEL,
    input: {
      action: 'create_voice',
      target_model: QWEN_AUDIO_TTS_MODEL,
      prefix: options.prefix,
      url: options.signedAudioUrl,
      language_hints: [options.languageHint],
      max_prompt_audio_length: 20,
      enable_preprocess: true,
      enable_volume_normalization: 'false',
    },
  }, { operation: 'registration', deadlineMs: options.deadlineMs })

  const voiceId = data.output?.voice_id
  if (typeof voiceId !== 'string' || voiceId.length === 0) {
    throw new DashScopeVoiceCloneError(
      'PROVIDER',
      'DashScope voice registration returned no voice ID.',
    )
  }

  const providerStatus = data.output?.status
  if (providerStatus !== undefined && providerStatus !== 'DEPLOYING' && providerStatus !== 'OK') {
    throw new DashScopeVoiceCloneError(
      'PROVIDER',
      'DashScope voice registration returned an invalid status.',
    )
  }

  return {
    voiceId,
    model: QWEN_AUDIO_TTS_MODEL,
    status: providerStatus === 'OK' ? 'ok' : 'deploying',
    requestId: providerRequestId(data.request_id),
  }
}

export async function queryQwenAudioVoice(options: {
  voiceId: string
  deadlineMs?: number
}): Promise<{ status: VoiceCloneProviderStatus; requestId: string }> {
  const data = await postVoiceManagement({
    model: VOICE_ENROLLMENT_MODEL,
    input: {
      action: 'query_voice',
      voice_id: options.voiceId,
    },
  }, {
    operation: 'status query',
    deadlineMs: options.deadlineMs ?? Date.now() + DEFAULT_QUERY_TIMEOUT_MS,
  })

  const providerStatus = data.output?.status
  const status: VoiceCloneProviderStatus = providerStatus === 'DEPLOYING'
    ? 'deploying'
    : providerStatus === 'OK'
      ? 'ok'
      : providerStatus === 'UNDEPLOYED'
        ? 'rejected'
        : 'unknown'

  return { status, requestId: providerRequestId(data.request_id) }
}

export async function deleteQwenAudioVoice(
  voiceId: string,
  options: { signal?: AbortSignal } = {},
): Promise<string> {
  const data = await postVoiceManagement({
    model: VOICE_ENROLLMENT_MODEL,
    input: {
      action: 'delete_voice',
      voice_id: voiceId,
    },
  }, { operation: 'deletion', signal: options.signal })

  return providerRequestId(data.request_id)
}

export async function synthesizeQwenAudioCloneSpeech(options: {
  text: string
  voiceId: string
  deadlineMs?: number
}): Promise<SynthesizeResult> {
  const approvedOutputHost = configuredQwenAudioOutputHost()
  const { speechSynthesisEndpoint } = qwenAudioConfiguration()
  const result = await synthesizeCloneSpeech({
    text: options.text,
    dashscopeVoiceId: options.voiceId,
    model: QWEN_AUDIO_TTS_MODEL,
    deadlineMs: options.deadlineMs,
    endpoint: speechSynthesisEndpoint,
    format: 'wav',
    sampleRate: 24_000,
    prepareAudioUrl: (url) => prepareApprovedQwenAudioOutputUrl(url, approvedOutputHost),
  })

  try {
    parsePcmWav(result.audioBuffer)
  } catch {
    throw new DashScopeVoiceCloneError(
      'PROVIDER',
      'DashScope returned incompatible voice audio.',
    )
  }

  return result
}
