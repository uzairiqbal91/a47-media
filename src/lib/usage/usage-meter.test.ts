import { describe, expect, it } from 'vitest'
import {
  costPreviewLabel,
  formatResetsIn,
  usageBannerLevel,
  usageMeterSentence,
  usageMeterView,
  weekSharePercent,
  weekUsedPercent,
} from './usage-meter'
import { imageUsageCents, PLAN_WEEKLY_LIMIT_CENTS, VOICE_CLONE_CENTS } from './prices'
import type { UsageSnapshot } from './usage-snapshot'

const NOW = Date.parse('2026-10-08T12:00:00.000Z')
const creator: UsageSnapshot = {
  plan: 'creator',
  weeklyLimitCents: PLAN_WEEKLY_LIMIT_CENTS.creator, // 375
  usedCents: 150,
  resetsAt: '2026-10-11T12:00:00.000Z',
  extraCents: 1240,
  isStaff: false,
}

describe('weekUsedPercent', () => {
  it('is used ÷ limit, rounded down', () => {
    expect(weekUsedPercent(creator)).toBe(40)
    expect(weekUsedPercent({ ...creator, usedCents: 374 })).toBe(99) // 99.7% is not "100%"
  })

  it('shows at least 1% once anything is used, and 0% when nothing is', () => {
    expect(weekUsedPercent({ ...creator, usedCents: 1 })).toBe(1)
    expect(weekUsedPercent({ ...creator, usedCents: 0 })).toBe(0)
  })

  it('caps at 100% when the week is used up or over', () => {
    expect(weekUsedPercent({ ...creator, usedCents: 375 })).toBe(100)
    expect(weekUsedPercent({ ...creator, usedCents: 900 })).toBe(100)
  })

  it('never divides by zero: staff, a 0 limit and loading have no percentage', () => {
    expect(weekUsedPercent({ ...creator, isStaff: true })).toBeNull()
    expect(weekUsedPercent({ ...creator, plan: 'none', weeklyLimitCents: 0, usedCents: 0 })).toBeNull()
    expect(weekUsedPercent(null)).toBeNull()
  })
})

describe('formatResetsIn', () => {
  it('counts days, hours, or under an hour', () => {
    expect(formatResetsIn('2026-10-11T12:00:00.000Z', NOW)).toBe('Resets in 3 days')
    expect(formatResetsIn('2026-10-09T13:00:00.000Z', NOW)).toBe('Resets in 1 day')
    expect(formatResetsIn('2026-10-08T17:00:00.000Z', NOW)).toBe('Resets in 5 hours')
    expect(formatResetsIn('2026-10-08T13:30:00.000Z', NOW)).toBe('Resets in 2 hours')
    expect(formatResetsIn('2026-10-08T12:20:00.000Z', NOW)).toBe('Resets in under an hour')
    expect(formatResetsIn(null, NOW)).toBeNull()
    expect(formatResetsIn('not a date', NOW)).toBeNull()
  })
})

describe('usageMeterView', () => {
  it('says how much of the week is used, when it resets, and the extra usage left', () => {
    const view = usageMeterView(creator, NOW)
    expect(view).toEqual({
      kind: 'metered',
      percent: 40,
      label: '40% of this week used',
      resetsLabel: 'Resets in 3 days',
      extraLabel: '$12.40 extra usage left',
    })
    expect(usageMeterSentence(view)).toBe('40% of this week used · Resets in 3 days · $12.40 extra usage left')
  })

  it('leaves the extra line out when there is none', () => {
    expect(usageMeterView({ ...creator, extraCents: 0 }, NOW)).toMatchObject({ extraLabel: null })
  })

  it('reads "Staff — unlimited" for staff', () => {
    expect(usageMeterView({ ...creator, isStaff: true }, NOW)).toEqual({ kind: 'staff', label: 'Staff — unlimited' })
  })

  it('asks an unverified free user (no weekly limit) to verify their email', () => {
    const view = usageMeterView({ ...creator, plan: 'none', weeklyLimitCents: 0, usedCents: 0, extraCents: 0, emailVerified: false }, NOW)
    expect(view).toEqual({ kind: 'verify', label: 'Verify your email to get free usage every week', extraLabel: null })
  })

  it('a confirmed (or unknown) email on plan none reads "no active plan", never "verify"', () => {
    const none = { ...creator, plan: 'none' as const, weeklyLimitCents: 0, usedCents: 0, extraCents: 500 }
    expect(usageMeterView({ ...none, emailVerified: true }, NOW)).toEqual({
      kind: 'no-plan', label: 'No active plan — your plan is paused or ended', extraLabel: '$5.00 extra usage left',
    })
    expect(usageMeterView(none, NOW).kind).toBe('no-plan')
  })

  it('leaves "Resets in" out until the clock is known (server render), so HTML matches', () => {
    expect(usageMeterView(creator, null)).toMatchObject({ kind: 'metered', percent: 40, resetsLabel: null })
  })

  it('is loading without a snapshot', () => {
    expect(usageMeterView(null, NOW).kind).toBe('loading')
  })
})

