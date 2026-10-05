import { createClient, createServiceClient } from '@/lib/supabase/server'
import { redirect } from 'next/navigation'
import { AppToaster } from '@/components/shell/AppToaster'
import { AnalyticsIdentity } from '@/components/analytics/AnalyticsIdentity'
import { DashboardNav } from '@/components/dashboard/DashboardNav'
import { MobileTabBar } from '@/components/dashboard/MobileTabBar'
import { DashboardHeader } from '@/components/dashboard/DashboardHeader'
import { DashboardRouteGuard } from '@/components/dashboard/DashboardRouteGuard'
import { CreditBalanceProvider } from '@/components/credits/CreditBalanceProvider'
import { CreditBalanceErrorBoundary } from '@/components/credits/CreditBalanceErrorBoundary'
import { DEFAULT_CREDIT_BALANCE } from '@/lib/credits/constants'
import { formatPublisherDisplayName } from '@/lib/clients/publisher-display-name'
import { getMcCapabilities } from '@/lib/workspace/mc-capabilities'
import { isCreatorNewDirectionEnabled } from '@/lib/dashboard/creator-new-direction'
import { CreatorNewDirectionFrame } from '@/components/dashboard/CreatorNewDirectionFrame'

export default async function DashboardLayout({
  children,
  modal,
}: {
  children: React.ReactNode
  modal: React.ReactNode
}) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    redirect('/auth/login')
  }

  const [creditsResult, initialPublisherResult] = await Promise.all([
    supabase.from('credits').select('balance').eq('publisher_id', user.id).single(),
    supabase
      .from('publishers')
      .select('full_platform_access, is_staff, creator_onboarding_completed_at, avatar_url, name, display_name, updated_at')
      .eq('id', user.id)
      .single(),
  ])

  let publisherResult = initialPublisherResult
  if (publisherResult.error?.code === 'PGRST116') {
    const serviceClient = await createServiceClient()
    const displayName = user.user_metadata.display_name
      || user.user_metadata.full_name
      || user.email
      || null
    const repairResult = await serviceClient
      .from('publishers')
      .upsert(
        { id: user.id, display_name: displayName },
        { onConflict: 'id', ignoreDuplicates: true }
      )

    if (!repairResult.error) {
      // The preceding authenticated read returned no profile. Read the repaired row with the
      // service client so an RLS/cache mismatch cannot turn a successful repair into a 500.
      publisherResult = await serviceClient
        .from('publishers')
        .select('full_platform_access, is_staff, creator_onboarding_completed_at, avatar_url, name, display_name, updated_at')
        .eq('id', user.id)
        .single()
    }
  }

  if (publisherResult.error || !publisherResult.data) {
    console.error('[dashboard] failed to read publisher onboarding state', {
      userId: user.id,
      code: publisherResult.error?.code,
      error: publisherResult.error?.message,
    })
    throw new Error('Unable to load publisher onboarding state')
  }

  if (!publisherResult.data.creator_onboarding_completed_at) {
    redirect('/onboarding')
  }

  // `full_platform_access` is a dormant legacy flag — it no longer gates nav (dashboard-consolidation,
  // Jul 2026). It still keys the client-side route guard, which harmlessly redirects any non-allowlisted
  // route to Home now that the ops pages are gone.
  const isUnlocked = publisherResult.data.full_platform_access
  const isStaff = publisherResult.data.is_staff
  const serviceForMc = await createServiceClient()
  const mcCapabilities = await getMcCapabilities(serviceForMc, user.id)
  const isExternal = mcCapabilities.kind === 'external'
  const publisherName = formatPublisherDisplayName(publisherResult.data)
  const avatarUrl = publisherResult.data.avatar_url && publisherResult.data.updated_at
    ? `${publisherResult.data.avatar_url}${publisherResult.data.avatar_url.includes('?') ? '&' : '?'}v=${new Date(publisherResult.data.updated_at).getTime()}`
    : publisherResult.data.avatar_url

  // Auto-initialize credits for new users who don't have a row yet
  let creditBalance = creditsResult.data?.balance ?? null
  if (creditsResult.error?.code === 'PGRST116') {
    try {
      const serviceClient = await createServiceClient()
      const { data: newCredits } = await serviceClient
        .from('credits')
        .upsert(
          { publisher_id: user.id, balance: DEFAULT_CREDIT_BALANCE },
          { onConflict: 'publisher_id', ignoreDuplicates: true }
        )
        .select('balance')
        .single()
      if (newCredits) creditBalance = newCredits.balance
    } catch {
      // Silently fail — header will show null balance
    }
  }

  const shell = (
    <div className="theme-creator flex h-screen w-full overflow-hidden bg-background">
      <CreditBalanceErrorBoundary>
        <CreditBalanceProvider userId={user.id} initialBalance={creditBalance}>
          <DashboardNav user={user} avatarUrl={avatarUrl} publisherName={publisherName} isStaff={isStaff} isExternal={isExternal} />

          <div className="flex h-screen flex-1 flex-col overflow-hidden transition-[padding] duration-200 lg:pl-48 lg:[--dashboard-sidebar-width:12rem] lg:peer-data-[collapsed=true]:pl-20 lg:peer-data-[collapsed=true]:[--dashboard-sidebar-width:5rem]">
            <DashboardHeader user={user} avatarUrl={avatarUrl} publisherName={publisherName} isStaff={isStaff} />

            {/* `mobile-nav-clearance` reserves the bottom tab bar + the home indicator
                below `lg` (globals.css). Necessary but not sufficient: a child that
                pins its own viewport-height box has to clear the bar itself — padding
                here cannot move that box's bottom edge. */}
            <main className="flex-1 overflow-y-auto px-3 py-4 mobile-nav-clearance sm:px-4 lg:px-6 lg:py-5">
              {children}
            </main>
          </div>

          {modal}
        </CreditBalanceProvider>
      </CreditBalanceErrorBoundary>

      {/* Everything below is `fixed` and therefore OUTSIDE the `flex h-screen` row
          above — a static or sticky sibling of `<main>` becomes a horizontal flex
          item and eats a whole column (mobile-sidebar-blank-column-flex-layout). */}
      <MobileTabBar isStaff={isStaff} isExternal={isExternal} />

      <AnalyticsIdentity userId={user.id} isStaff={isStaff} />
      <DashboardRouteGuard isUnlocked={isUnlocked} />

      <AppToaster />
    </div>
  )

  if (!isCreatorNewDirectionEnabled()) return shell

  return (
    <div className="theme-creator flex h-screen w-full overflow-hidden bg-background">
      <CreditBalanceErrorBoundary>
        <CreditBalanceProvider userId={user.id} initialBalance={creditBalance}>
          <CreatorNewDirectionFrame
            user={user}
            avatarUrl={avatarUrl}
            publisherName={publisherName}
            isStaff={isStaff}
            isExternal={isExternal}
            isUnlocked={isUnlocked}
            modal={modal}
          >
            {children}
          </CreatorNewDirectionFrame>
        </CreditBalanceProvider>
      </CreditBalanceErrorBoundary>
      <AnalyticsIdentity userId={user.id} isStaff={isStaff} />
      <AppToaster />
    </div>
  )
}
