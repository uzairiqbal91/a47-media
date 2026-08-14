import {
  PlatformLearningSignalValidationError,
  type SanitizedPlatformLearningSignal,
} from './types'

const SENSITIVE_KEYS = new Set([
  'body',
  'brandkit',
  'clientcopy',
  'content',
  'editorialguideline',
  'guideline',
  'houselens',
  'masterlens',
  'prompt',
  'rawbody',
  'rawcontent',
  'rawcopy',
  'sourcebody',
  'sourcecontent',
  'sourcematerial',
])

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

function normalizedKey(key: string): string {
  return key.toLowerCase().replace(/[^a-z0-9]/g, '')
}

function isSensitiveKey(key: string): boolean {
  const normalized = normalizedKey(key)
  if (SENSITIVE_KEYS.has(normalized)) return true

  if (
    normalized.startsWith('brandkit') ||
    normalized.startsWith('editorialguideline') ||
    normalized.startsWith('houselens') ||
    normalized.startsWith('masterlens') ||
    normalized.startsWith('prompt') ||
    normalized.startsWith('sourcematerial')
  ) {
    return true
  }

  return (
    normalized.startsWith('raw') &&
    ['body', 'content', 'copy', 'material', 'text'].some((term) => normalized.includes(term))
  )
}

function rejectSensitiveFields(value: unknown, seen = new WeakSet<object>()): void {
  if (!value || typeof value !== 'object') return
  if (seen.has(value)) return
  seen.add(value)

  if (Array.isArray(value)) {
    for (const item of value) rejectSensitiveFields(item, seen)
    return
  }

  for (const [key, nestedValue] of Object.entries(value)) {
    if (isSensitiveKey(key)) {
      throw new PlatformLearningSignalValidationError(`Sensitive field is not allowed: ${key}`)
    }
    rejectSensitiveFields(nestedValue, seen)
  }
}

function requireRecord(input: unknown): Record<string, unknown> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new PlatformLearningSignalValidationError('Signal input must be an object')
  }
  return input as Record<string, unknown>
}

function normalizeRequiredToken(value: unknown, field: string, maxLength: number): string {
  if (typeof value !== 'string') {
    throw new PlatformLearningSignalValidationError(`${field} must be a string`)
  }

  const normalized = value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, maxLength)

  if (!normalized) {
    throw new PlatformLearningSignalValidationError(`${field} is required`)
  }
  return normalized
}

function normalizeOptionalToken(value: unknown, field: string, maxLength: number): string | null {
  if (value == null) return null
  return normalizeRequiredToken(value, field, maxLength)
}

function normalizeReasonCodes(value: unknown): string[] {
  if (value == null) return []
  if (!Array.isArray(value)) {
    throw new PlatformLearningSignalValidationError('reasonCodes must be an array')
  }
  if (value.length > 10) {
    throw new PlatformLearningSignalValidationError('reasonCodes must contain at most 10 values')
  }

  const normalized = value.map((code) => normalizeRequiredToken(code, 'reasonCodes', 64))
  return Array.from(new Set(normalized)).sort()
}

function normalizeNote(value: unknown): string | null {
  if (value == null) return null
  if (typeof value !== 'string') {
    throw new PlatformLearningSignalValidationError('abstractedNote must be a string')
  }
  const normalized = value.trim().replace(/\s+/g, ' ')
  if (normalized.length > 240) {
    throw new PlatformLearningSignalValidationError('abstractedNote must be at most 240 characters')
  }
  return normalized || null
}

function normalizeOptionalId(value: unknown, field: string): string | null {
  if (value == null) return null
  if (typeof value !== 'string') {
    throw new PlatformLearningSignalValidationError(`${field} must be a string`)
  }
  const normalized = value.trim()
  if (!UUID_PATTERN.test(normalized)) {
    throw new PlatformLearningSignalValidationError(`${field} must be a UUID`)
  }
  return normalized.toLowerCase()
}

export function sanitizePlatformLearningSignal(
  input: unknown,
): SanitizedPlatformLearningSignal {
  const record = requireRecord(input)
  rejectSensitiveFields(record)

  return {
    signal_type: normalizeRequiredToken(record.signalType, 'signalType', 64),
    failure_signature: normalizeRequiredToken(
      record.failureSignature,
      'failureSignature',
      128,
    ),
    content_format: normalizeOptionalToken(record.format, 'format', 64),
    reason_codes: normalizeReasonCodes(record.reasonCodes),
    abstracted_note: normalizeNote(record.abstractedNote),
    source_workspace_id: normalizeOptionalId(record.sourceWorkspaceId, 'sourceWorkspaceId'),
    content_output_id: normalizeOptionalId(record.contentOutputId, 'contentOutputId'),
  }
}
