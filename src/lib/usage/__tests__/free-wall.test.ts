import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { FREE_WALL_CENTS, videoUsageCents } from '@/lib/usage/prices'
import { freeVideoChoice } from '@/lib/usage/free-first-video'
import { freeWeekAtWall, usageBannerLevel } from '@/lib/usage/usage-meter'
import { usageBannerCopy } from '@/components/usage/UsageBanner'
import { buildWeeklyLimitEmail } from '@/lib/usage/limit-email'
import type { UsageSnapshot } from '@/lib/usage/usage-snapshot'

const usage = (over: Partial<UsageSnapshot> = {}): UsageSnapshot => ({
  plan: 'free', weeklyLimitCents: 300, usedCents: 0, resetsAt: new Date(Date.now() + 86_400_000).toISOString(), extraCents: 0, isStaff: false, ...over,
})

describe('ENG-2275: a free week is used up once the smallest video no longer fits', () => {
  it('the threshold is the smallest free video, in TypeScript and in the database', () => {
    expect(FREE_WALL_CENTS).toBe(videoUsageCents({ model: 'minimax-h3-max', durationSec: 3, resolution: '480p' }))
    expect(freeVideoChoice(usage({ usedCents: 300 - FREE_WALL_CENTS }))!.fits).toBe(true)
    expect(freeVideoChoice(usage({ usedCents: 300 - FREE_WALL_CENTS + 1 }))!.fits).toBe(false)
    const sql = readFileSync('supabase/migrations/20261123_04_free_wall_below_cheapest_video.sql', 'utf8')
    expect(sql).toContain(`AS $$ SELECT ${FREE_WALL_CENTS} $$`)
  })

  it('the test account (270 of 300 used) is at the wall; 37¢ left is not', () => {
    expect(freeWeekAtWall(usage({ usedCents: 270 }))).toBe(true)
    expect(usageBannerLevel(usage({ usedCents: 270 }))).toBe('used-up')
    expect(freeWeekAtWall(usage({ usedCents: 263 }))).toBe(false)
    expect(usageBannerLevel(usage({ usedCents: 263 }))).toBe('warning')
  })

  it('paid plans and staff keep exactly 100%', () => {
    expect(freeWeekAtWall(usage({ plan: 'editor', weeklyLimitCents: 1025, usedCents: 1000 }))).toBe(false)
    expect(usageBannerLevel(usage({ plan: 'editor', weeklyLimitCents: 1025, usedCents: 1000 }))).toBe('warning')
    expect(freeWeekAtWall(usage({ isStaff: true, usedCents: 290 }))).toBe(false)
  })

  it('the banner says a little is left but no video fits', () => {
    const copy = usageBannerCopy('used-up', usage({ usedCents: 270 }))
    expect(copy.title).toBe("You've used this week's free usage")
    expect(copy.body).toContain("What's left isn't enough for a video.")
    expect(usageBannerCopy('used-up', usage({ usedCents: 300 })).title).toBe("You've used all of this week's usage")
  })

  it('the email no longer claims all of the week was used', () => {
    const { text } = buildWeeklyLimitEmail({ resetsAt: new Date(Date.now() + 86_400_000).toISOString(), extraCents: 0 })
    expect(text).toContain("You've reached this week's usage limit on A47 Media.")
    expect(text).toContain("there isn't enough left for a new video")
    expect(text).not.toContain('New work will not start')
  })

  it('with extra usage, a free user at the wall is not told the whole week is gone', () => {
    const copy = usageBannerCopy('used-up', usage({ usedCents: 270, extraCents: 500 }))
    expect(copy.title).toBe("You've used this week's free usage")
    expect(copy.body).toContain("What doesn't fit in what's left comes out of your extra usage")
  })
})
