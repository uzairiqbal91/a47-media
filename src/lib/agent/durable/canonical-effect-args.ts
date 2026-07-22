import { createHash } from 'node:crypto'

const MAX_PRIVATE_ARGS_BYTES = 64 * 1024
const SENSITIVE_KEY_FRAGMENTS = [
  'token',
  'secret',
  'credential',
  'apikey',
  'authorization',
  'password',
  'cookie',
  'header',
  'request',
  'body',
  'payload',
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

function normalizedKey(key: string): string {
  return key.toLowerCase().replace(/[^a-z0-9]/g, '')
}

function isSensitivePrivateKey(key: string): boolean {
  const normalized = normalizedKey(key)
  return SENSITIVE_KEY_FRAGMENTS.some((fragment) => normalized.includes(fragment))
}

function redactPrivateValue(value: unknown, seen: WeakSet<object>): CanonicalJson {
  if (value === undefined || value === null) return null
  if (typeof value === 'string' || typeof value === 'boolean') return value
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error('Private effect arguments must contain finite numbers')
    return Object.is(value, -0) ? 0 : value
  }
  if (typeof value !== 'object') {
    throw new Error(`Private effect arguments contain unsupported ${typeof value} value`)
  }
  if (seen.has(value)) throw new Error('Private effect arguments must not contain cycles')
  seen.add(value)
  try {
    if (Array.isArray(value)) return value.map((item) => redactPrivateValue(item, seen))
    const prototype = Object.getPrototypeOf(value)
    if (prototype !== Object.prototype && prototype !== null) {
      throw new Error('Private effect arguments must contain only JSON objects')
    }
    const redacted: Record<string, CanonicalJson> = {}
    for (const key of Object.keys(value).sort()) {
      if (isSensitivePrivateKey(key)) continue
      const item = (value as Record<string, unknown>)[key]
      if (item !== undefined) redacted[key] = redactPrivateValue(item, seen)
    }
    return redacted
  } finally {
    seen.delete(value)
  }
}

/**
 * Redacts recovery-only private arguments before persistence and rejects an oversized document.
 * Callers should omit privateArgs entirely when canonical domain rows can rebuild the command.
 */
export function preparePrivateEffectArgs(value: unknown): CanonicalJson {
  const redacted = redactPrivateValue(value, new WeakSet())
  if (Buffer.byteLength(JSON.stringify(redacted), 'utf8') > MAX_PRIVATE_ARGS_BYTES) {
    throw new Error('Private effect arguments exceed the 64 KiB limit')
  }
  return redacted
}
