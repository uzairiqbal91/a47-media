'use server'

import { headers } from 'next/headers'
import { createClient } from '@/lib/supabase/server'
import { consumeRateLimit } from '@/lib/rateLimit'
import {
  LEAD_PHONE_MESSAGES,
  toE164,
  type LeadViewer,
} from '@/components/mission-control-demo/mission-control-demo-lead'

// The Mission Control demo popup (ENG-1074). Interest lives on the user table (engineering, 6 Oct 2026):
// a signed-in visitor's number goes in publishers.phone and publishers.interested_in_mission_control
// turns true. Signed-out visitors are sent to sign up first, so there is no anonymous insert.
// Both actions use the visitor's own session: RLS (publishers_*_own) limits them to their own row.
const RATE_LIMIT = 5
const RATE_WINDOW_MS = 10 * 60 * 1000

export type LeadResult = { ok: true } | { ok: false; error: string; field?: 'phone'; signIn?: true }

function text(value: FormDataEntryValue | null, max: number): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : ''
}

// Local review only: MC_DEMO_LEADS_PREVIEW=1 in .env.local fakes the visitor and skips the save, so both
// popup states can be clicked through without a database. Ignored in any production build (Vercel
// previews, staging and prod).
function previewOn(): boolean {
  return process.env.MC_DEMO_LEADS_PREVIEW === '1' && process.env.NODE_ENV !== 'production'
}

/** Who is looking at the popup: signed out, or signed in with the phone already on their profile. */
export async function getMissionControlViewer(previewAs?: string): Promise<LeadViewer> {
  if (previewOn()) {
    return previewAs === 'member'
      ? { signedIn: true, email: 'you@example.com', phone: '+971501234567', preview: true }
      : { signedIn: false, preview: true }
  }
  try {
    const supabase = await createClient()
    const { data } = await supabase.auth.getUser()
    const user = data.user
    if (!user) return { signedIn: false }
    const { data: row, error } = await supabase.from('publishers').select('phone').eq('id', user.id).maybeSingle()
    if (error) console.error('[mc-demo-lead] profile read failed', error)
    return { signedIn: true, email: user.email ?? null, phone: row?.phone ?? null }
  } catch (err) {
    console.error('[mc-demo-lead] viewer check failed', err)
    return { signedIn: false }
  }
}

export async function submitMissionControlLead(formData: FormData): Promise<LeadResult> {
  // Honeypot: a hidden field real visitors never fill. Accept and drop.
  if (text(formData.get('company_website'), 200)) return { ok: true }

  const ip = (await headers()).get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown'
  if (!consumeRateLimit(`mc-demo-lead:${ip}`, RATE_LIMIT, RATE_WINDOW_MS).allowed) {
    return { ok: false, error: 'Too many tries just now. Try again in a few minutes.' }
  }

  const phone = toE164(text(formData.get('dial'), 4), text(formData.get('phone'), 32))
  if (!phone.ok) return { ok: false, error: LEAD_PHONE_MESSAGES[phone.error], field: 'phone' }

  if (previewOn()) {
    console.info('[mc-demo-lead] preview switch on: not saved', { placement: text(formData.get('placement'), 16) })
    return { ok: true }
  }

  try {
    const supabase = await createClient()
    const { data } = await supabase.auth.getUser()
    const user = data.user
    if (!user) return { ok: false, error: 'Log in first, then leave your number.', signIn: true }

    const values = { phone: phone.e164, interested_in_mission_control: true }
    const { data: updated, error } = await supabase.from('publishers').update(values).eq('id', user.id).select('id')
    if (error) {
      console.error('[mc-demo-lead] profile update failed', error)
      return { ok: false, error: 'That didn’t go through. Try again in a moment.' }
    }
    // An account without a profile row yet (rare): create it, with the same two values.
    if (!updated?.length) {
      const { error: insertError } = await supabase.from('publishers').insert({ id: user.id, ...values })
      if (insertError) {
        console.error('[mc-demo-lead] profile insert failed', insertError)
        return { ok: false, error: 'That didn’t go through. Try again in a moment.' }
      }
    }
    return { ok: true }
  } catch (err) {
    console.error('[mc-demo-lead] unexpected error', err)
    return { ok: false, error: 'That didn’t go through. Try again in a moment.' }
  }
}
