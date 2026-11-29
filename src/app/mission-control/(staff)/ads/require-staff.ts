import 'server-only'
import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'

/**
 * ENG-1883 — the Ads pages' gate, the same as `/mission-control/costs`: a logged-out visitor goes to
 * `/auth/login`; anyone the `is_staff` RPC doesn't confirm (false, null or an error) goes to
 * `/dashboard`. Fails closed. Call it before any service-role read.
 */
export async function requireStaff(tag: string): Promise<{ userId: string; email: string | null; emailConfirmedAt: string | null }> {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) {
    redirect('/auth/login')
  }

  const { data: isStaff, error: staffError } = await supabase.rpc('is_staff', { uid: user.id })
  if (staffError) {
    console.error(`[${tag}] is_staff RPC failed:`, staffError)
  }
  if (isStaff !== true) {
    redirect('/dashboard')
  }
  // ENG-2100 — the signed-in account as the server read it, for checks by email (never a form field).
  return { userId: user.id, email: user.email ?? null, emailConfirmedAt: user.email_confirmed_at ?? null }
}
