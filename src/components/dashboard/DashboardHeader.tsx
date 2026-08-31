'use client'

import { useRouter } from 'next/navigation'
import { Zap } from 'lucide-react'
import { NotificationBell } from '@/components/notifications/NotificationBell'
import { A47Logo } from '@/components/brand/A47Logo'
import { useCreditBalance } from '@/components/credits/CreditBalanceProvider'
import { DashboardAccountMenu } from '@/components/dashboard/DashboardAccountMenu'
import type { User as SupabaseUser } from '@supabase/supabase-js'

interface DashboardHeaderProps {
  user: SupabaseUser
  isStaff?: boolean
}

const creditFormatter = new Intl.NumberFormat(
  typeof navigator !== 'undefined' ? navigator.language : 'en-US'
)

function formatCredits(balance: number | null): string {
  if (balance === null) return '—'
  return creditFormatter.format(Math.max(0, balance))
}

export function DashboardHeader({ user, isStaff = false }: DashboardHeaderProps) {
  const router = useRouter()
  const { balance: creditBalance } = useCreditBalance()

  return (
    <header className="sticky top-0 z-30 border-b border-border bg-card px-4 py-3 lg:hidden">
      <div className="flex items-center justify-between gap-2">
        <A47Logo size="sm" className="min-w-0 flex-1" />

        <div className="flex flex-shrink-0 items-center gap-1">
          <button
            onClick={() => router.push('/dashboard/settings?tab=billing')}
            className="flex min-h-[44px] items-center gap-1 rounded-sm px-2 text-muted-foreground transition-colors hover:text-foreground"
          >
            <Zap className="h-3.5 w-3.5" aria-hidden="true" />
            <span
              className="text-xs font-semibold tabular-nums"
              aria-label={creditBalance === null ? 'Credits loading' : `${creditBalance} credits`}
            >
              {formatCredits(creditBalance)}
            </span>
          </button>
          <div className="text-muted-foreground [&_button]:text-muted-foreground [&_button:hover]:text-foreground">
            <NotificationBell />
          </div>
          <DashboardAccountMenu user={user} isStaff={isStaff} />
        </div>
      </div>
    </header>
  )
}
