import { createClient, createServiceClient } from '@/lib/supabase/server'
import { redirect } from 'next/navigation'
import { Toaster } from 'sonner'
import { DashboardNav } from '@/components/dashboard/DashboardNav'
import { DashboardHeader } from '@/components/dashboard/DashboardHeader'
import { MobileTabBar } from '@/components/dashboard/MobileTabBar'
import { DashboardRouteGuard } from '@/components/dashboard/DashboardRouteGuard'
import { FAQChatWidget } from '@/components/help/FAQChatWidget'
import { CreditBalanceProvider } from '@/components/credits/CreditBalanceProvider'
import { CreditBalanceErrorBoundary } from '@/components/credits/CreditBalanceErrorBoundary'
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

  const [creditsResult, publisherResult] = await Promise.all([
    supabase.from('credits').select('balance').eq('publisher_id', user.id).single(),
    supabase.from('publishers').select('full_platform_access, is_staff').eq('id', user.id).single(),
  ])

  // `full_platform_access` is a dormant legacy flag — it no longer gates nav (dashboard-consolidation,
  // Jul 2026). It still keys the client-side route guard, which harmlessly redirects any non-allowlisted
  // route to AI Videos now that the ops pages are gone.
  const isUnlocked = publisherResult.data?.full_platform_access ?? false
  const isStaff = publisherResult.data?.is_staff ?? false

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
    <div className="flex h-screen w-full overflow-hidden bg-[#F9FAFB]">
      <DashboardNav isStaff={isStaff} />

      <div className="flex-1 flex flex-col h-screen overflow-hidden lg:pl-20 transition-all duration-300">
        <CreditBalanceErrorBoundary>
          <CreditBalanceProvider userId={user.id} initialBalance={creditBalance}>
            <DashboardHeader user={user} />

            {/* `mobile-nav-clearance` reserves the bottom tab bar + the home indicator
                below `lg` (globals.css). Necessary but not sufficient: a child that
                pins its own viewport-height box has to clear the bar itself — padding
                here cannot move that box's bottom edge. */}
            <main className="flex-1 overflow-y-auto px-4 lg:px-8 py-8 mobile-nav-clearance">
              {children}
            </main>
          </CreditBalanceProvider>
        </CreditBalanceErrorBoundary>
      </div>

      {/* Everything below is `fixed` and therefore OUTSIDE the `flex h-screen` row
          above — a static or sticky sibling of `<main>` becomes a horizontal flex
          item and eats a whole column (mobile-sidebar-blank-column-flex-layout). */}
      <MobileTabBar isStaff={isStaff} />

      <DashboardRouteGuard isUnlocked={isUnlocked} />

      <FAQChatWidget />

      {/* `sonner` hardcodes `z-index: 999999999` in its own stylesheet, so the only
          way to bring the toaster into DESIGN.md §7.4's ladder is this inline style —
          a Tailwind class cannot beat it, and sonner spreads `style` onto the very
          element that carries the hardcoded value. 60 is the mobile-overlay rung:
          above modals, so a toast raised from inside the creation sheet still reads.

          `offset` and `mobileOffset` both point at one CSS variable rather than a
          literal, because sonner switches between them at 600px and the phone
          treatment runs to 1023px — a literal here would leave a 768px tablet's
          toasts sitting on the tab bar. The variable holds sonner's own 24px on
          desktop, so desktop positioning is unchanged. */}
      <Toaster
        position="bottom-right"
        richColors
        closeButton
        style={{ zIndex: 60 }}
        offset={{ bottom: 'var(--toaster-offset-bottom)' }}
        mobileOffset={{ bottom: 'var(--toaster-offset-bottom)' }}
      />
    </div>
  )
}
