'use client'

import Link from 'next/link'
import { Zap } from 'lucide-react'

const LOW_CREDIT_THRESHOLD = 20

interface LowCreditBannerProps {
  creditBalance: number | null
}

export function LowCreditBanner({ creditBalance }: LowCreditBannerProps) {
  if (creditBalance === null || creditBalance >= LOW_CREDIT_THRESHOLD) return null

  return (
    <div className="bg-primary/10 border border-primary/20 rounded-[4px] px-4 py-3 mx-4 mt-2 flex items-center justify-between gap-4">
      <div className="flex items-center gap-2 text-sm text-foreground">
        <Zap className="h-4 w-4 text-primary flex-shrink-0" />
        <span>
          Running low on credits ({creditBalance} remaining). Get more to keep creating.
        </span>
      </div>
      <Link
        href="/dashboard/settings?tab=billing"
        className="text-sm font-semibold text-primary hover:text-primary/80 whitespace-nowrap"
      >
        Buy Credits
      </Link>
    </div>
  )
}
