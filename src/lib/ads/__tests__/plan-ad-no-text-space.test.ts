/**
 * @vitest-environment node
 *
 * ENG-2070 items 5 and 6: no slideshow or image shot asks the model for space for a "headline" or an
 * "offer" by name (it painted its own words, e.g. "Ember Glow Soy Offer"), and the image plan says
 * plainly that its captions are not added to the picture.
 */
import { describe, expect, it } from 'vitest'
import { AD_TEMPLATES } from '@/lib/ads/ad-templates'
import { AD_IMAGE_CAPTIONS_NOT_ADDED, planAd } from '@/lib/ads/plan-ad'

const NAMES_TEXT = /\b(headline|offer|call to action|caption)s?\b/i

describe('no shot asks for room for text by name', () => {
  it('no template action, camera or rule names a headline, offer, call to action or caption', () => {
    for (const template of AD_TEMPLATES) {
      for (const text of [template.rule, template.camera, template.still?.action, ...template.beats.flatMap((beat) => [beat.action, beat.camera])]) {
        if (text) expect(text, `${template.id}: ${text}`).not.toMatch(NAMES_TEXT)
      }
    }
  })

  it('a slideshow with no offer paints no words: its prompt never names the offer or a headline', () => {
    const result = planAd({ template: 'slideshow', product: 'Ember Glow Soy Candle', durationSec: 15 })
    expect(result.ok).toBe(true)
    if (!result.ok || result.plan.medium !== 'video') return
    expect(result.plan.prompt).not.toMatch(/\bheadline\b|space for the offer/i)
    expect(result.plan.prompt).toContain('No subtitles or on-screen text.')
    expect(result.plan.captions.some((caption) => /offer/i.test(caption.text))).toBe(false)
  })

  it('the image plan says its captions are not added, and its prompt asks for no text space by name', () => {
    const result = planAd({ template: 'image', product: 'Ember Glow Soy Candle', hook: 'Your evenings, slower.', cta: 'Shop now.' })
    expect(result.ok).toBe(true)
    if (!result.ok || result.plan.medium !== 'image') return
    expect(result.plan.notes).toContain(AD_IMAGE_CAPTIONS_NOT_ADDED)
    expect(result.plan.prompt).not.toMatch(/\bheadline\b|\boffer\b|call to action|laid over/i)
    expect(result.plan.captions.map((caption) => caption.slot)).toEqual(['headline', 'cta'])
  })
})
