'use client'

import Link from 'next/link'
import { Zap } from 'lucide-react'
import { useCreditBalance } from '@/components/credits/CreditBalanceProvider'
import { formatUsageDollars } from '@/lib/usage/prices'
import { STAFF_UNLIMITED_BALANCE } from '@/lib/usage/usage-snapshot'

/**
 * ENG-1142: usage left (weekly allowance left + extra), in US cents, below which the banner shows.
 * 30 cents is about one image or a few seconds of video. Staff are never limited, so never warned.
 * The % bar and the 75%/100% banners replace this in part B.
 */
export const LOW_USAGE_THRESHOLD_CENTS = 30

export function LowCreditBanner() {
  const { balance, usage } = useCreditBalance()
  if (balance === null || usage?.isStaff || balance >= STAFF_UNLIMITED_BALANCE) return null
  if (balance >= LOW_USAGE_THRESHOLD_CENTS) return null

  const clamped = Math.max(0, balance)

  return (
    <div className="bg-primary/10 border border-primary/20 rounded-lg px-4 py-3 mx-4 mt-2 flex items-center justify-between gap-4">
      <div className="flex items-center gap-2 text-sm text-foreground">
        <Zap className="h-4 w-4 text-primary flex-shrink-0" />
        <span>
          Running low on usage ({formatUsageDollars(clamped)} left). Add extra usage to keep creating.
        </span>
      </div>
      <Link
        href="/dashboard/settings?tab=billing"
        className="text-sm font-semibold text-primary hover:text-primary/80 whitespace-nowrap"
      >
        Add usage
      </Link>
    </div>
  )
}
