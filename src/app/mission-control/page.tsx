import { createClient } from '@/lib/supabase/server'
import { redirect } from 'next/navigation'
import { MissionControlDashboard } from '@/components/mission-control/MissionControlDashboard'

export default async function MissionControlPage({
  searchParams,
}: {
  searchParams: Promise<{ action?: string }>
}) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) redirect('/auth/login')

  const { action } = await searchParams

  // Fetch workspaces, lenses, and brand kits in parallel
  const [workspacesResult, lensesResult, brandKitsResult] = await Promise.all([
    supabase
      .from('client_workspaces')
      .select(`
        id, name, slug,
        lenses!client_workspaces_lens_id_fkey (id, name),
        workspace_content_stats (
          draft_count,
          pending_review_count,
          approved_count,
          published_count
        )
      `)
      .is('archived_at', null)
      .order('created_at', { ascending: false }),
    supabase
      .from('lenses')
      .select('id, name')
      .eq('publisher_id', user.id)
      .is('archived_at', null)
      .order('name'),
    supabase
      .from('brand_kits')
      .select('id, name')
      .eq('publisher_id', user.id)
      .order('name'),
  ])

  return (
    <MissionControlDashboard
      workspaces={workspacesResult.data ?? []}
      lenses={lensesResult.data ?? []}
      brandKits={brandKitsResult.data ?? []}
      showCreateDialog={action === 'create'}
    />
  )
}
