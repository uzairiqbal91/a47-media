import { createClient, createServiceClient, getRequestUser } from '@/lib/supabase/server'
import { redirect } from 'next/navigation'
import { headers } from 'next/headers'
import { after } from 'next/server'
import { AppToaster } from '@/components/shell/AppToaster'
import { AnalyticsIdentity } from '@/components/analytics/AnalyticsIdentity'
import { CreditBalanceProvider } from '@/components/credits/CreditBalanceProvider'
import { CreditBalanceErrorBoundary } from '@/components/credits/CreditBalanceErrorBoundary'
import { getCreditsWithAutoInit } from '@/lib/workspace/init-credits'
import { formatPublisherDisplayName } from '@/lib/clients/publisher-display-name'
import { getMcCapabilities } from '@/lib/workspace/mc-capabilities'
import { CreatorNewDirectionFrame } from '@/components/dashboard/CreatorNewDirectionFrame'
import { recordSignupEvent, signupEventRow } from '@/lib/auth/signup-event'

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
  } = await getRequestUser()

  if (!user) {
    redirect('/auth/login')
  }

  // ENG-1422 — observe only: where a new account signed up from, written after the response.
  const signupRow = signupEventRow(user, await headers())
  if (signupRow) after(async () => recordSignupEvent(await createServiceClient(), signupRow))

  // ENG-1142: usage_summary creates the credits row (0 extra usage) and the weekly allowance on
  // first sight — 'free' for a confirmed email, else 'none' — and never downgrades a paid plan.
  // ENG-1316: the capability lookup needs only the signed-in user, so it starts now and runs
  // alongside the usage and profile reads instead of after them. It is awaited where it used to be,
  // so the onboarding redirect and any lookup failure behave as before.
  // ENG-2142: the Brands row no longer depends on having brands, so there is no brand count here.
  const mcCapabilitiesPromise = createServiceClient().then((serviceForMc) => getMcCapabilities(serviceForMc, user.id, user))
  mcCapabilitiesPromise.catch(() => {}) // observed below; this only stops an early redirect leaving it unhandled
  const [creditUsage, initialPublisherResult] = await Promise.all([
    getCreditsWithAutoInit(user.id, supabase, { emailVerified: Boolean(user.email_confirmed_at) }),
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
  const mcCapabilities = await mcCapabilitiesPromise
  const isExternal = mcCapabilities.kind === 'external'
  const publisherName = formatPublisherDisplayName(publisherResult.data)
  const avatarUrl = publisherResult.data.avatar_url && publisherResult.data.updated_at
    ? `${publisherResult.data.avatar_url}${publisherResult.data.avatar_url.includes('?') ? '&' : '?'}v=${new Date(publisherResult.data.updated_at).getTime()}`
    : publisherResult.data.avatar_url

  return (
    <>
      <script
        dangerouslySetInnerHTML={{
          __html: "try{if(localStorage.getItem('a47-dashboard-sidebar-collapsed')==='true')document.documentElement.setAttribute('data-sidebar-collapsed','true')}catch(e){}",
        }}
      />
      <div className="theme-creator flex h-screen w-full overflow-hidden bg-background">
      <CreditBalanceErrorBoundary>
        <CreditBalanceProvider userId={user.id} initialUsage={creditUsage}>
          <CreatorNewDirectionFrame
            user={user}
            avatarUrl={avatarUrl}
            publisherName={publisherName}
            isStaff={isStaff}
            isExternal={isExternal}
            capabilityKind={mcCapabilities.kind}
            isUnlocked={isUnlocked}
            modal={modal}
          >
            {children}
          </CreatorNewDirectionFrame>
        </CreditBalanceProvider>
      </CreditBalanceErrorBoundary>
      <AnalyticsIdentity userId={user.id} isStaff={isStaff} plan={creditUsage?.plan ?? null} freeUsageBlocked={Boolean(creditUsage?.freeUsageBlock)} />
      <AppToaster />
    </div>
    </>
  )
}
