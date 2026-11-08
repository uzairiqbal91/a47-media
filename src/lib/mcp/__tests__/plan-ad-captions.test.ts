import { describe, expect, it } from 'vitest'

import { planAd } from '@/lib/ads/plan-ad'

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
      expect(result.plan.hookPattern).toBeNull()
      expect(result.plan.captions[0].text).toBe(claim)
      expect(result.plan.missing).not.toContain('claim')
      expect(result.plan.beats.find((beat) => beat.job === 'proof')?.onScreen).toBe('For dry skin')
    }
  })
})
