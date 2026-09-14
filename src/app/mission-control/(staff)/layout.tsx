import { createClient } from '@/lib/supabase/server'
import { redirect } from 'next/navigation'
import { AppToaster } from '@/components/shell/AppToaster'
import { AnalyticsIdentity } from '@/components/analytics/AnalyticsIdentity'
import { WorkspaceSidebar } from '@/components/workspace/WorkspaceSidebar'
import { MissionControlHeader } from '@/components/mission-control/MissionControlHeader'
import { CreditBalanceProvider } from '@/components/credits/CreditBalanceProvider'
import { CreditBalanceErrorBoundary } from '@/components/credits/CreditBalanceErrorBoundary'
import { getCreditsWithAutoInit } from '@/lib/workspace/init-credits'
import { listStaffClientWorkspaces } from '@/lib/clients/staff-client-list'
import { formatPublisherDisplayName } from '@/lib/clients/publisher-display-name'
import { workbenchTitle } from '@/lib/workspace/workbench-title'
import { MobileTabBar } from '@/components/dashboard/MobileTabBar'

export const metadata = { title: workbenchTitle('Mission Control') }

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
  // The bar needs to know whether to pin Mission Control. That answer comes back with the sidebar
  // list rather than from a second `is_staff` round trip: the list already asks the same question to
  // decide what it may return, and it cannot be inferred from the result — a staff member with no
  // Definitive-lens clients gets an empty list too.
  const [{ isStaff, workspaces: sidebarRows }, creditBalance, publisherResult] = await Promise.all([
    listStaffClientWorkspaces(user.id),
    getCreditsWithAutoInit(user.id, supabase),
    supabase.from('publishers').select('display_name, name').eq('id', user.id).maybeSingle(),
  ])
  const publisherName = formatPublisherDisplayName(
    publisherResult.data as { display_name?: string | null; name?: string | null } | null,
  )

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
            <MissionControlHeader user={user} publisherName={publisherName} />

            {/* `mobile-nav-clearance` reserves the bottom tab bar + the home indicator below `lg`
                (globals.css). Necessary but not sufficient: a child that pins its own
                viewport-height box has to clear the bar itself — padding here cannot move that
                box's bottom edge. */}
            <main className="flex-1 overflow-y-auto mobile-nav-clearance">
              {children}
            </main>
          </CreditBalanceProvider>
        </CreditBalanceErrorBoundary>
      </div>

      {/* `fixed`, and therefore OUTSIDE the `flex h-screen` row above — a static or sticky sibling
          of `<main>` becomes a horizontal flex item and eats a whole column
          (docs/solutions/ui-bugs/mobile-sidebar-blank-column-flex-layout.md). */}
      <MobileTabBar isStaff={isStaff} />

      <AnalyticsIdentity userId={user.id} isStaff={isStaff} />
      <AppToaster />
    </div>
  )
}
