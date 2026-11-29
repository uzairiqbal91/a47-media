import { describe, expect, it } from 'vitest'

import { AD_DURATION_MAX, AD_DURATION_MIN, AD_TEMPLATE_MAX_DEFAULT, AD_TEMPLATES, adTemplateMaxSec } from '@/lib/ads/ad-templates'
import { AD_SHOT_MIN_SEC, AD_SHOTS_MAX } from '@/lib/ads/plan-ad'

import { PLAN_AD_DURATION, PLAN_AD_SHOT, planAdMaxSec, TEMPLATE_IDS, TEMPLATE_STYLES, TEMPLATES } from '../breakdown-recipe.mjs'

// breakdown-recipe.mjs runs under plain Node, so it copies plan_ad's limits instead of importing
// them. These fail when plan_ad (ENG-1944 / ENG-1951) changes and the copy does not.
describe('the recipe uses plan_ad’s own limits', () => {
  it('shot limits match ENG-1944', () => {
    expect(PLAN_AD_SHOT.minSec).toBe(AD_SHOT_MIN_SEC)
    expect(PLAN_AD_SHOT.max).toBe(AD_SHOTS_MAX)
  })

  it('lengths match ENG-1951, per template', () => {
    expect(PLAN_AD_DURATION).toMatchObject({ min: AD_DURATION_MIN, max: AD_DURATION_MAX, templateMax: AD_TEMPLATE_MAX_DEFAULT })
    for (const id of TEMPLATE_IDS) {
      const template = AD_TEMPLATES.find((t) => t.id === id)
      expect(template, `${id} is a plan_ad template`).toBeDefined()
      expect(planAdMaxSec(id), id).toBe(adTemplateMaxSec(template!))
    }
  })
})

// ENG-2008: the recipe's copy of the tutorial template matches plan_ad's.
describe('the recipe knows the tutorial template', () => {
  it('with plan_ad’s cast, beat jobs and styles', () => {
    const template = AD_TEMPLATES.find((t) => t.id === 'tutorial')!
    const copy = TEMPLATES.find((t: { id: string }) => t.id === 'tutorial')
    expect(copy).toMatchObject({ name: template.name, cast: template.cast, jobs: template.beats.map((beat) => beat.job) })
    expect(TEMPLATE_STYLES.tutorial).toEqual([...template.styles])
  })
})
