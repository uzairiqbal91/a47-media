'use client'

import { useOptionalCreditBalance } from '@/components/credits/credit-balance-context'
import { moreUsageLink, type MoreUsageLink } from '@/lib/billing/upgrade'

/** ENG-2251: "See plans" for free users, "Add extra usage" for people on a plan. */
export function useMoreUsageLink(): MoreUsageLink {
  return moreUsageLink(useOptionalCreditBalance()?.usage ?? null)
}
