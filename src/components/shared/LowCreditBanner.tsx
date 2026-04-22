'use client'

import Link from 'next/link'
import { Zap } from 'lucide-react'
import { useCreditBalance } from '@/components/credits/CreditBalanceProvider'

const LOW_CREDIT_THRESHOLD = 20

const creditFormatter = new Intl.NumberFormat(
  typeof navigator !== 'undefined' ? navigator.language : 'en-US'
)

export function LowCreditBanner() {
  const { balance } = useCreditBalance()
  if (balance === null || balance >= LOW_CREDIT_THRESHOLD) return null

  const clamped = Math.max(0, balance)

  return (
    <div className="bg-primary/10 border border-primary/20 rounded-lg px-4 py-3 mx-4 mt-2 flex items-center justify-between gap-4">
      <div className="flex items-center gap-2 text-sm text-foreground">
        <Zap className="h-4 w-4 text-primary flex-shrink-0" />
        <span>
          Running low on credits ({creditFormatter.format(clamped)} remaining). Get more to keep creating.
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
