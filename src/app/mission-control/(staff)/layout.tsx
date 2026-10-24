import { createClient, createServiceClient } from '@/lib/supabase/server'
import { redirect } from 'next/navigation'
import { AppToaster } from '@/components/shell/AppToaster'
import { AnalyticsIdentity } from '@/components/analytics/AnalyticsIdentity'
import { MissionControlFrame } from '@/components/mission-control/MissionControlFrame'
import { CreditBalanceProvider } from '@/components/credits/CreditBalanceProvider'
import { CreditBalanceErrorBoundary } from '@/components/credits/CreditBalanceErrorBoundary'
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
    <div className={cn('theme-creator theme-a47 h-dvh w-full overflow-hidden bg-background text-foreground', fraunces.variable)}>
      {/* The creator app shell (one sidebar, PR #1890) with Mission Control's rows under the nav:
          `MissionControlFrame`. The header and the usage banner sit in the shell's banner slot. */}
      <CreditBalanceErrorBoundary>
        <CreditBalanceProvider userId={user.id} initialUsage={creditBalance}>
          <MissionControlFrame
            user={user}
            publisherName={publisherName}
            isStaff={clientList.isStaff}
            isExternal={clientList.isExternal}
            clients={workspaces}
            studioNewCount={studioNewCount}
          >
            {children}
          </MissionControlFrame>
        </CreditBalanceProvider>
      </CreditBalanceErrorBoundary>

      <MobileTabBar isStaff={clientList.isStaff} isExternal={clientList.isExternal} />

      <AnalyticsIdentity userId={user.id} isStaff={clientList.isStaff} />
      <StudioReadyToaster initialCount={studioNewCount} />
      <AppToaster />
    </div>
  )
}
