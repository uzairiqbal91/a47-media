import { describe, expect, it } from 'vitest'
import { PLANS_HREF, moreUsageLink, wantsPlans } from '@/lib/billing/upgrade'
import { planButton, PLANS } from '@/components/pricing/pricing-content'
import type { UsageSnapshot } from '@/lib/usage/usage-snapshot'

const usage = (over: Partial<UsageSnapshot> = {}): UsageSnapshot => ({
  plan: 'free', weeklyLimitCents: 100, usedCents: 100, resetsAt: null, extraCents: 0, isStaff: false, ...over,
})

describe('ENG-2251: out of usage sends free users to the plans', () => {
  it('sends Free and gate-blocked accounts to the plans with Editor picked', () => {
    expect(wantsPlans(usage())).toBe(true)
    expect(wantsPlans(usage({ plan: 'none', freeUsageBlock: 'email_domain' }))).toBe(true)
    expect(moreUsageLink(usage())).toEqual({ label: 'See plans', href: PLANS_HREF })
    expect(PLANS_HREF).toBe('/dashboard/settings?tab=billing&plan=editor')
  })

  it('keeps extra usage for people on a plan; a neutral link when the account needs something else', () => {
    expect(moreUsageLink(usage({ plan: 'editor' })).label).toBe('Add extra usage')
    expect(wantsPlans(usage({ isStaff: true }))).toBe(false)
    // Unknown usage, or a paused / ended plan: never "buy extra usage", never a plan picked.
    expect(moreUsageLink(null)).toEqual({ label: 'Get more usage', href: '/dashboard/settings?tab=billing' })
    expect(moreUsageLink(usage({ plan: 'none' }))).toEqual({ label: 'Get more usage', href: '/dashboard/settings?tab=billing' })
  })

  it("keeps the plan a /pricing card's Get Started names through sign-up", () => {
    const editor = PLANS.find((p) => p.name === 'Editor')!
    const free = PLANS.find((p) => p.name === 'Free')!
    expect(planButton(editor).href).toBe(`/auth/sign-up?next=${encodeURIComponent('/dashboard/settings?tab=billing&plan=editor')}`)
    expect(planButton(free).href).toBe('/auth/sign-up')
  })
})
