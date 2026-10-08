import { Resend } from 'resend'

/**
 * ENG-1142 — one small helper for transactional email to a person (usage warnings, Mission
 * Control out-of-usage notices). Modelled on investor-inquiry-notification.ts:
 *
 *   - best-effort: it NEVER throws. A failure is logged and reported as { sent: false }.
 *   - no-op without RESEND_API_KEY ({ sent: false, reason: 'no-key' }) — local dev and previews.
 *   - from: TRANSACTIONAL_EMAIL_FROM, else "A47 Media <notifications@mail.a47media.com>"
 *     (mail.a47media.com is the domain verified in Resend).
 *
 * Callers that must send at most once record that themselves (e.g. claim_usage_limit_emails);
 * this helper does not deduplicate.
 */

export interface TransactionalEmailInput {
  to: string | string[]
  subject: string
  text: string
  html?: string
  /** A Resend tag value ("weekly-limit-reached"), for filtering in the Resend dashboard. */
  tag?: string
  /** Resend sends one email per key (for 24 hours), so a retried caller cannot send it twice. */
  idempotencyKey?: string
}

export interface TransactionalEmailResult {
  sent: boolean
  reason?: string
}

export const DEFAULT_TRANSACTIONAL_FROM = 'A47 Media <notifications@mail.a47media.com>'

function recipients(to: string | string[]): string[] {
  return (Array.isArray(to) ? to : [to]).map((address) => address.trim()).filter(Boolean)
}

/** Resend tag values allow ASCII letters, numbers, underscores and dashes only. */
function safeTag(tag: string | undefined): string | null {
  if (!tag) return null
  const cleaned = tag.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 256)
  return cleaned || null
}

export async function sendTransactionalEmail(input: TransactionalEmailInput): Promise<TransactionalEmailResult> {
  const apiKey = process.env.RESEND_API_KEY
  if (!apiKey) return { sent: false, reason: 'no-key' }

  try {
    const to = recipients(input.to)
    if (to.length === 0) return { sent: false, reason: 'no-recipient' }
    const tag = safeTag(input.tag)

    const resend = new Resend(apiKey)
    const payload = {
      from: process.env.TRANSACTIONAL_EMAIL_FROM || DEFAULT_TRANSACTIONAL_FROM,
      to,
      subject: input.subject,
      text: input.text,
      ...(input.html ? { html: input.html } : {}),
      ...(tag ? { tags: [{ name: 'category', value: tag }] } : {}),
    }
    const { error } = input.idempotencyKey
      ? await resend.emails.send(payload, { idempotencyKey: input.idempotencyKey })
      : await resend.emails.send(payload)

    if (error) {
      console.error('[sendTransactionalEmail] Resend returned an error:', error)
      return { sent: false, reason: 'provider-error' }
    }
    return { sent: true }
  } catch (err) {
    console.error('[sendTransactionalEmail] unexpected error:', err)
    return { sent: false, reason: 'exception' }
  }
}
