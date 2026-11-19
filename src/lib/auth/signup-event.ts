/**
 * ENG-1422 — where a new account signed up from. Observe only: the row is evidence for spotting
 * many accounts from one person, and nothing reads it to block anyone.
 *
 * Recorded on the account's first dashboard visit. Signup runs in the browser and an email
 * confirmation never reaches our server, so this is the first request we see from every new
 * account, Google or email. Supabase keeps no session IPs, which is why ENG-1362 lost most of them.
 *
 * Service role only, kept 90 days (`prune_signup_events`). Best-effort: never throws, never awaited
 * by the page.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

/** Only accounts this young get a row; an older account's first visit after deploy is not a signup. */
export const SIGNUP_EVENT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000

interface HeaderReader {
  get(name: string): string | null
}

interface SignupUser {
  id: string
  created_at: string
  app_metadata?: { provider?: string }
}

/** A plausible IPv4/IPv6 literal, so a junk header can't fail the `inet` cast. */
export function clientIp(headers: HeaderReader): string | null {
  const ip = headers.get('x-forwarded-for')?.split(',')[0]?.trim() || headers.get('x-real-ip')?.trim() || ''
  return /^[0-9a-fA-F.:]{3,45}$/.test(ip) ? ip : null
}

/** The row to write, or null when the account is too old to be a fresh signup. Pure; exported for tests. */
export function signupEventRow(user: SignupUser, headers: HeaderReader, now: number = Date.now()) {
  const ageMs = now - new Date(user.created_at).getTime()
  if (!Number.isFinite(ageMs) || ageMs < 0 || ageMs > SIGNUP_EVENT_MAX_AGE_MS) return null
  return {
    user_id: user.id,
    ip: clientIp(headers),
    user_agent: headers.get('user-agent')?.slice(0, 512) || null,
    country: headers.get('x-vercel-ip-country')?.slice(0, 8) || null,
    method: user.app_metadata?.provider?.slice(0, 32) || null,
  }
}

export type SignupEventRow = NonNullable<ReturnType<typeof signupEventRow>>

/** First write wins: a later visit from another IP never replaces the signup's. */
export async function recordSignupEvent(service: SupabaseClient, row: SignupEventRow): Promise<void> {
  try {
    const { error } = await service.from('signup_events').upsert(row, { onConflict: 'user_id', ignoreDuplicates: true })
    if (error) console.error('[signup-event] write failed:', error.message)
  } catch (err) {
    console.error('[signup-event] threw:', err instanceof Error ? err.message : err)
  }
}
