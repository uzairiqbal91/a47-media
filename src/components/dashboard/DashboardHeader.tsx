'use client'

import { A47Logo } from '@/components/brand/A47Logo'
import { useCreditBalance } from '@/components/credits/CreditBalanceProvider'
import { DashboardAccountMenu } from '@/components/dashboard/DashboardAccountMenu'
import type { User as SupabaseUser } from '@supabase/supabase-js'
import { UsageMeter } from '@/components/usage/UsageMeter'
import Link from 'next/link'
import { PLANS_HREF, wantsPlans } from '@/lib/billing/upgrade'

interface DashboardHeaderProps {
  user: SupabaseUser
  avatarUrl?: string | null
  publisherName?: string | null
  isStaff?: boolean
}

export function DashboardHeader({ user, avatarUrl, publisherName }: DashboardHeaderProps) {
  const { usage } = useCreditBalance()

  return (
    <header className="sticky top-0 z-30 border-b border-border bg-card px-4 py-3 lg:hidden">
      <div className="flex items-center justify-between gap-2">
        <A47Logo size="sm" className="min-w-0 flex-1" />

        <div className="flex flex-shrink-0 items-center gap-1">
          {/* ENG-1142 (b): the weekly usage bar, compact on phones. */}
          {wantsPlans(usage) && (
            <Link href={PLANS_HREF} data-testid="upgrade-link-header" className="flex min-h-9 items-center rounded-control px-2 text-sm font-semibold text-primary hover:text-primary/80">
              Upgrade
            </Link>
          )}
          <UsageMeter usage={usage} variant="compact" />
          <DashboardAccountMenu user={user} avatarUrl={avatarUrl} publisherName={publisherName} />
        </div>
      </div>
    </header>
  )
}
