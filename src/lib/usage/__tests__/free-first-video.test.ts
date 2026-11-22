import { describe, expect, it } from 'vitest'
import { calculateVideoCreditCost } from '@/lib/ai/ai-video-models'
import { FREE_VIDEO_MODEL, freeVideoChoice, shareOfWeekLabel } from '@/lib/usage/free-first-video'
import type { UsageSnapshot } from '@/lib/usage/usage-snapshot'
import { readFileSync } from 'node:fs'
import { FREE_FIRST_WEEK_CENTS } from '@/lib/usage/prices'

const usage = (over: Partial<UsageSnapshot> = {}): UsageSnapshot => ({
  plan: 'free', weeklyLimitCents: 100, usedCents: 0, resetsAt: null, extraCents: 0, isStaff: false, ...over,
})

describe('ENG-2249: a free user\'s video fits their week', () => {
  it('leaves staff, paid plans and unknown usage on the default model', () => {
    expect(freeVideoChoice(null)).toBeNull()
    expect(freeVideoChoice(usage({ isStaff: true }))).toBeNull()
    expect(freeVideoChoice(usage({ plan: 'editor', weeklyLimitCents: 1025 }))).toBeNull()
  })

  it('makes the best 5-second MiniMax clip that fits a fresh free week', () => {
    const choice = freeVideoChoice(usage())!
    expect(choice.model).toBe(FREE_VIDEO_MODEL)
    expect(choice.fits).toBe(true)
    expect(choice.cents).toBeLessThanOrEqual(100)
    expect(choice.options).toMatchObject({ duration: 5 })
    expect(choice.cents).toBe(calculateVideoCreditCost(FREE_VIDEO_MODEL, 5, String(choice.options.resolution)))
  })

  it('steps down to a smaller clip when part of the week is used', () => {
    const choice = freeVideoChoice(usage({ usedCents: 60 }))!
    expect(choice.fits).toBe(true)
    expect(choice.cents).toBeLessThanOrEqual(40)
  })

  it('says it does not fit when nothing is left', () => {
    expect(freeVideoChoice(usage({ usedCents: 100 }))!.fits).toBe(false)
  })

  it('counts extra usage too', () => {
    expect(freeVideoChoice(usage({ usedCents: 100, extraCents: 500 }))!.options).toMatchObject({ resolution: '768p' })
  })

  it('shows the share of the week, never dollars', () => {
    expect(shareOfWeekLabel(98, usage())).toBe('Uses about 98% of your free week')
    expect(shareOfWeekLabel(98, usage({ weeklyLimitCents: 300 }))).toBe('Uses about 33% of your free week')
  })

  it('keeps the TS first-week amount equal to the migration (ENG-2254)', () => {
    const sql = readFileSync('supabase/migrations/20261122_03_free_first_week.sql', 'utf8')
    expect(sql).toContain(`now() < p_anchor_at + interval '604800 seconds' THEN ${FREE_FIRST_WEEK_CENTS}`)
  })
})
