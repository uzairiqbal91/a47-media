import { createHash } from 'node:crypto'

const MAX_PRIVATE_ARGS_BYTES = 64 * 1024
const SENSITIVE_RECOVERY_KEY_FRAGMENTS = [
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
] as const

type CanonicalJson = null | boolean | number | string | CanonicalJson[] | {
  [key: string]: CanonicalJson
}

const OMIT = Symbol('omit-effect-arg')

function assertToolVersion(toolVersion: number): void {
  if (!Number.isInteger(toolVersion) || toolVersion < 1) {
    throw new Error('toolVersion must be a positive integer')
  }
}

function canonicalValue(
  value: unknown,
  seen: WeakSet<object>,
  inArray: boolean,
): CanonicalJson | typeof OMIT {
  if (value === undefined) return inArray ? null : OMIT
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error('Effect arguments must contain finite numbers')
    return Object.is(value, -0) ? 0 : value
  }
  if (typeof value !== 'object') {
    throw new Error(`Effect arguments contain unsupported ${typeof value} value`)
  }
  if (seen.has(value)) throw new Error('Effect arguments must not contain cycles')
  seen.add(value)
  try {
    if (Array.isArray(value)) {
      return value.map((item) => {
        const normalized = canonicalValue(item, seen, true)
        return normalized === OMIT ? null : normalized
      })
    }

    const prototype = Object.getPrototypeOf(value)
    if (prototype !== Object.prototype && prototype !== null) {
      throw new Error('Effect arguments must contain only JSON objects')
    }
    const result: Record<string, CanonicalJson> = {}
    for (const key of Object.keys(value).sort()) {
      const normalized = canonicalValue((value as Record<string, unknown>)[key], seen, false)
      if (normalized !== OMIT) result[key] = normalized
    }
    return result
  } finally {
    seen.delete(value)
  }
}

function normalizeArgs(args: unknown): CanonicalJson {
  const normalized = canonicalValue(args, new WeakSet(), true)
  return normalized === OMIT ? null : normalized
}

/** Canonical JSON identity. Object keys sort recursively; arrays intentionally retain order. */
export function canonicalizeEffectArgs(args: unknown, toolVersion: number): string {
  assertToolVersion(toolVersion)
  return JSON.stringify({ args: normalizeArgs(args), toolVersion })
}

export function hashEffectArgs(args: unknown, toolVersion: number): string {
  return createHash('sha256').update(canonicalizeEffectArgs(args, toolVersion)).digest('hex')
}

export function deriveProviderIdempotencyKey(input: {
  taskId: string
  toolCallId: string
  toolVersion: number
  canonicalArgsHash: string
}): string {
  assertToolVersion(input.toolVersion)
  const digest = createHash('sha256')
    .update(
      `a47-agent-effect:v1:${input.taskId}:${input.toolCallId}:${input.toolVersion}:${input.canonicalArgsHash}`,
    )
    .digest('hex')
  return `a47-effect-${digest}`
}

const UUID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * The same idempotency key, in a form `deduct_credits` can actually accept.
 *
 * `deriveProviderIdempotencyKey` returns `a47-effect-<64 hex>` — deliberately not a UUID, because
 * the effect ledger keys on text. But `public.deduct_credits(p_dedupe_id uuid)` takes a UUID, and
 * PostgREST refuses the cast: `invalid input syntax for type uuid`. Every metered inspection tool
 * (`read_image_url`, `read_attachment`, `watch_video`) therefore FAILED TO CHARGE whenever it ran
 * through the durable effect handler — the tool refused, no vendor call was made, and because the
 * RPC error was never logged the whole thing was invisible. Production's last successful
 * `read_image_url` charge was 2026-07-26, days after the ledger landed on 2026-07-22.
 *
 * Hashing rather than truncating the existing digest keeps this independent of that key's format,
 * and DETERMINISTIC is the whole point: a replayed effect must produce the same dedupe id, or the
 * guard in `deduct_credits` stops guarding and a retry double-charges.
 *
 * A key that is ALREADY a UUID passes through untouched — the non-durable dispatch path mints one
 * with `randomUUID()`, and rewriting it would change behaviour that was never broken.
 */
