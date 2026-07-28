import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'

/**
 * `/dashboard/clients/archived` — RELOCATED. The archived-clients list now lives inside Mission
 * Control at `/mission-control/archived` (it inherits the MC chrome and is reached from the
 * roster's "View archived" button). This is a redirect for bookmarked URLs, mirroring the O6
 * retirement of its sibling `/dashboard/clients` pages.
 *
 * The auth/staff guards are PRESERVED here rather than deferred to the destination: a signed-out
 * visitor goes straight to login, and a non-staff visitor to /dashboard — never onto the
 * staff-only archived surface. The staff check uses the `is_staff` RPC (the pattern proven across
 * Mission Control), not a direct `publishers` table read; it fails closed on any RPC error.
 */
export default async function ArchivedClientsRedirectPage() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) redirect('/auth/login')

  const { data: isStaff, error: staffError } = await supabase.rpc('is_staff', {
    uid: user.id,
  })
  if (staffError) {
    console.error('[dashboard/clients/archived] is_staff RPC failed:', staffError)
  }
  if (isStaff !== true) redirect('/dashboard')

  redirect('/mission-control/archived')
}
