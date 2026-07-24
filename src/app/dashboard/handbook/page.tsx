import { createClient } from '@/lib/supabase/server'
import { redirect } from 'next/navigation'
import { HandbookClient } from './HandbookClient'

/**
 * `/dashboard/handbook` — the staff-only Template Handbook + downloadable Video Templates catalog
 * (dashboard-consolidation, Jul 2026 — R10). The catalog hosts licensed `.aep` files, so the whole
 * route is gated server-side on `is_staff`: a non-staff visitor is redirected to AI Videos before
 * any catalog markup renders (the client-side DashboardRouteGuard keys on the dormant
 * `full_platform_access` flag and cannot be relied on for this). The retired `/dashboard/templates`
 * redirects here so existing catalog bookmarks survive.
 */
export default async function HandbookPage() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    redirect('/auth/login')
  }

  const { data: publisher } = await supabase
    .from('publishers')
    .select('is_staff')
    .eq('id', user.id)
    .single()

  if (publisher?.is_staff !== true) {
    redirect('/dashboard/ai-videos')
  }

  const adminIds = (process.env.NEXT_PUBLIC_ADMIN_USER_IDS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
  const isAdmin = adminIds.includes(user.id)

  return <HandbookClient userId={user.id} isAdmin={isAdmin} />
}
