import { createClient } from '@/lib/supabase/server'
import { redirect, notFound } from 'next/navigation'
import { Toaster } from 'sonner'
import { WorkspaceSidebar } from '@/components/workspace/WorkspaceSidebar'
import { MissionControlHeader } from '@/components/mission-control/MissionControlHeader'
import { WorkspaceProvider } from '@/components/workspace/WorkspaceProvider'
import { WorkspaceTabs } from '@/components/workspace/WorkspaceTabs'
import { ChatPanelWrapper } from '@/components/workspace/ChatPanelWrapper'
import { CreditBalanceProvider } from '@/components/credits/CreditBalanceProvider'
import { CreditBalanceErrorBoundary } from '@/components/credits/CreditBalanceErrorBoundary'
import { getCreditsWithAutoInit } from '@/lib/workspace/init-credits'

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
        lenses!client_workspaces_lens_id_fkey (id, name),
        brand_kits!client_workspaces_brand_kit_id_fkey (id, colors, guidelines),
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
    getCreditsWithAutoInit(user.id, supabase),
  ])

  if (workspaceResult.error || !workspaceResult.data) {
    notFound()
  }

  const creditBalance = creditsResult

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
    <div className="flex h-screen w-full overflow-hidden bg-background">
      <WorkspaceSidebar workspaces={sidebarWorkspaces} />

      <div className="flex-1 flex flex-col h-screen overflow-hidden">
        <CreditBalanceErrorBoundary>
          <CreditBalanceProvider userId={user.id} initialBalance={creditBalance}>
            <MissionControlHeader
              user={user}
              title={workspace.name}
              subtitle="Client Workspace"
            />

            <WorkspaceTabs workspaceId={workspaceId} />

            <WorkspaceProvider workspace={workspace} stats={stats}>
              <div className="flex-1 flex overflow-hidden">
                {/* ChatPanel persists across tab navigation (hidden via CSS when not on chat tab) */}
                <ChatPanelWrapper workspaceId={workspaceId} />
                <main className="flex-1 overflow-hidden">
                  {children}
                </main>
              </div>
            </WorkspaceProvider>
          </CreditBalanceProvider>
        </CreditBalanceErrorBoundary>
      </div>

      <Toaster position="bottom-right" richColors closeButton />
    </div>
  )
}
