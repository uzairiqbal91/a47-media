import { VOICE_CLONE_CENTS } from '@/lib/usage/prices'
/**
 * What one voice clone costs, in credits.
 *
 * ─── This must equal what the DATABASE deducts ───
 *
 * The charge is not parameterised: `reserve_voice_clone_credits`
 * (`supabase/migrations/20260818000600_voice_clone_billing_ledger.sql`) refuses below 5, deducts
 * exactly 5, and the ledger's own CHECK pins `amount = 5`. This constant is display and gating
 * ONLY — nothing passes it to the RPC — so when the two disagree the app is simply lying, and it
 * did: the button read "New voice clone — 2 credits", the insufficient-credits message said "You
 * need 2 credits", and the gate `availableCredits < VOICE_CLONE_COST` ENABLED the button for
 * anyone holding 2, 3 or 4 credits, whose click then failed with "Insufficient credits" from a
 * balance the screen had just told them was enough.
 *
 * Refunds were never affected: `refundCloneCredits` reads `credits_charged` off the stored clone
 * row, so a failed clone always returned the 5 that were taken.
 *
 * `voice-clone-cost-matches-the-charge.test.ts` reads the migration and fails if these drift
 * again — the number shown has to come from the thing that decides it.
 */
/** ENG-1142: usage cents, pinned in SQL (`reserve_voice_clone_credits`). */
export const VOICE_CLONE_COST = VOICE_CLONE_CENTS
export const VOICE_CLONE_MIN_SECONDS = 10
export const VOICE_CLONE_MAX_SECONDS = 60
export const VOICE_CLONE_MAX_BYTES = 10 * 1024 * 1024
export const VOICE_CLONE_CREATION_MARKER = 'voice_clone_creation_started'
export const VOICE_CLONE_SAMPLE_UPLOAD_MARKER = 'voice_clone_sample_upload_started'
export const VOICE_CLONE_PROVIDER_ATTEMPT_MARKER = 'provider_registration_started'
export const VOICE_CLONE_PROVIDER_ALERTING_MARKER = 'provider_reconciliation_alerting'
export const VOICE_CLONE_PROVIDER_ALERTED_MARKER = 'provider_reconciliation_alerted'
export const VOICE_CLONE_PROVIDER_SUCCEEDED_MARKER = 'provider_registration_succeeded'
export const VOICE_CLONE_DEBIT_CONFIRMED_MARKER = 'voice_clone_debit_confirmed'
export const VOICE_CLONE_CREDIT_RECONCILIATION_MARKER = 'credit_indeterminate'

export const QWEN_AUDIO_CLONE_LANGUAGES = [
  { code: 'ar', label: 'Arabic' },
  { code: 'zh', label: 'Chinese' },
  { code: 'en', label: 'English' },
  { code: 'fil', label: 'Filipino' },
  { code: 'fr', label: 'French' },
  { code: 'de', label: 'German' },
  { code: 'id', label: 'Indonesian' },
  { code: 'it', label: 'Italian' },
  { code: 'ja', label: 'Japanese' },
  { code: 'ko', label: 'Korean' },
  { code: 'ms', label: 'Bahasa Melayu' },
  { code: 'pt', label: 'Portuguese' },
  { code: 'ru', label: 'Russian' },
  { code: 'es', label: 'Spanish' },
  { code: 'th', label: 'Thai' },
  { code: 'vi', label: 'Vietnamese' },
] as const

export type QwenAudioCloneLanguage = (typeof QWEN_AUDIO_CLONE_LANGUAGES)[number]['code']

export function isQwenAudioCloneLanguage(value: unknown): value is QwenAudioCloneLanguage {
  return QWEN_AUDIO_CLONE_LANGUAGES.some((language) => language.code === value)
}

export type VoiceCloneProviderAdapter = 'qwen_tts_legacy' | 'qwen_audio'
export type VoiceCloneProviderStatus = 'deploying' | 'ok' | 'rejected' | 'unknown'

export const VOICE_CLONE_MODEL_BY_ADAPTER = {
  qwen_tts_legacy: 'qwen3-tts-vc-2026-01-22',
  qwen_audio: 'qwen-audio-3.0-tts-flash',
} as const satisfies Record<VoiceCloneProviderAdapter, string>

export function isVoiceCloneProviderBinding(
  providerAdapter: unknown,
  model: unknown,
): providerAdapter is VoiceCloneProviderAdapter {
  return (providerAdapter === 'qwen_tts_legacy' || providerAdapter === 'qwen_audio')
    && model === VOICE_CLONE_MODEL_BY_ADAPTER[providerAdapter]
}

