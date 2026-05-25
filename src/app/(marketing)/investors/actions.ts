'use server'

import { headers } from 'next/headers'
import { createServiceClient } from '@/lib/supabase/server'
import { consumeRateLimit } from '@/lib/rateLimit'
import { sendInvestorInquiryNotification } from '@/lib/email/investor-inquiry-notification'

// Server-side validation: the insert runs with the service role (bypasses RLS),
// so never trust the client. Caps + email check + a honeypot are the guardrails.
const MAX = { name: 120, email: 160, firm: 160, role: 120, message: 2000 } as const
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

// Coarse per-IP throttle on this public, unauthenticated endpoint. The honeypot
// stops naive bots; this caps flood/repetition from anything that gets past it.
// In-memory (per serverless instance) — best-effort, not a hard distributed cap.
const RATE_LIMIT = 5
const RATE_WINDOW_MS = 10 * 60 * 1000

function clean(value: FormDataEntryValue | null, max: number): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : ''
}

export type InquiryResult = { ok: true } | { ok: false; error: string }

export async function submitInvestorInquiry(formData: FormData): Promise<InquiryResult> {
  // Honeypot: a hidden field real users never fill. Silently accept + drop.
  if (clean(formData.get('company_website'), 200)) return { ok: true }

  // Per-IP rate limit (after the honeypot, so silently-dropped bots cost nothing).
  const ip =
    (await headers()).get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown'
  if (!consumeRateLimit(`investor-inquiry:${ip}`, RATE_LIMIT, RATE_WINDOW_MS).allowed) {
    return {
      ok: false,
      error: 'Too many submissions just now. Please try again in a few minutes, or email ali@a47.ae.',
    }
  }

  const name = clean(formData.get('name'), MAX.name)
  const email = clean(formData.get('email'), MAX.email)
  const firm = clean(formData.get('firm'), MAX.firm)
  const role = clean(formData.get('role'), MAX.role)
  const message = clean(formData.get('message'), MAX.message)

  if (!name) return { ok: false, error: 'Please add your name.' }
  if (!EMAIL_RE.test(email)) return { ok: false, error: 'Please add a valid email address.' }

  try {
    const supabase = await createServiceClient()
    const { error } = await supabase.from('investor_inquiries').insert({
      name,
      email,
      firm: firm || null,
      role: role || null,
      message: message || null,
      source: 'investors-page',
    })
    if (error) {
      console.error('[investor-inquiry] insert failed', error)
      return { ok: false, error: 'Something went wrong. Please email ali@a47.ae.' }
    }

    // Best-effort internal notification — the row above is the source of truth,
    // so a send failure never blocks the visitor's success state.
    await sendInvestorInquiryNotification({ name, email, firm, role, message })

    return { ok: true }
  } catch (err) {
    console.error('[investor-inquiry] unexpected error', err)
    return { ok: false, error: 'Something went wrong. Please email ali@a47.ae.' }
  }
}
