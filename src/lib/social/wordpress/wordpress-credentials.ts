import crypto from 'crypto'

/**
 * AES-256-GCM encryption for WordPress connector credentials, ported from
 * NewsroomOS (`src/server/connectors/credentials.ts`).
 *
 * The key comes from `CONNECTOR_ENCRYPTION_KEY` (same env name as NewsroomOS so
 * a key can be shared across projects). It accepts a base64 32-byte key, a
 * 64-char hex key, or any passphrase (hashed to 32 bytes via SHA-256). All
 * supported derivations are tried on decrypt so rows survive a key-format change.
 */

const ALGORITHM = 'aes-256-gcm'
const IV_LENGTH = 12
const TAG_LENGTH = 16

function uniqueBuffers(buffers: Buffer[]): Buffer[] {
  const seen = new Set<string>()
  return buffers.filter((buffer) => {
    const id = buffer.toString('hex')
    if (seen.has(id)) return false
    seen.add(id)
    return true
  })
}

function getEncryptionKeys(): Buffer[] {
  const raw = process.env.CONNECTOR_ENCRYPTION_KEY
  if (!raw || !raw.trim()) {
    throw new Error(
      'CONNECTOR_ENCRYPTION_KEY is not set. WordPress credentials cannot be encrypted/decrypted without it.',
    )
  }
  const trimmed = raw.trim()
  const candidates: Buffer[] = []

  try {
    const decoded = Buffer.from(trimmed, 'base64')
    if (decoded.length === 32 && decoded.toString('base64').replace(/=+$/, '') === trimmed.replace(/=+$/, '')) {
      candidates.push(decoded)
    }
  } catch {
    // Fall through to the hash-based key below.
  }

  if (/^[a-f0-9]{64}$/i.test(trimmed)) {
    candidates.push(Buffer.from(trimmed, 'hex'))
  }

  candidates.push(crypto.createHash('sha256').update(trimmed, 'utf8').digest())

  return uniqueBuffers(candidates)
}

/** Encrypt a JSON-serialisable payload → iv(12) || tag(16) || ciphertext. */
export function encryptWordPressCredentials(payload: unknown): Buffer {
  const key = getEncryptionKeys()[0]
  const iv = crypto.randomBytes(IV_LENGTH)
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv)
  const json = JSON.stringify(payload)
  const encrypted = Buffer.concat([cipher.update(json, 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()
  return Buffer.concat([iv, tag, encrypted])
}

/** Decrypt a buffer produced by {@link encryptWordPressCredentials}. */
export function decryptWordPressCredentials<T = unknown>(encryptedPayload: Buffer): T {
  const iv = encryptedPayload.subarray(0, IV_LENGTH)
  const tag = encryptedPayload.subarray(IV_LENGTH, IV_LENGTH + TAG_LENGTH)
  const ciphertext = encryptedPayload.subarray(IV_LENGTH + TAG_LENGTH)

  for (const key of getEncryptionKeys()) {
    try {
      const decipher = crypto.createDecipheriv(ALGORITHM, key, iv)
      decipher.setAuthTag(tag)
      const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()])
      return JSON.parse(decrypted.toString('utf8')) as T
    } catch {
      // Try the next supported derivation.
    }
  }

  throw new Error('WordPress credentials could not be decrypted with the configured encryption key.')
}

/**
 * PostgREST needs bytea as a `\x`-prefixed hex string — a raw Buffer serialises
 * to `{type:"Buffer",data:[...]}` which Postgres rejects silently.
 */
export function toByteaHex(buffer: Buffer): string {
  return `\\x${buffer.toString('hex')}`
}

/**
 * A bytea column read back over PostgREST arrives as a `\x…` hex string. Convert
 * it back to a Buffer for decryption.
 */
export function fromByteaHex(value: string | Buffer | null | undefined): Buffer | null {
  if (!value) return null
  if (Buffer.isBuffer(value)) return value
  const hex = value.startsWith('\\x') ? value.slice(2) : value
  return Buffer.from(hex, 'hex')
}