export type StudioVoiceSelection =
  | { type: 'stock'; model: string; voiceId: string }
  | { type: 'clone'; cloneId: string }

export type StudioCloneStatus = 'registering' | 'ready' | 'failed' | 'deleting'
export type StudioCloneErrorCode =
  | 'validation'
  | 'provider'
  | 'timeout'
  | 'insufficient_credits'
  | 'credit_indeterminate'
  | null

export interface StudioClonedVoice {
  id: string
  name: string
  status: StudioCloneStatus
  sampleDurationSeconds: number | null
  sampleUrl: string | null
  creditsCharged: number
  creditsRefunded: boolean
  errorCode: StudioCloneErrorCode
  errorMessage: string | null
  createdAt: string
  /** A browser-safe capability flag; it never exposes provider identifiers or status. */
  requiresStatusRefresh?: boolean
}

export interface StudioClonedVoiceServerRow {
  id: string
  name: string
  status: string
  sample_duration_seconds: number | null
  credits_charged: number
  credits_refunded: boolean
  error_code: string | null
  created_at: string
  provider_adapter?: unknown
}

const BASE62 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * Fits the provider's 16-character limit while retaining a 12-character base62
 * namespace (~71 bits). Long division avoids a Node-only crypto dependency so the
 * shared contract remains safe to import from client components.
 */
export function deriveCloneProviderName(cloneId: string): string {
  if (!UUID_PATTERN.test(cloneId)) {
    throw new Error('Clone id must be a valid UUID')
  }

  let hexadecimalDigits = cloneId.replaceAll('-', '').toLowerCase().split('').map((digit) =>
    Number.parseInt(digit, 16),
  )
  let token = ''

  for (let place = 0; place < 12; place += 1) {
    const quotient: number[] = []
    let remainder = 0
    for (const digit of hexadecimalDigits) {
      const value = remainder * 16 + digit
      const nextDigit = Math.floor(value / BASE62.length)
      remainder = value % BASE62.length
      if (quotient.length > 0 || nextDigit > 0) quotient.push(nextDigit)
    }
    token = BASE62[remainder] + token
    hexadecimalDigits = quotient
  }

  return `a47_${token}`
}

/** A compact, provider-safe Qwen-Audio enrollment prefix derived from the clone UUID. */
export function deriveQwenAudioClonePrefix(cloneId: string): string {
  return deriveCloneProviderName(cloneId).replace('a47_', 'a47').slice(0, 10)
}

export function isQwenAudioCloneCreationEnabled(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return env.QWEN_AUDIO_VOICE_CLONING_ENABLED === 'true'
}

const ERROR_MESSAGES: Record<Exclude<StudioCloneErrorCode, null>, string> = {
  validation: 'The voice sample could not be validated.',
  provider: 'The voice provider could not create this clone.',
  timeout: 'Voice cloning timed out. Please try again.',
  insufficient_credits: `You need ${VOICE_CLONE_COST} credits to create a voice.`,
  credit_indeterminate: "We're checking your credit charge. Our team has been notified.",
}

function safeStatus(status: string): StudioCloneStatus {
  return status === 'registering' || status === 'ready' || status === 'deleting'
    ? status
    : 'failed'
}

function safeErrorCode(errorCode: string | null): StudioCloneErrorCode {
  return errorCode === 'validation' || errorCode === 'provider' || errorCode === 'timeout'
    || errorCode === 'insufficient_credits'
    || errorCode === 'credit_indeterminate'
    ? errorCode
    : null
}

/** Maps only consumer-safe fields; raw provider errors, IDs, and object paths are ignored. */
export function mapStudioClonedVoice(
  row: StudioClonedVoiceServerRow,
  sampleUrl: string | null,
): StudioClonedVoice {
  const errorCode = safeErrorCode(row.error_code)
  return {
    id: row.id,
    name: row.name,
    status: safeStatus(row.status),
    sampleDurationSeconds: row.sample_duration_seconds,
    sampleUrl,
    creditsCharged: row.credits_charged,
    creditsRefunded: row.credits_refunded,
    errorCode,
    errorMessage: errorCode ? ERROR_MESSAGES[errorCode] : null,
    createdAt: row.created_at,
    requiresStatusRefresh: row.status === 'registering' && row.provider_adapter === 'qwen_audio',
  }
}
