/**
 * ENG-1527 — reel captions read the Rules' strict lines, not the retired `brand_kits.guidelines`.
 */
import { describe, expect, it } from 'vitest'

import { reelBrandRules } from '../reel-brand-rules'

describe('reelBrandRules', () => {
  it('takes the red lines and the never-do lines from the rendered Rules', () => {
    const rendered = [
      '### 15. Standing editorial guidance',
      '- **Things we always do:** Start with one school.',
      '- **Things we never do:** Never lead with panels or watts.',
      '- **Red lines (will not cross even for traffic):** Never show a child crying.',
    ].join('\n')
    const rules = reelBrandRules(rendered)!
    expect(rules).toContain('Red lines:\nNever show a child crying.')
    expect(rules).toContain('Things we never do:\nNever lead with panels or watts.')
    expect(rules).not.toContain('Start with one school')
  })

  it('is null when the Rules state neither', () => {
    expect(reelBrandRules('## EDITORIAL GUIDELINE\n- **Beat:** solar')).toBeNull()
    expect(reelBrandRules(null)).toBeNull()
  })
})