export function dedupeUuidFromIdempotencyKey(key: string): string {
  if (UUID_SHAPE.test(key)) return key.toLowerCase()
  const hex = createHash('sha256').update(`a47-dedupe:v1:${key}`).digest('hex')
  // Stamp version 8 (RFC 9562 custom) and the 10xx variant, so this is a well-formed UUID rather
  // than 32 arbitrary hex characters that merely happen to parse.
  const variant = ((parseInt(hex[16], 16) & 0x3) | 0x8).toString(16)
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    `8${hex.slice(13, 16)}`,
    `${variant}${hex.slice(17, 20)}`,
    hex.slice(20, 32),
  ].join('-')
}

function normalizedKey(key: string): string {
  return key.toLowerCase().replace(/[^a-z0-9]/g, '')
}

function isSensitiveRecoveryKey(key: string): boolean {
  const normalized = normalizedKey(key)
  if (SENSITIVE_RECOVERY_KEY_FRAGMENTS.some((fragment) => normalized.includes(fragment))) {
    return true
  }
  if (normalized === 'auth' || normalized === 'headers' || normalized.startsWith('auth')) {
    return true
  }
  return (normalized.startsWith('provider') || normalized.startsWith('raw'))
    && ['request', 'body', 'payload', 'header'].some((fragment) => normalized.includes(fragment))
}

function recoveryScalar(value: unknown, context: string): CanonicalJson {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error('Private effect arguments must contain finite numbers')
    return Object.is(value, -0) ? 0 : value
  }
  throw new Error(`${context} must be a bounded scalar`)
}

/**
 * Validates a tool-specific, flat recovery document before persistence.
 * Callers should omit privateArgs entirely when canonical domain rows can rebuild the command.
 */
export function preparePrivateEffectArgs(
  value: unknown,
  allowedFields: readonly string[],
): CanonicalJson {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Private effect arguments must be a flat JSON object')
  }
  const prototype = Object.getPrototypeOf(value)
  if (prototype !== Object.prototype && prototype !== null) {
    throw new Error('Private effect arguments must be a plain flat JSON object')
  }
  if (!Array.isArray(allowedFields)) {
    throw new Error('Private effect argument allowed fields are required')
  }
  const allowed = new Set<string>()
  for (const field of allowedFields) {
    if (typeof field !== 'string' || !field || allowed.has(field)) {
      throw new Error('Private effect argument allowed fields must be unique non-empty strings')
    }
    if (isSensitiveRecoveryKey(field)) {
      throw new Error(`Private effect argument field ${field} is sensitive and cannot be allowed`)
    }
    allowed.add(field)
  }

  const prepared: Record<string, CanonicalJson> = {}
  for (const key of Object.keys(value).sort()) {
    if (!allowed.has(key)) {
      throw new Error(`Private effect argument field ${key} is not allowlisted`)
    }
    if (isSensitiveRecoveryKey(key)) {
      throw new Error(`Private effect argument field ${key} is sensitive`)
    }
    const item = (value as Record<string, unknown>)[key]
    if (Array.isArray(item)) {
      prepared[key] = item.map((entry) => {
        if (Array.isArray(entry) || (entry !== null && typeof entry === 'object')) {
          throw new Error(`Private effect argument field ${key} must be a scalar array`)
        }
        return recoveryScalar(entry, `Private effect argument field ${key}`)
      })
    } else if (item !== null && typeof item === 'object') {
      throw new Error(`Private effect arguments must be flat; ${key} is nested`)
    } else {
      prepared[key] = recoveryScalar(item, `Private effect argument field ${key}`)
    }
  }

  if (Buffer.byteLength(JSON.stringify(prepared), 'utf8') > MAX_PRIVATE_ARGS_BYTES) {
    throw new Error('Private effect arguments exceed the 64 KiB limit')
  }
  return prepared
}
