import { describe, expect, it } from 'vitest'
import { PLANS_HREF, moreUsageLink, wantsPlans } from '@/lib/billing/upgrade'
import { planButton, PLANS } from '@/components/pricing/pricing-content'
import type { UsageSnapshot } from '@/lib/usage/usage-snapshot'

const usage = (over: Partial<UsageSnapshot> = {}): UsageSnapshot => ({
  plan: 'free', weeklyLimitCents: 100, usedCents: 100, resetsAt: null, extraCents: 0, isStaff: false, ...over,
})

describe('ENG-2251: out of usage sends free users to the plans', () => {
  it('sends Free and no-plan accounts to the plans with Editor picked', () => {
    expect(wantsPlans(usage())).toBe(true)
    expect(wantsPlans(usage({ plan: 'none' }))).toBe(true)
    expect(moreUsageLink(usage())).toEqual({ label: 'See plans', href: PLANS_HREF })
    expect(PLANS_HREF).toBe('/dashboard/settings?tab=billing&plan=editor')
  })

  it('keeps extra usage for people on a plan, staff and unknown usage', () => {
    expect(moreUsageLink(usage({ plan: 'editor' })).label).toBe('Add extra usage')
    expect(wantsPlans(usage({ isStaff: true }))).toBe(false)
    expect(wantsPlans(null)).toBe(false)
  })

  it("keeps the plan a /pricing card's Get Started names through sign-up", () => {
    const editor = PLANS.find((p) => p.name === 'Editor')!
    const free = PLANS.find((p) => p.name === 'Free')!
    expect(planButton(editor).href).toBe(`/auth/sign-up?next=${encodeURIComponent('/dashboard/settings?tab=billing&plan=editor')}`)
    expect(planButton(free).href).toBe('/auth/sign-up')
  })
})
