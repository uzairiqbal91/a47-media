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

  const [creditsResult, publisherResult] = await Promise.all([
    supabase.from('credits').select('balance').eq('publisher_id', user.id).maybeSingle(),
    supabase
      .from('publishers')
      .select('is_staff, avatar_url, name, display_name')
      .eq('id', user.id)
      .maybeSingle(),
  ])

  const creditBalance = creditsResult.data?.balance ?? null
  const publisher = publisherResult.data
  const isStaff = publisher?.is_staff ?? false
  if (!isStaff) redirect('/dashboard')
  const publisherName = accountDisplayName(formatPublisherDisplayName(publisher), user)
  const avatarUrl = publisher?.avatar_url ?? user.user_metadata?.avatar_url ?? null

  return (
    <div className="theme-creator flex h-dvh w-full overflow-hidden bg-background">
      <CreditBalanceErrorBoundary>
        <CreditBalanceSnapshotProvider balance={creditBalance}>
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
