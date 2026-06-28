import { createClient } from '@/lib/supabase/server'
import { redirect } from 'next/navigation'
import { Toaster } from 'sonner'
import { WorkspaceSidebar } from '@/components/workspace/WorkspaceSidebar'
import { MissionControlHeader } from '@/components/mission-control/MissionControlHeader'
import { CreditBalanceProvider } from '@/components/credits/CreditBalanceProvider'
import { CreditBalanceErrorBoundary } from '@/components/credits/CreditBalanceErrorBoundary'
import { getCreditsWithAutoInit } from '@/lib/workspace/init-credits'
import { listStaffClientWorkspaces } from '@/lib/clients/staff-client-list'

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

  // Sidebar client list = the cross-staff Definitive set (same rows the
  // Mission Control main panel renders), NOT a single-owner RLS query. The old
  // `client_workspaces` select here was bound by the owner-only RLS policy AND
  // had no Definitive gate, so the sidebar showed the current user's lens-less
  // workspaces while hiding colleagues' live clients. See `staff-client-list.ts`.
  const [sidebarRows, creditBalance] = await Promise.all([
    listStaffClientWorkspaces(user.id),
    getCreditsWithAutoInit(user.id, supabase),
  ])

  const workspaces = sidebarRows.map((ws) => ({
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
