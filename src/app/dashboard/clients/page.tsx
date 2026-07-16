import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'

/**
 * `/dashboard/clients` — RETIRED (O6). The client roster + entry point now live in Mission
 * Control (O4). This is a redirect for bookmarked URLs. The lens/guideline ENGINE
 * (`src/app/api/clients/**`) is intentionally untouched — only the page layer moved.
 *
 * The staff/auth guards this page owned are PRESERVED here rather than deferred to the redirect
 * target: a signed-out visitor still goes straight to login, and a non-staff visitor to /dashboard
 * — not onto Mission Control's staff-only "Add Client" surface.
 */
export default async function ClientsPage() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) redirect('/auth/login')

  const { data: publisher } = await supabase
    .from('publishers')
    .select('is_staff')
    .eq('id', user.id)
    .single()
  if (publisher?.is_staff !== true) redirect('/dashboard')

  redirect('/mission-control')
}
