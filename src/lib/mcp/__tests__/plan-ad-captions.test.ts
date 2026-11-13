import { describe, expect, it } from 'vitest'

import { captionBeatsFromPlan } from '@/lib/ads/burn-ad-captions'
import { AD_PRODUCT_LABEL_RULE, planAd } from '@/lib/ads/plan-ad'

describe('plan_ad captions', () => {
  it('leaves the proof caption empty when the brief has no problem', () => {
    for (const template of ['texture', 'motion'] as const) {
      const result = planAd({
        template,
        product: 'Dew Drop serum',
        hook: 'So satisfying',
        offer: '20% off',
        cta: 'Shop now.',
      })
      if (!result.ok) throw new Error(result.error)
      if (result.plan.medium !== 'video') throw new Error('image plan')
      expect(result.plan.missing).toContain('problem')
      expect(result.plan.beats.find((beat) => beat.job === 'proof')?.onScreen).toBeUndefined()
      expect(result.plan.captions.map((caption) => caption.text).join(' ')).not.toMatch(/usual hassle/i)
    }
  })

  it('uses a brief claim without hook pattern H5', () => {
    const claim = 'Dewy skin in one step'
    for (const template of ['texture', 'motion'] as const) {
      const result = planAd({
        template,
        product: 'Dew Drop serum',
        problem: 'dry skin',
        hook: 'Wait for this',
        offer: '20% off',
        cta: 'Shop now.',
        claim,
      })
      if (!result.ok) throw new Error(result.error)
      if (result.plan.medium !== 'video') throw new Error('image plan')
      expect(result.plan.hookPattern).toBeNull()
      expect(result.plan.captions[0].text).toBe(claim)
      expect(result.plan.missing).not.toContain('claim')
      expect(result.plan.beats.find((beat) => beat.job === 'proof')?.onScreen).toBe('For dry skin')
    }
  })

  it('leaves the usual hassle out of prompts when the brief has no problem', () => {
    const problem = planAd({
      template: 'problem',
      product: 'Dew Drop serum',
      hook: 'Look',
      offer: '20% off',
      cta: 'Shop now.',
    })
    const h1 = planAd({
      template: 'problem',
      product: 'Dew Drop serum',
      hook: 'Look',
      offer: '20% off',
      cta: 'Shop now.',
      hookPattern: 'H1',
      goal: 'awareness',
    })
    if (!problem.ok) throw new Error(problem.error)
    if (!h1.ok) throw new Error(h1.error)
    expect(problem.plan.prompt).not.toMatch(/usual hassle/i)
    expect(h1.plan.prompt).not.toMatch(/usual hassle/i)
    expect(problem.plan.prompt).toContain('Dew Drop serum')
    expect(h1.plan.prompt).toContain('Dew Drop serum')
  })

  it('drops the result clause when the brief has no problem', () => {
    const result = planAd({
      template: 'texture',
      style: 'clean-studio',
      product: 'Glossier Futuredew oil serum',
      durationSec: 15,
      hookPattern: 'H3',
      productImage: true,
    })
    if (!result.ok) throw new Error(result.error)
    if (result.plan.medium !== 'video') throw new Error('image plan')
    expect(result.plan.captions).toEqual([
      { startSec: 0, endSec: 3, text: 'Wait, you need to see this.' },
      { startSec: 13, endSec: 15, text: 'Shop now.' },
    ])
    expect(result.plan.prompt).not.toMatch(/already there:\s*gone/i)
    expect(result.plan.prompt).not.toMatch(/usual hassle/i)
    expect(result.plan.prompt).toContain('Glossier Futuredew oil serum sits in frame.')
    expect(result.plan.prompt).toContain(AD_PRODUCT_LABEL_RULE)
    expect(result.plan.prompt).toContain('@Image 1')
    const burned = captionBeatsFromPlan(result.plan)
    expect(burned.map((beat) => beat.text)).toEqual(result.plan.captions.map((caption) => caption.text))
    expect(burned.map((beat) => [beat.startSec, beat.endSec])).toEqual(
      result.plan.captions.map((caption) => [caption.startSec, caption.endSec]),
    )
    expect(burned.map((beat) => beat.text).join(' ')).not.toMatch(/morning routine|just want my skin/i)
  })

  it('drops hook from missing when a claim fills the hook caption', () => {
    const result = planAd({
      template: 'texture',
      product: 'Dew Drop serum',
      claim: 'Dewy skin in one step',
      offer: '20% off',
      cta: 'Shop now.',
    })
    if (!result.ok) throw new Error(result.error)
    if (result.plan.medium !== 'video') throw new Error('image plan')
    expect(result.plan.captions[0]?.text).toBe('Dewy skin in one step')
    expect(result.plan.missing).not.toContain('hook')
    expect(result.plan.missing).toContain('problem')
  })
})