describe('usageMeterView — ENG-1417 free-plan scenarios', () => {
  const free: UsageSnapshot = { ...creator, plan: 'free', weeklyLimitCents: PLAN_WEEKLY_LIMIT_CENTS.free, usedCents: 40, extraCents: 0 }
  const none: UsageSnapshot = { ...creator, plan: 'none', weeklyLimitCents: 0, usedCents: 0, extraCents: 0 }
  const GOOGLE = 'Free usage needs Google sign-in. Sign in with Google, or choose a plan.'
  const INBOX = 'This email already has free usage on another account. Sign in to that account, or choose a plan.'

  it('1. a verified, trusted email gets the % bar', () => {
    expect(usageMeterView({ ...free, emailVerified: true }, NOW)).toMatchObject({ kind: 'metered', percent: 40 })
  })

  it('2. an unverified email on a trusted domain is still asked to verify', () => {
    expect(usageMeterView({ ...none, emailVerified: false }, NOW)).toEqual({
      kind: 'verify', label: 'Verify your email to get free usage every week', extraLabel: null,
    })
  })

  it('3. an unverified email on an untrusted domain is told about Google sign-in, not verifying', () => {
    expect(usageMeterView({ ...none, emailVerified: false, freeUsageBlock: 'email_domain' }, NOW)).toEqual({
      kind: 'free-blocked', label: GOOGLE, extraLabel: null,
    })
  })

  it('4. a verified email on an untrusted domain is told about Google sign-in', () => {
    const view = usageMeterView({ ...none, emailVerified: true, freeUsageBlock: 'email_domain', extraCents: 500 }, NOW)
    expect(view).toEqual({ kind: 'free-blocked', label: GOOGLE, extraLabel: '$5.00 extra usage left' })
    expect(usageMeterSentence(view)).toBe(`${GOOGLE}. $5.00 extra usage left.`)
  })

  it('5. a second account on an inbox that already has free usage is told so', () => {
    expect(usageMeterView({ ...none, emailVerified: true, freeUsageBlock: 'inbox_taken' }, NOW)).toEqual({
      kind: 'free-blocked', label: INBOX, extraLabel: null,
    })
  })

  it('6. a paused or ended paid plan keeps "No active plan"', () => {
    expect(usageMeterView({ ...none, emailVerified: true }, NOW)).toEqual({
      kind: 'no-plan', label: 'No active plan — your plan is paused or ended', extraLabel: null,
    })
  })

  it('7. staff stay "Staff — unlimited"', () => {
    expect(usageMeterView({ ...none, isStaff: true, freeUsageBlock: 'email_domain' }, NOW)).toEqual({
      kind: 'staff', label: 'Staff — unlimited',
    })
  })

  it('8. a grandfathered account (any domain) gets the % bar', () => {
    expect(usageMeterView({ ...free, emailVerified: true }, NOW)).toMatchObject({ kind: 'metered', label: '40% of this week used' })
  })
})

describe('usageBannerLevel', () => {
  it('is quiet under 75%, warns from 75%, and is used up at 100%', () => {
    expect(usageBannerLevel({ ...creator, usedCents: 281 })).toBeNull() // 74.9%
    expect(usageBannerLevel({ ...creator, usedCents: 282 })).toBe('warning') // 75.2%
    expect(usageBannerLevel({ ...creator, usedCents: 375 })).toBe('used-up')
    expect(usageBannerLevel({ ...creator, usedCents: 500 })).toBe('used-up')
  })

  it('never warns staff, a 0 limit, or while loading', () => {
    expect(usageBannerLevel({ ...creator, usedCents: 375, isStaff: true })).toBeNull()
    expect(usageBannerLevel({ ...creator, weeklyLimitCents: 0, usedCents: 0 })).toBeNull()
    expect(usageBannerLevel(null)).toBeNull()
  })
})

describe('costPreviewLabel — the 2% rule', () => {
  it('is silent at or under 2% of the week, and speaks above it', () => {
    // 2% of 375 = 7.5 cents.
    expect(costPreviewLabel(7, creator)).toBeNull()
    expect(costPreviewLabel(7.5, creator)).toBeNull()
    expect(costPreviewLabel(8, creator)).toBe('about 2.1% of your week')
    // 2.01% of a Publisher week rounds to 2.0 — it is shown as 2.1, never on the line itself.
    expect(costPreviewLabel(139, { ...creator, weeklyLimitCents: 6900 })).toBe('about 2.1% of your week')
    expect(costPreviewLabel(9, creator)).toBe('about 2.4% of your week') // never rounds down to "2%"
    expect(costPreviewLabel(45, creator)).toBe('about 12% of your week')
  })

  it('measures against THIS person’s limit', () => {
    // A voice clone is ~20% of a Creator week and 75% of a free week.
    expect(costPreviewLabel(VOICE_CLONE_CENTS, creator)).toBe('about 20% of your week')
    expect(costPreviewLabel(VOICE_CLONE_CENTS, { ...creator, plan: 'free', weeklyLimitCents: 100 })).toBe('about 75% of your week')
  })

  it('says "up to" for a ceiling and flags more than a whole week', () => {
    expect(costPreviewLabel(imageUsageCents('gpt-image-2', 'high'), creator, { upTo: true })).toBe('up to about 27% of your week')
    expect(costPreviewLabel(500, creator)).toBe('about 133% of your week — more than a whole week')
  })

  it('never divides by zero: staff and a 0 limit get nothing (the button shows dollars)', () => {
    expect(costPreviewLabel(500, { ...creator, isStaff: true })).toBeNull()
    expect(costPreviewLabel(500, { ...creator, weeklyLimitCents: 0 })).toBeNull()
    expect(costPreviewLabel(500, null)).toBeNull()
    expect(weekSharePercent(500, { ...creator, weeklyLimitCents: 0 })).toBeNull()
    expect(costPreviewLabel(0, creator)).toBeNull()
    expect(costPreviewLabel(Number.NaN, creator)).toBeNull()
  })
})
