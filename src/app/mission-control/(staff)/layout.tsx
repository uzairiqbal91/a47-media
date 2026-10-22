import { createClient, createServiceClient } from '@/lib/supabase/server'
import { redirect } from 'next/navigation'
import { AppToaster } from '@/components/shell/AppToaster'
import { AnalyticsIdentity } from '@/components/analytics/AnalyticsIdentity'
import { WorkspaceSidebar } from '@/components/workspace/WorkspaceSidebar'
import { MissionControlHeader } from '@/components/mission-control/MissionControlHeader'
import { CreditBalanceProvider } from '@/components/credits/CreditBalanceProvider'
import { CreditBalanceErrorBoundary } from '@/components/credits/CreditBalanceErrorBoundary'
import { UsageBanner } from '@/components/usage/UsageBanner'
import { getCreditsWithAutoInit } from '@/lib/workspace/init-credits'
import { listStaffClientWorkspaces } from '@/lib/clients/staff-client-list'
import { MISSION_CONTROL_DEMO_HREF } from '@/lib/dashboard/nav-items'
import { formatPublisherDisplayName } from '@/lib/clients/publisher-display-name'
import { workbenchTitle } from '@/lib/workspace/workbench-title'
import { MobileTabBar } from '@/components/dashboard/MobileTabBar'
import { StudioReadyToaster } from '@/components/studio/StudioReadyToaster'
import { cn } from '@/lib/utils'
import { fraunces } from '@/app/fonts'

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

  const clientList = await listStaffClientWorkspaces(user.id)
  if (!clientList.isStaff && !clientList.isExternal) {
    redirect(MISSION_CONTROL_DEMO_HREF)
  }

  const service = await createServiceClient()
  const [creditBalance, publisherResult, studioReady] = await Promise.all([
    getCreditsWithAutoInit(user.id, supabase, { emailVerified: Boolean(user.email_confirmed_at) }),
    supabase.from('publishers').select('display_name, name').eq('id', user.id).maybeSingle(),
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

  const workspaces = clientList.workspaces.map((ws) => ({
    ...ws,
    status: 'idle' as const,
  }))

  return (
    // ENG-1486: the A47 look on the staff shell. `theme-creator theme-a47` resolves every semantic
    // token to the New Direction values (the same subtree form the client view uses), and
    // `fraunces.variable` defines --font-fraunces here because the root layout only loads it behind
    // CREATOR_NEW_DIRECTION_ENABLED. Layout is unchanged.
    <div className={cn('theme-creator theme-a47 flex h-screen w-full overflow-hidden bg-background text-foreground', fraunces.variable)}>
      <WorkspaceSidebar
        workspaces={workspaces}
        studioNewCount={studioNewCount}
        isExternalUser={clientList.isExternal}
      />

      <div className="flex-1 flex flex-col h-screen overflow-hidden">
        <CreditBalanceErrorBoundary>
          <CreditBalanceProvider userId={user.id} initialUsage={creditBalance}>
            <MissionControlHeader user={user} publisherName={publisherName} />
            {/* ENG-1142 (b): the 75% / 100% weekly usage banner. */}
            <UsageBanner />

            <main className="flex-1 overflow-y-auto mobile-nav-clearance">{children}</main>
          </CreditBalanceProvider>
        </CreditBalanceErrorBoundary>
      </div>

      <MobileTabBar isStaff={clientList.isStaff} isExternal={clientList.isExternal} />

      <AnalyticsIdentity userId={user.id} isStaff={clientList.isStaff} />
      <StudioReadyToaster initialCount={studioNewCount} />
      <AppToaster />
    </div>
  )
}
