import { createClient, createServiceClient } from '@/lib/supabase/server'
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
import { StudioReadyToaster } from '@/components/studio/StudioReadyToaster'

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

  // Layouts and pages can render concurrently; each gates its own privileged loaders.
  const { data: isStaff, error: staffError } = await supabase.rpc('is_staff', { uid: user.id })
  if (staffError) throw new Error('Unable to verify Mission Control access')
  if (!isStaff) redirect('/mission-control/preview')

  // Sidebar client list = the cross-staff Definitive set (same rows the
  // Mission Control main panel renders), NOT a single-owner RLS query. The old
  // `client_workspaces` select here was bound by the owner-only RLS policy AND
  // had no Definitive gate, so the sidebar showed the current user's lens-less
  // workspaces while hiding colleagues' live clients. See `staff-client-list.ts`.
  const service = await createServiceClient()
  const [{ workspaces: sidebarRows }, creditBalance, publisherResult, studioReady] = await Promise.all([
    listStaffClientWorkspaces(user.id),
    getCreditsWithAutoInit(user.id, supabase),
    supabase.from('publishers').select('display_name, name').eq('id', user.id).maybeSingle(),
    // ENG-721: Studio results the viewer has not looked at yet — the sidebar badge.
    service
      .from('studio_generations')
      .select('id', { count: 'exact', head: true })
      .eq('created_by', user.id)
      .eq('status', 'ready')
      .is('viewed_at', null),
  ])
  const studioNewCount = studioReady.count ?? 0
  const publisherName = formatPublisherDisplayName(
    publisherResult.data as { display_name?: string | null; name?: string | null } | null,
  )

  const workspaces = sidebarRows.map((ws) => ({
    ...ws,
    status: 'idle' as const,
  }))

  return (
    <div className="flex h-screen w-full overflow-hidden bg-background">
      <WorkspaceSidebar workspaces={workspaces} studioNewCount={studioNewCount} />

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
      <StudioReadyToaster initialCount={studioNewCount} />
      <AppToaster />
    </div>
  )
}
