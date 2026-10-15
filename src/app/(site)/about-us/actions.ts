'use server'

import { headers } from 'next/headers'
import { consumeRateLimit } from '@/lib/rateLimit'
import { sendContactMessage } from '@/lib/email/contact-message'

// The About page's closing box (ENG-1300): an email and "Talk to us". Same guardrails as the
// contact form (honeypot, email check, per-IP throttle) and the same inbox; no database row.
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const RATE_LIMIT = 5
const RATE_WINDOW_MS = 10 * 60 * 1000

export type TalkResult = { ok: true } | { ok: false; error: string }

export async function requestTalk(formData: FormData): Promise<TalkResult> {
  const honeypot = formData.get('company_website')
  if (typeof honeypot === 'string' && honeypot.trim()) return { ok: true }

  const raw = formData.get('email')
  const email = typeof raw === 'string' ? raw.trim().slice(0, 160) : ''
  if (!EMAIL_RE.test(email)) return { ok: false, error: 'Add your email so we can write back.' }

  const ip = (await headers()).get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown'
  if (!consumeRateLimit(`about-talk:${ip}`, RATE_LIMIT, RATE_WINDOW_MS).allowed) {
    return { ok: false, error: 'That’s a lot of requests in a few minutes. Try again shortly, or email andre@a47.ae.' }
  }

  const result = await sendContactMessage({
    email,
    about: 'About us page: Talk to us',
    message: 'This visitor left their email in the closing box on the About us page and wants to talk about scaling their content production. Reply to this email to start the conversation.',
  })
  if (result === 'sent') return { ok: true }
  if (result === 'skipped' && process.env.NODE_ENV !== 'production') return { ok: true }
  return { ok: false, error: 'We couldn’t send that just now. Please email andre@a47.ae directly.' }
}
