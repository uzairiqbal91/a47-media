import { createClient } from '@/lib/supabase/server'
import { redirect } from 'next/navigation'
import { Toaster } from 'sonner'
import { WorkspaceSidebar } from '@/components/workspace/WorkspaceSidebar'
import { MissionControlHeader } from '@/components/mission-control/MissionControlHeader'
import { getCreditsWithAutoInit } from '@/lib/workspace/init-credits'

export default async function MissionControlLayout({
  children,
}: {
  children: React.ReactNode
}) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    redirect('/auth/login')
  }

  // Fetch workspaces + credits in parallel
  const [workspacesResult, creditBalance] = await Promise.all([
    supabase
      .from('client_workspaces')
      .select('id, name, slug')
      .is('archived_at', null)
      .order('created_at', { ascending: false }),
    getCreditsWithAutoInit(user.id, supabase),
  ])

  const workspaces = (workspacesResult.data ?? []).map((ws) => ({
    ...ws,
    status: 'idle' as const,
  }))

  return (
    <div className="flex h-screen w-full overflow-hidden bg-[#F5F6FC]">
      <WorkspaceSidebar workspaces={workspaces} />

      <div className="flex-1 flex flex-col h-screen overflow-hidden">
        <MissionControlHeader
          user={user}
          creditBalance={creditBalance}
        />

        <main className="flex-1 overflow-y-auto">
          {children}
        </main>
      </div>

      <Toaster position="bottom-right" richColors closeButton />
    </div>
  )
}
