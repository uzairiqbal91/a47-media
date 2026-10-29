import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'

/**
 * Staff only (ENG-1715; also the portfolio, ENG-1783). The same gate as Mission Control's Studio (`mission-control/studio/layout.tsx`)
 * and the `(staff)` pages: signed in, then the `is_staff` RPC. Signed-out visitors go to log in and come
 * back here; signed-in non-staff go to their dashboard. An RPC error fails closed.
 */
export async function requireStaffPage(nextPath: string): Promise<void> {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) redirect(`/auth/login?next=${encodeURIComponent(nextPath)}`)

  const { data: isStaff, error } = await supabase.rpc('is_staff', { uid: user.id })
  if (error) throw new Error('Unable to verify staff access')
  if (!isStaff) redirect('/dashboard')
}
