import { createClient, createServiceClient } from '@/lib/supabase/server'
import { redirect } from 'next/navigation'
import { Toaster } from 'sonner'
import { DashboardNav } from '@/components/dashboard/DashboardNav'
import { DashboardHeader } from '@/components/dashboard/DashboardHeader'
import { DashboardRouteGuard } from '@/components/dashboard/DashboardRouteGuard'
import { FAQChatWidget } from '@/components/help/FAQChatWidget'
import { BackgroundJobManager } from '@/components/BackgroundJobManager'
import { CreditBalanceProvider } from '@/components/credits/CreditBalanceProvider'
import { CreditBalanceErrorBoundary } from '@/components/credits/CreditBalanceErrorBoundary'
import { AdHocCreateProvider } from '@/components/dashboard/AdHocCreateProvider'
import { resolveAgenticCreateHref } from '@/lib/workspace/ad-hoc-create'
import { DEFAULT_CREDIT_BALANCE } from '@/lib/credits/constants'

export default async function DashboardLayout({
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

  // Fetch header metrics + platform access flag + staff flag in parallel
  const [creditsResult, lensesResult, publisherResult] = await Promise.all([
    supabase.from('credits').select('balance').eq('publisher_id', user.id).single(),
    supabase.from('lenses').select('id', { count: 'exact', head: true }).eq('publisher_id', user.id).is('archived_at', null),
    supabase.from('publishers').select('full_platform_access, is_staff').eq('id', user.id).single(),
  ])

  const isUnlocked = publisherResult.data?.full_platform_access ?? false
  const isStaff = publisherResult.data?.is_staff ?? false

  // Phase 1.5 (D2) — staff ad-hoc creation lands in their personal workspace's agentic chat; non-staff
  // resolve to null and every "Create" entry point falls back to the /dashboard/create wizard.
  const agenticCreateHref = await resolveAgenticCreateHref(user.id, isStaff)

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

  return (
    <AdHocCreateProvider href={agenticCreateHref}>
    <div className="flex h-screen w-full overflow-hidden bg-[#F9FAFB]">
      {/* Sidebar Navigation */}
      <DashboardNav isUnlocked={isUnlocked} isStaff={isStaff} />

      {/* Main Content Area — 80px offset for collapsed sidebar */}
      <div className="flex-1 flex flex-col h-screen overflow-hidden lg:pl-20 transition-all duration-300">
        <CreditBalanceErrorBoundary>
          <CreditBalanceProvider userId={user.id} initialBalance={creditBalance}>
            {/* Header */}
            <DashboardHeader
              user={user}
              lensCount={lensesResult.count ?? 0}
              isUnlocked={isUnlocked}
              isStaff={isStaff}
            />

            {/* Page Content */}
            <main className="flex-1 overflow-y-auto px-4 lg:px-8 py-8">
              {children}
            </main>
          </CreditBalanceProvider>
        </CreditBalanceErrorBoundary>
      </div>

      {/* Route guard — redirects gated users away from restricted pages */}
      <DashboardRouteGuard isUnlocked={isUnlocked} />

      {/* FAQ Chat Widget — lazy-loaded, persists across page navigations */}
      <FAQChatWidget />

      {/* Background job polling + toast notifications */}
      <BackgroundJobManager />
      <Toaster position="bottom-right" richColors closeButton />
    </div>
    </AdHocCreateProvider>
  )
}
