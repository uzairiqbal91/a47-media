import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { ReelBuilderEntry } from '@/components/reels/ReelBuilderEntry'

export const metadata = {
  title: 'New Reel | A47 Media Workbench',
}

/**
 * The reel builder's own address (ENG-303 U13, R24). Splitting it out of
 * `/dashboard/reels` is what lets the phone list load without the builder at all,
 * rather than mounting it and hiding it.
 *
 * The gated-route allowlist already covers this: `DashboardRouteGuard` matches on
 * `pathname.startsWith('/dashboard/reels' + '/')`.
 */
export default async function NewReelPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/auth')

  return <ReelBuilderEntry />
}
