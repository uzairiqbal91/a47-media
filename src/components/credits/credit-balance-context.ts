'use client'

import { createContext, useContext } from 'react'
import type { UsageSnapshot } from '@/lib/usage/usage-snapshot'

/**
 * The usage context itself, in its own module so shared pieces (the usage banner, cost previews)
 * can read it without importing the provider — they render nothing when there is no provider.
 * ENG-1142: `balance` is usage LEFT in US cents; `usage` is the full weekly snapshot.
 */
export type CreditBalanceContextValue = {
  balance: number | null
  usage: UsageSnapshot | null
  refresh: () => Promise<void>
}

export const CreditBalanceContext = createContext<CreditBalanceContextValue | null>(null)

/** Like `useCreditBalance`, but null outside a provider instead of throwing. */
export function useOptionalCreditBalance(): CreditBalanceContextValue | null {
  return useContext(CreditBalanceContext)
}
