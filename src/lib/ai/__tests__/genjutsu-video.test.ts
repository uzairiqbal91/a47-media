import { describe, expect, it } from 'vitest'
import { GENJUTSU_RESTYLE_STYLES } from '@/lib/ai/genjutsu-restyle-styles'
import {
  GENJUTSU_CLIP_TOO_LONG_MESSAGE,
  genjutsuBillableSeconds,
  genjutsuClipTooLong,
  genjutsuCreditCost,
  genjutsuSubmitBody,
  normalizeGenjutsuInput,
} from '@/lib/ai/genjutsu-video'

const CLIP = 'https://example.test/clip.mp4'
const PICTURE = 'https://example.test/look.jpg'

describe('genjutsu billing', () => {
  it('refuses clips under 4 seconds and caps the charge at 30', () => {
    expect(genjutsuBillableSeconds(3.9)).toBeNull()
    expect(genjutsuBillableSeconds(Number.NaN)).toBeNull()
    expect(genjutsuBillableSeconds(4)).toBe(4)
    expect(genjutsuBillableSeconds(10.2)).toBe(11)
    expect(genjutsuBillableSeconds(40)).toBe(30)
  })

  it('charges the Higgsfield list price × 2.25 per billed second, in cents (ENG-1142)', () => {
    // 31.8¢ / 68.1¢ / $1.63 a source second.
    expect(genjutsuCreditCost('720p', 4)).toBe(613)
    expect(genjutsuCreditCost('480p', 10)).toBe(716)
    expect(genjutsuCreditCost('720p', 11)).toBe(1686)
    expect(genjutsuCreditCost('1080p', 30)).toBe(11003)
    // Unknown resolution is priced at 720p.
    expect(genjutsuCreditCost('4k', 4)).toBe(613)
  })
})

describe('genjutsu clip length (ENG-1331)', () => {
  it('refuses clips Higgsfield would fail, with half a second of rounding slack', () => {
    expect(genjutsuClipTooLong(16.049)).toBe(false)
    expect(genjutsuClipTooLong(30.4)).toBe(false)
    expect(genjutsuClipTooLong(30.6)).toBe(true)
    expect(genjutsuClipTooLong(160.958)).toBe(true)
  })

  it('stops a 161-second Object Swap clip before it is charged or sent', () => {
    const parsed = normalizeGenjutsuInput('genjutsu-object-swap', {
      videoUrl: CLIP,
      imageUrls: [PICTURE],
      sourceDurationSec: 160.958,
    }, '.')
    expect(parsed).toEqual({ ok: false, message: GENJUTSU_CLIP_TOO_LONG_MESSAGE })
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
