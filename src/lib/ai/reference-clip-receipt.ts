import { createHmac, timingSafeEqual } from 'node:crypto'
import { requireServerSecret } from '@/lib/agent/durable/wait-tokens'

/**
 * ENG-1334: a reference clip's server-measured length, signed so the browser can carry it to the
 * submit without being able to change it. The hold trusts only a length with a valid receipt; any
 * other clip keeps the model's cap (ENG-1193).
 */
const SECRET_NAME = 'REFERENCE_CLIP_RECEIPT_SECRET'

type ClipReceiptInput = { userId: string; storagePath: string; durationSec: number }

function receiptSecret(): string | null {
  try {
    return requireServerSecret(SECRET_NAME)
  } catch {
    return null
  }
}

function receiptPayload({ userId, storagePath, durationSec }: ClipReceiptInput): string {
  return `a47-reference-clip:v1:${userId}:${storagePath}:${durationSec.toFixed(3)}`
}

function usableLength(durationSec: number): boolean {
  return Number.isFinite(durationSec) && durationSec > 0
}

/** Null when the secret is not configured or the length is unusable: the clip keeps the cap hold. */
export function signClipReceipt(input: ClipReceiptInput): string | null {
  const secret = receiptSecret()
  if (!secret || !usableLength(input.durationSec)) return null
  return createHmac('sha256', secret).update(receiptPayload(input)).digest('base64url')
}

export function verifyClipReceipt(input: ClipReceiptInput & { receipt: unknown }): boolean {
  if (typeof input.receipt !== 'string' || !input.receipt) return false
  const expected = signClipReceipt(input)
  if (!expected) return false
  const given = Buffer.from(input.receipt)
  const wanted = Buffer.from(expected)
  return given.length === wanted.length && timingSafeEqual(given, wanted)
}
