'use server'

import { headers } from 'next/headers'
import { consumeRateLimit } from '@/lib/rateLimit'
import { sendContactMessage } from '@/lib/email/contact-message'

// The public contact form (ENG-1186). Same guardrails as the investors form: server-side caps,
// an email check, a honeypot and a per-IP throttle. No database row: the email is the record.
const MAX = { email: 160, about: 160, message: 4000 } as const
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const RATE_LIMIT = 5
const RATE_WINDOW_MS = 10 * 60 * 1000
const FALLBACK = 'We couldn’t send that just now. Please email andre@a47.ae directly.'

function clean(value: FormDataEntryValue | null, max: number): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : ''
}

export type ContactResult =
  | { ok: true }
  | { ok: false; field?: 'email' | 'message'; error: string }

export async function sendContactForm(formData: FormData): Promise<ContactResult> {
  // Honeypot: a hidden field people never fill. Accept and drop.
  if (clean(formData.get('company_website'), 200)) return { ok: true }

  const email = clean(formData.get('email'), MAX.email)
  const about = clean(formData.get('about'), MAX.about)
  const message = clean(formData.get('message'), MAX.message)

  if (!EMAIL_RE.test(email)) {
    return { ok: false, field: 'email', error: 'Add your email so we can write back.' }
  }
  if (!message) return { ok: false, field: 'message', error: 'Write a message first.' }

  const ip = (await headers()).get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown'
  if (!consumeRateLimit(`contact-form:${ip}`, RATE_LIMIT, RATE_WINDOW_MS).allowed) {
    return { ok: false, error: 'That’s a lot of messages in a few minutes. Try again shortly, or email andre@a47.ae.' }
  }

  const result = await sendContactMessage({ email, about, message })
  if (result === 'sent') return { ok: true }
  // No mail key: fine on a laptop, but a deployed site would lose the message, so say so.
  if (result === 'skipped' && process.env.NODE_ENV !== 'production') return { ok: true }
  return { ok: false, error: FALLBACK }
}
