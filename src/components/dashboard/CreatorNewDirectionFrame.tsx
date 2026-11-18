'use client'

import type { ReactNode } from 'react'
import type { User as SupabaseUser } from '@supabase/supabase-js'
import { usePathname } from 'next/navigation'
import { AppShell } from '@/components/shell/app-shell'
import { AccountTrigger } from '@/components/shell/sidebar'
import { DashboardAccountMenu } from '@/components/dashboard/DashboardAccountMenu'
import { DashboardHeader } from '@/components/dashboard/DashboardHeader'
import { DashboardRouteGuard } from '@/components/dashboard/DashboardRouteGuard'
import { MobileTabBar } from '@/components/dashboard/MobileTabBar'
import { useCreditBalance } from '@/components/credits/CreditBalanceProvider'
import { UsageBanner } from '@/components/usage/UsageBanner'
import { DEFAULT_DASHBOARD_ROUTE, isCreateRoute } from '@/lib/dashboard/routes'
import { canOpenShowcaseReview } from '@/lib/dashboard/showcase-reviewers'

export function CreatorNewDirectionFrame({
  user,
  avatarUrl,
  publisherName,
  isStaff,
  isExternal = false,
  capabilityKind,
  isUnlocked,
  children,
  modal,
}: {
  user: SupabaseUser
  avatarUrl: string | null
  publisherName: string | null
  isStaff: boolean
  isExternal?: boolean
  /** ENG-2142: the Mission Control role the server read; the Brands row needs it known. */
  capabilityKind?: 'none' | 'staff' | 'external' | 'unknown'
  isUnlocked: boolean
  children: ReactNode
  modal: ReactNode
}) {
  const pathname = usePathname()
  const { usage } = useCreditBalance()
  const studio = isCreateRoute(pathname)
  // Library (L12) fills the page with its own charcoal stage, like Home and the studios.
  const bleed = pathname === DEFAULT_DASHBOARD_ROUTE || studio || pathname === '/dashboard/library'
  const name = publisherName || 'Account'

  return (
    <>
      <AppShell
        variant={studio ? 'studio' : 'app'}
        usage={usage}
        banner={<UsageBanner />}
        isStaff={isStaff}
        showcaseReview={canOpenShowcaseReview({ email: user.email, isStaff })}
        bleed={bleed}
        isExternal={isExternal}
        capabilityKind={capabilityKind}
        // ENG-1486: staff and invited clients have Mission Control too, so the workspace row becomes
        // the product switcher. Everyone else keeps the static "Personal workspace" row.
        product={isStaff || isExternal ? 'creator' : undefined}
        productSubtitle="Personal workspace"
        mobileHeader={(
          <DashboardHeader
            user={user}
            avatarUrl={avatarUrl}
            publisherName={publisherName}
            isStaff={isStaff}
          />
        )}
        renderAccount={(layout) => (
          <DashboardAccountMenu
            user={user}
            avatarUrl={avatarUrl}
            publisherName={publisherName}
            side="top"
            trigger={(
              <AccountTrigger
                name={name}
                avatarUrl={avatarUrl}
                showName={layout === 'sidebar'}
              />
            )}
          />
        )}
      >
        {children}
      </AppShell>
      {modal}
      <MobileTabBar isStaff={isStaff} isExternal={isExternal} capabilityKind={capabilityKind} />
      <DashboardRouteGuard isUnlocked={isUnlocked} />
    </>
  )
}
