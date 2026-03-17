import { createClient } from '@/lib/supabase/server'
import { redirect } from 'next/navigation'
import { MissionControlDashboard } from '@/components/mission-control/MissionControlDashboard'

export default async function MissionControlPage() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) redirect('/auth/login')

  // Fetch workspaces with stats
  const { data: workspaces } = await supabase
    .from('client_workspaces')
    .select(`
      id, name, slug,
      lenses (id, name),
      workspace_content_stats (
        draft_count,
        pending_review_count,
        approved_count,
        published_count
      )
    `)
    .is('archived_at', null)
    .order('created_at', { ascending: false })

  return <MissionControlDashboard workspaces={workspaces ?? []} />
}
