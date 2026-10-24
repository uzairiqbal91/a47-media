import { describe, expect, it } from 'vitest'
import { GENJUTSU_RESTYLE_STYLES } from '@/lib/ai/genjutsu-restyle-styles'
import {
  genjutsuBillableSeconds,
  genjutsuBillingPolicy,
  genjutsuClipTooLong,
  genjutsuClipTooLongMessage,
  genjutsuCreditCost,
  genjutsuSubmitBody,
  genjutsuToolOf,
  isGenjutsuLightModel,
  normalizeGenjutsuInput,
} from '@/lib/ai/genjutsu-video'

const CLIP = 'https://example.test/clip.mp4'
const PICTURE = 'https://example.test/look.jpg'

describe('genjutsu billing', () => {
  it('refuses clips under 4 seconds and caps the charge at 30', () => {
    expect(genjutsuBillableSeconds('genjutsu-motion-transfer', 3.9)).toBeNull()
    expect(genjutsuBillableSeconds('genjutsu-motion-transfer', Number.NaN)).toBeNull()
    expect(genjutsuBillableSeconds('genjutsu-motion-transfer', 4)).toBe(4)
    expect(genjutsuBillableSeconds('genjutsu-motion-transfer', 10.2)).toBe(11)
    expect(genjutsuBillableSeconds('genjutsu-motion-transfer', 40)).toBe(30)
  })

  it('charges the Higgsfield list price × 2.25 per billed second, in cents (ENG-1142)', () => {
    // 31.8¢ / 68.1¢ / $1.63 a source second.
    expect(genjutsuCreditCost('genjutsu-motion-transfer', '720p', 4)).toBe(613)
    expect(genjutsuCreditCost('genjutsu-motion-transfer', '480p', 10)).toBe(716)
    expect(genjutsuCreditCost('genjutsu-motion-transfer', '720p', 11)).toBe(1686)
    expect(genjutsuCreditCost('genjutsu-motion-transfer', '1080p', 30)).toBe(11003)
    // Unknown resolution is priced at 720p.
    expect(genjutsuCreditCost('genjutsu-motion-transfer', '4k', 4)).toBe(613)
  })
})

describe('genjutsu light (ENG-1532)', () => {
  const LIGHT = ['genjutsu-light-motion-transfer', 'genjutsu-light-object-swap'] as const

  it('maps each Light model to its tool and its own billing policy', () => {
    expect(genjutsuToolOf('genjutsu-light-motion-transfer')).toBe('motion-transfer')
    expect(genjutsuToolOf('genjutsu-light-object-swap')).toBe('object-swap')
    for (const model of LIGHT) {
      expect(isGenjutsuLightModel(model)).toBe(true)
      expect(genjutsuBillingPolicy(model)).toBe('genjutsu-light-list-v1')
    }
    expect(isGenjutsuLightModel('genjutsu-motion-transfer')).toBe(false)
    expect(genjutsuBillingPolicy('genjutsu-motion-transfer')).toBe('genjutsu-list-v1')
  })

  it('charges Higgsfield output + input seconds × 2.25, per resolution', () => {
    // $0.05 / $0.10 / $0.20 a billed second, two billed seconds per source second.
    for (const model of LIGHT) {
      expect(genjutsuCreditCost(model, '480p', 10)).toBe(225)
      expect(genjutsuCreditCost(model, '720p', 10)).toBe(450)
      expect(genjutsuCreditCost(model, '1080p', 15)).toBe(1350)
    }
  })

  it('is cheaper than full Genjutsu for the same clip at every resolution', () => {
    for (const res of ['480p', '720p', '1080p']) {
      expect(genjutsuCreditCost('genjutsu-light-motion-transfer', res, 15))
        .toBeLessThan(genjutsuCreditCost('genjutsu-motion-transfer', res, 15))
      expect(genjutsuCreditCost('genjutsu-light-object-swap', res, 15))
        .toBeLessThan(genjutsuCreditCost('genjutsu-object-swap', res, 15))
    }
  })

  it('refuses clips over 15 seconds before they are charged or sent', () => {
    expect(genjutsuClipTooLong('genjutsu-light-motion-transfer', 15.4)).toBe(false)
    expect(genjutsuClipTooLong('genjutsu-light-motion-transfer', 15.6)).toBe(true)
    expect(genjutsuClipTooLong('genjutsu-motion-transfer', 15.6)).toBe(false)
    expect(genjutsuBillableSeconds('genjutsu-light-object-swap', 14.2)).toBe(15)
    expect(genjutsuClipTooLongMessage('genjutsu-light-object-swap')).toBe(
      'Clips must be 4 to 15 seconds. Trim this clip to 15 seconds or less and upload it again.',
    )
    const parsed = normalizeGenjutsuInput('genjutsu-light-motion-transfer', {
      videoUrl: CLIP,
      imageUrls: [PICTURE],
      sourceDurationSec: 20,
    }, '.')
    expect(parsed).toEqual({ ok: false, message: genjutsuClipTooLongMessage('genjutsu-light-motion-transfer') })
  })
})

describe('genjutsu clip length (ENG-1331)', () => {
  it('refuses clips Higgsfield would fail, with half a second of rounding slack', () => {
    expect(genjutsuClipTooLong('genjutsu-object-swap', 16.049)).toBe(false)
    expect(genjutsuClipTooLong('genjutsu-object-swap', 30.4)).toBe(false)
    expect(genjutsuClipTooLong('genjutsu-object-swap', 30.6)).toBe(true)
    expect(genjutsuClipTooLong('genjutsu-object-swap', 160.958)).toBe(true)
  })

  it('stops a 161-second Object Swap clip before it is charged or sent', () => {
    const parsed = normalizeGenjutsuInput('genjutsu-object-swap', {
      videoUrl: CLIP,
      imageUrls: [PICTURE],
      sourceDurationSec: 160.958,
    }, '.')
    expect(parsed).toEqual({ ok: false, message: genjutsuClipTooLongMessage('genjutsu-object-swap') })
  })
})

describe('normalizeGenjutsuInput', () => {
  it('keeps a blank note off the provider body', () => {
    const parsed = normalizeGenjutsuInput('genjutsu-motion-transfer', {
      videoUrl: CLIP,
      imageUrls: [PICTURE],
      sourceDurationSec: 4,
    }, '.')
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    expect(parsed.value.prompt).toBeUndefined()
    expect(genjutsuSubmitBody(parsed.value, '720p', { videoUrl: CLIP, imageUrls: [PICTURE] }).prompt).toBeUndefined()
  })

  it('rejects a restyle job with an unknown style', () => {
    const parsed = normalizeGenjutsuInput('genjutsu-restyle', {
      videoUrl: CLIP,
      imageUrls: [],
      presetId: 'not-a-style',
      sourceDurationSec: 8,
    }, '')
    expect(parsed).toEqual({ ok: false, message: 'Pick a style.' })
  })

  it('accepts a known restyle style and no extra pictures', () => {
    const parsed = normalizeGenjutsuInput('genjutsu-restyle', {
      videoUrl: CLIP,
      imageUrls: [],
      presetId: GENJUTSU_RESTYLE_STYLES[0].id,
      sourceDurationSec: 8.1,
    }, 'keep the face')
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    expect(parsed.value.billedSeconds).toBe(9)
    expect(parsed.value.presetId).toBe(GENJUTSU_RESTYLE_STYLES[0].id)
    expect(parsed.value.prompt).toBe('keep the face')
  })
})
