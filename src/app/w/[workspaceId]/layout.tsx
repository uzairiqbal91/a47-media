import { createClient, createServiceClient } from '@/lib/supabase/server'
import { redirect, notFound } from 'next/navigation'
import { Toaster } from 'sonner'
import { WorkspaceSidebar } from '@/components/workspace/WorkspaceSidebar'
import { MissionControlHeader } from '@/components/mission-control/MissionControlHeader'
import { WorkspaceProvider } from '@/components/workspace/WorkspaceProvider'
import { WorkspaceTabs } from '@/components/workspace/WorkspaceTabs'
import { DEFAULT_CREDIT_BALANCE } from '@/lib/credits/constants'

export default async function WorkspaceLayout({
  children,
  params,
}: {
  children: React.ReactNode
  params: Promise<{ workspaceId: string }>
}) {
  const { workspaceId } = await params
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    redirect('/auth/login')
  }

  // Fetch workspace detail, all workspaces for sidebar, and credits in parallel
  const [workspaceResult, workspacesResult, creditsResult] = await Promise.all([
    supabase
      .from('client_workspaces')
      .select(`
        *,
        lenses (id, name, description),
        brand_kits (id, name),
        workspace_content_stats (
          draft_count,
          pending_review_count,
          approved_count,
          published_count
        )
      `)
      .eq('id', workspaceId)
      .is('archived_at', null)
      .single(),
    supabase
      .from('client_workspaces')
      .select('id, name, slug')
      .is('archived_at', null)
      .order('created_at', { ascending: false }),
    supabase
      .from('credits')
      .select('balance')
      .eq('publisher_id', user.id)
      .single(),
  ])

  if (workspaceResult.error || !workspaceResult.data) {
    notFound()
  }

  // Auto-initialize credits
  let creditBalance = creditsResult.data?.balance ?? null
  if (creditsResult.error?.code === 'PGRST116') {
    try {
      const serviceClient = await createServiceClient()
      const { data: newCredits } = await serviceClient
        .from('credits')
        .upsert(
          { publisher_id: user.id, balance: DEFAULT_CREDIT_BALANCE },
          { onConflict: 'publisher_id', ignoreDuplicates: true }
        )
        .select('balance')
        .single()
      if (newCredits) creditBalance = newCredits.balance
    } catch {
      // Silently fail
    }
  }

  const workspace = workspaceResult.data
  const sidebarWorkspaces = (workspacesResult.data ?? []).map((ws) => ({
    ...ws,
    status: 'idle' as const,
  }))

  // Extract stats from the nested relation
  const stats = Array.isArray(workspace.workspace_content_stats)
    ? workspace.workspace_content_stats[0] ?? null
    : workspace.workspace_content_stats ?? null

  return (
    <div className="flex h-screen w-full overflow-hidden bg-[#F5F6FC]">
      <WorkspaceSidebar workspaces={sidebarWorkspaces} />

      <div className="flex-1 flex flex-col h-screen overflow-hidden">
        <MissionControlHeader
          user={user}
          creditBalance={creditBalance}
          title={workspace.name}
          subtitle="Client Workspace"
        />

        <WorkspaceTabs workspaceId={workspaceId} />

        <WorkspaceProvider workspace={workspace} stats={stats}>
          <main className="flex-1 overflow-hidden">
            {children}
          </main>
        </WorkspaceProvider>
      </div>

      <Toaster position="bottom-right" richColors closeButton />
    </div>
  )
}
