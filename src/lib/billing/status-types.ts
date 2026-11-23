/**
 * ENG-1143 — the GET /api/billing response shape. Browser-safe (types only).
 */
import type { PaidPlan } from '@/lib/billing/plans'
import type { UsagePlan } from '@/lib/usage/prices'

export interface BillingStatus {
  /** The plan granted right now (`none` while a failed payment pauses it). */
  plan: UsagePlan
  /** The paid plan on file, even while paused. */
  subscribedPlan: PaidPlan | null
  planState: 'none' | 'active' | 'paused' | 'ended'
  currentPeriodEnd: string | null
  /** ENG-2257: how the plan on file is billed, from its period length; null without one. */
  billingInterval: 'month' | 'year' | null
  cancelAtPeriodEnd: boolean
  hasCustomer: boolean
  isStaff: boolean
  canBuyExtraUsage: boolean
  extraCents: number
  /** The soonest-expiring bought extra usage still unspent. */
  nextExpiry: { at: string; cents: number } | null
  /** ENG-2255: the open wall offer (Editor half price, first month), or null. */
  wallOffer: { endsAt: string } | null
  autoReload: {
    enabled: boolean
    monthlyCapCents: number
    spentThisMonthCents: number
    disabledReason: string | null
  }
}
