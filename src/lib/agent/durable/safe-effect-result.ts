const MAX_DEPTH = 8
const MAX_COLLECTION_ENTRIES = 100
const MAX_KEY_LENGTH = 200
const MAX_STRING_LENGTH = 8_000

export const MAX_SAFE_EFFECT_RESULT_BYTES = 32 * 1024

const SENSITIVE_KEY_FRAGMENTS = [
  'token',
  'secret',
  'credential',
  'apikey',
  'authorization',
  'password',
  'cookie',
  'privatekey',
  'signingkey',
  'servicekey',
  'bearer',
  'session',
  'jwt',
  'headers',
] as const

function isSensitiveKey(key: string): boolean {
  const normalized = key.toLowerCase().replace(/[^a-z0-9]/g, '')
  return SENSITIVE_KEY_FRAGMENTS.some((fragment) => normalized.includes(fragment))
}

function projectJson(value: unknown, path: string, depth: number): unknown {
  if (depth > MAX_DEPTH) throw new Error(`safe result exceeds maximum depth at ${path}`)
  if (value === null || typeof value === 'boolean') return value
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error(`safe result contains a non-finite number at ${path}`)
    return value
  }
  if (typeof value === 'string') {
    if (value.length > MAX_STRING_LENGTH) {
      throw new Error(`safe result string exceeds ${MAX_STRING_LENGTH} characters at ${path}`)
    }
    return value
  }
  if (Array.isArray(value)) {
    if (value.length > MAX_COLLECTION_ENTRIES) {
      throw new Error(`safe result array has too many entries at ${path}`)
    }
    return value.map((entry, index) => projectJson(entry, `${path}[${index}]`, depth + 1))
  }
  if (!value || typeof value !== 'object') {
    throw new Error(`safe result contains a non-JSON value at ${path}`)
  }
  const prototype = Object.getPrototypeOf(value)
  if (prototype !== Object.prototype && prototype !== null) {
    throw new Error(`safe result contains a non-plain object at ${path}`)
  }
  if (Object.getOwnPropertySymbols(value).length > 0) {
    throw new Error(`safe result contains symbol keys at ${path}`)
  }
  const descriptors = Object.getOwnPropertyDescriptors(value)
  const entries = Object.entries(descriptors)
  if (entries.length > MAX_COLLECTION_ENTRIES) {
    throw new Error(`safe result object has too many entries at ${path}`)
  }
  const projected: Record<string, unknown> = {}
  for (const [key, descriptor] of entries) {
    if (
      key.length === 0
      || key.length > MAX_KEY_LENGTH
      || isSensitiveKey(key)
      || !('value' in descriptor)
      || descriptor.value === undefined
    ) {
      throw new Error(`safe result contains an unsafe field at ${path}.${key}`)
    }
    projected[key] = projectJson(descriptor.value, `${path}.${key}`, depth + 1)
  }
  return projected
}

/**
 * Produces the only value that may cross the durable safe_result write boundary.
 * It rejects rather than truncates so callers cannot mistake a partial result for
 * the exact replay value that was committed.
 */
export function projectSafeEffectResult(value: unknown): Record<string, unknown> {
  const projected = projectJson(value, '$', 0)
  if (!projected || typeof projected !== 'object' || Array.isArray(projected)) {
    throw new Error('safe result must be a JSON object')
  }
  const encoded = JSON.stringify(projected)
  if (Buffer.byteLength(encoded, 'utf8') > MAX_SAFE_EFFECT_RESULT_BYTES) {
    throw new Error(`safe result exceeds ${MAX_SAFE_EFFECT_RESULT_BYTES} bytes`)
  }
  return projected as Record<string, unknown>
}
