import { createClient } from '@/lib/supabase/server'
import { redirect } from 'next/navigation'
import { Toaster } from 'sonner'
import { WorkspaceSidebar } from '@/components/workspace/WorkspaceSidebar'
import { MissionControlHeader } from '@/components/mission-control/MissionControlHeader'
import { CreditBalanceProvider } from '@/components/credits/CreditBalanceProvider'
import { CreditBalanceErrorBoundary } from '@/components/credits/CreditBalanceErrorBoundary'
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
    <div className="flex h-screen w-full overflow-hidden bg-background">
      <WorkspaceSidebar workspaces={workspaces} />

      <div className="flex-1 flex flex-col h-screen overflow-hidden">
        <CreditBalanceErrorBoundary>
          <CreditBalanceProvider userId={user.id} initialBalance={creditBalance}>
            <MissionControlHeader user={user} />

            <main className="flex-1 overflow-y-auto">
              {children}
            </main>
          </CreditBalanceProvider>
        </CreditBalanceErrorBoundary>
      </div>

      <Toaster position="bottom-right" richColors closeButton />
    </div>
  )
}
