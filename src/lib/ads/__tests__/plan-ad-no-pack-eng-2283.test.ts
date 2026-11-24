import { describe, expect, it } from 'vitest'

import { AD_PACKAGING, AD_VIDEO_TEMPLATES } from '../ad-templates'
import { AD_PRODUCT_LABEL_RULE, AD_PRODUCT_NO_PACK_RULE, planAd, type AdBrief } from '../plan-ad'

const LOAF: AdBrief = {
  template: 'texture',
  product: 'Proof & Crumb sourdough loaf',
  goal: 'sales',
  category: 'food-drink',
  productImage: true,
}

function prompt(brief: Partial<AdBrief>): string {
  const result = planAd({ ...LOAF, ...brief })
  if (!result.ok) throw new Error(result.error)
  return result.plan.prompt
}

/** The prompt's product photo line, from its @Image hand-off to its last sentence ("…proportions."). */
const productLine = (text: string) => text.match(/@Image \d+ \([^)]*\) supplies the product\..*?proportions\./)?.[0] ?? ''

const PACK_WORDS = /\b(pack|packs|packaging|label)\b/i

describe('a product with no pack (ENG-2283)', () => {
  it('plans Proof & Crumb’s sourdough loaf with no label or pack line', () => {
    const text = prompt({ packaging: 'none' })
    expect(productLine(text)).toBe(
      `@Image 1 (Proof & Crumb sourdough loaf) supplies the product. ${AD_PRODUCT_NO_PACK_RULE} Show it large in frame, with no extra writing. Keep its exact proportions.`,
    )
    expect(text).not.toContain(AD_PRODUCT_LABEL_RULE)
    expect(text).not.toContain('front of the pack')
    expect(text).not.toMatch(PACK_WORDS)
  })

  it('asks for the exact shape, surface and colour instead', () => {
    expect(AD_PRODUCT_NO_PACK_RULE).toBe('Keep its exact shape, surface and colour as in the reference image.')
    expect(AD_PRODUCT_NO_PACK_RULE).not.toMatch(PACK_WORDS)
  })

  it('drops the pack line on every template, as an ad and as a Reel', () => {
    for (const mode of [undefined, 'reel'] as const) {
      for (const template of [...AD_VIDEO_TEMPLATES.map((t) => t.id), 'image']) {
        if (mode === 'reel' && template === 'image') continue
        const line = productLine(prompt({ mode, template, packaging: 'none' }))
        expect(line, `${mode ?? 'ad'} ${template}`).toContain(AD_PRODUCT_NO_PACK_RULE)
        expect(line, `${mode ?? 'ad'} ${template}`).not.toMatch(PACK_WORDS)
      }
    }
  })

  it('does not copy label text the page gave for a product with no pack', () => {
    const text = prompt({ packaging: 'none', labelText: 'PROOF & CRUMB' })
    expect(text).not.toContain('The label reads exactly')
    expect(text).not.toContain('PROOF & CRUMB.')
  })

  it('keeps today’s pack line when packaging is unset or pack', () => {
    const today = prompt({})
    expect(productLine(today)).toContain(`${AD_PRODUCT_LABEL_RULE} Show the front of the pack, large in frame, with no extra writing.`)
    expect(prompt({ packaging: 'pack' })).toBe(today)
    expect(prompt({ packaging: 'pack', labelText: 'PROOF & CRUMB' })).toContain('The label reads exactly: PROOF & CRUMB.')
  })

  it('writes no product line at all without a product photo, as before', () => {
    expect(productLine(prompt({ productImage: false, packaging: 'none' }))).toBe('')
  })

  it('offers pack and none', () => {
    expect(AD_PACKAGING).toEqual(['pack', 'none'])
  })
})
