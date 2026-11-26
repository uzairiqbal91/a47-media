/**
 * ENG-2364: the signed video rules card's must rules go with every Reel, so a brief no longer has to
 * carry them: the label never mirrored (rule 5), nothing changing between shots (rule 6), the brand's
 * never-say list in the footage (rule 8), the music line's closing sentence (rule 12), and the brand's
 * "Reels: no on-screen text" setting. Ads are unchanged.
 */
import { describe, expect, it } from 'vitest'

import { AD_VIDEO_TEMPLATES } from '../ad-templates'
import { withInstructionLines } from '../ads-from-product-link'
import { enhancedPromptLosses } from '../enhance-ad-prompt'
import {
  AD_MUSIC_ORIGINAL,
  AD_REEL_CONTINUITY_RULE,
  AD_REEL_LABEL_RULE,
  AD_REEL_NO_PACK_MIRROR_RULE,
  planAd,
  type AdBrief,
  type AdPlan,
} from '../plan-ad'
import { brandNeverItems, REEL_NO_ON_SCREEN_TEXT_NOTE, withBrandReelRules } from '../reel-brand-rules'

function video(brief: Partial<AdBrief>): AdPlan {
  const result = planAd({ product: 'Slow Green ceremonial matcha', template: 'pov', ...brief })
  if (!result.ok) throw new Error(result.error)
  if (result.plan.medium !== 'video') throw new Error('image plan')
  return result.plan
}

const times = (text: string, part: string) => text.split(part).length - 1

describe('ENG-2364 every Reel carries the card rules', () => {
  const reelTemplates = AD_VIDEO_TEMPLATES.filter((template) => template.id !== 'slideshow')

  it('every Reel template gets the label and continuity rules once, and its music line ends on the original-composition sentence once', () => {
    for (const template of reelTemplates) {
      const { prompt } = video({ mode: 'reel', template: template.id })
      expect(times(prompt, AD_REEL_LABEL_RULE), template.id).toBe(1)
      expect(times(prompt, AD_REEL_CONTINUITY_RULE), template.id).toBe(1)
      expect(times(prompt, AD_MUSIC_ORIGINAL), template.id).toBe(1)
      expect(prompt, template.id).toMatch(/Background music: [^.]+\. Original composition, not based on any existing song\. No singing\./)
    }
  })

  it('a product with no pack gets the shorter mirror rule, never a label', () => {
    const { prompt } = video({ mode: 'reel', packaging: 'none' })
    expect(prompt).toContain(AD_REEL_NO_PACK_MIRROR_RULE)
    expect(prompt).not.toContain(AD_REEL_LABEL_RULE)
  })

  it('an ad is unchanged', () => {
    const { prompt } = video({})
    expect(prompt).not.toContain(AD_REEL_LABEL_RULE)
    expect(prompt).not.toContain(AD_REEL_CONTINUITY_RULE)
  })

  it('the enhancer may not drop them', () => {
    const { prompt } = video({ mode: 'reel' })
    expect(enhancedPromptLosses(prompt, prompt.replace(` ${AD_REEL_LABEL_RULE}`, ''))).toContain(`"${AD_REEL_LABEL_RULE}" is missing`)
    expect(enhancedPromptLosses(prompt, prompt.replace(` ${AD_REEL_CONTINUITY_RULE}`, ''))).toContain(`"${AD_REEL_CONTINUITY_RULE}" is missing`)
  })
})

describe('ENG-2364 the brand\'s part (plan_ad in Reel mode)', () => {
  it('reads the brand\'s never-say answer as short items, without its own "no"', () => {
    expect(brandNeverItems('No hype. Never say cheap; discounts,\nemoji')).toEqual(['hype', 'say cheap', 'discounts', 'emoji'])
    expect(brandNeverItems(null)).toEqual([])
  })

  it('puts the brand\'s never-say list in a Reel\'s prompt, each item once', () => {
    const plan = withBrandReelRules(video({ mode: 'reel' }), { avoid: 'No hype, discounts, Hype' })
    expect(plan.prompt).toContain('Never show or say: hype, discounts.')
    expect(times(plan.prompt, 'Never show or say:')).toBe(1)
    expect(plan.beats.some((beat) => beat.onScreen)).toBe(true)
  })

  it('with "Reels: no on-screen text" on, the plan has no captions and says so; spoken lines stay', () => {
    const base = video({ mode: 'reel', template: 'talking-head' })
    const plan = withBrandReelRules(base, { noOnScreenText: true })
    expect(plan.captions).toEqual([])
    expect(plan.beats.every((beat) => !beat.onScreen)).toBe(true)
    expect(plan.beats.map((beat) => beat.line)).toEqual(base.beats.map((beat) => beat.line))
    expect(plan.notes).toContain(REEL_NO_ON_SCREEN_TEXT_NOTE)
    expect(plan.prompt).toBe(base.prompt)
  })

  it('leaves an ad alone', () => {
    const ad = video({})
    expect(withBrandReelRules(ad, { avoid: 'hype', noOnScreenText: true })).toBe(ad)
  })

  it('an item the instruction already lists is not added twice', () => {
    const plan = withInstructionLines(video({ mode: 'reel' }), { avoid: ['prices', 'Prices', 'faces'] })
    expect(plan.prompt).toContain('Never show or say: prices, faces.')
  })
})
