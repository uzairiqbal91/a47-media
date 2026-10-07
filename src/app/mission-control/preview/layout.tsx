import { createClient } from '@/lib/supabase/server'
import { redirect } from 'next/navigation'
import { AppToaster } from '@/components/shell/AppToaster'
import { DashboardNav } from '@/components/dashboard/DashboardNav'
import { DashboardHeader } from '@/components/dashboard/DashboardHeader'
import { MobileTabBar } from '@/components/dashboard/MobileTabBar'
import { CreditBalanceSnapshotProvider } from '@/components/credits/CreditBalanceProvider'
import { CreditBalanceErrorBoundary } from '@/components/credits/CreditBalanceErrorBoundary'
import { accountDisplayName, formatPublisherDisplayName } from '@/lib/clients/publisher-display-name'
import { MissionControlPreviewShell } from '@/components/mission-control/preview/MissionControlPreviewShell'
import { STAFF_UNLIMITED_BALANCE, type UsageSnapshot } from '@/lib/usage/usage-snapshot'

const STAFF_PREVIEW_USAGE: UsageSnapshot = {
  plan: 'none', weeklyLimitCents: 0, usedCents: 0, resetsAt: null, extraCents: 0, isStaff: true,
}

export default async function MissionControlPreviewLayout({
  children,
}: {
  children: React.ReactNode
}) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) redirect('/auth/login?next=%2Fmission-control%2Fpreview')

  const publisherResult = await supabase
    .from('publishers')
    .select('is_staff, avatar_url, name, display_name')
    .eq('id', user.id)
    .maybeSingle()

  const publisher = publisherResult.data
  const isStaff = publisher?.is_staff ?? false
  if (!isStaff) redirect('/dashboard')
  const publisherName = accountDisplayName(formatPublisherDisplayName(publisher), user)
  const avatarUrl = publisher?.avatar_url ?? user.user_metadata?.avatar_url ?? null

  return (
    <div className="theme-creator flex h-dvh w-full overflow-hidden bg-background">
      <CreditBalanceErrorBoundary>
        {/* Staff-only page (redirect above): ENG-1142 staff usage is unlimited, so the chip says so. */}
        <CreditBalanceSnapshotProvider balance={STAFF_UNLIMITED_BALANCE} usage={STAFF_PREVIEW_USAGE}>
          <DashboardNav user={user} avatarUrl={avatarUrl} publisherName={publisherName} isStaff={isStaff} />
          <div className="flex h-dvh flex-1 flex-col overflow-hidden transition-[padding] duration-200 lg:pl-48 lg:peer-data-[collapsed=true]:pl-20">
            <DashboardHeader user={user} avatarUrl={avatarUrl} publisherName={publisherName} isStaff={isStaff} />
            <main className="flex-1 overflow-y-auto mobile-nav-clearance">
              <MissionControlPreviewShell initialStartedAt={new Date().toISOString()}>{children}</MissionControlPreviewShell>
            </main>
          </div>
          <MobileTabBar isStaff={isStaff} />
          <AppToaster />
        </CreditBalanceSnapshotProvider>
      </CreditBalanceErrorBoundary>
    </div>
  )
}
