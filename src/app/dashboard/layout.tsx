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
import { hasOwnBrands } from '@/lib/workspace/own-brands'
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
  const serviceForMc = await createServiceClient()
  // ENG-2108: a customer with brands made in chat gets a Brands row (staff and invited clients use
  // Mission Control). The count starts beside the capability read so it adds no wait.
  const brandsRead = isStaff ? null : hasOwnBrands(serviceForMc, user.id, { openableOnly: true })
  const mcCapabilities = await getMcCapabilities(serviceForMc, user.id, user)
  const isExternal = mcCapabilities.kind === 'external'
  const hasBrands = mcCapabilities.kind === 'none' && brandsRead ? await brandsRead : false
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
            hasBrands={hasBrands}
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
    </>
  )
}
