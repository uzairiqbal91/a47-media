import { describe, expect, it } from 'vitest'
import { normalizeVideoSubmission } from '@/lib/ai/normalize-video-submission'
import { calculateSeedance25ReservationCredits, calculateSeedance25FinalCredits } from '@/lib/ai/seedance-2-5-pricing'
import { calculateVideoCreditCost, seedanceReferenceLimits, seedanceReferenceVideoHoldSeconds, type ModelId } from '@/lib/ai/ai-video-models'
import { referenceVideoHoldSeconds, seedanceChargedSeconds } from '@/lib/ai/seedance-draft'
import { SEEDANCE_TOKENS_PER_SECOND } from '@/lib/usage/prices'

// ENG-1193: Seedance 2.5 takes BytePlus's own reference limits; Seedance 2.0 keeps its own.
const OWN = (name: string) => `https://projectref.supabase.co/storage/v1/object/public/ai_videos/user-1/uploads/${name}`
const clip = (durationSec: number, name = 'clip.mp4') => ({ type: 'video', role: 'reference_video', url: OWN(name), durationSec })
const clips = (count: number, durationSec: number) => Array.from({ length: count }, (_, i) => clip(durationSec, `clip-${i}.mp4`))

function submit(model: ModelId, references: unknown[], pricingMode: 'manual' | 'auto_conservative' = 'manual') {
  return normalizeVideoSubmission(
    { prompt: 'A street at night', model, options: { duration: 5, resolution: '720p', references } },
    { pricingMode },
  )
}

describe('Seedance reference limits per model (ENG-1193)', () => {
  it('keeps one set of limits per model', () => {
    expect(seedanceReferenceLimits('seedance-2-5')).toMatchObject({ maxVideoSec: 30, maxTotalVideoSec: 30, maxVideos: 10, maxImages: 30, maxAudio: 10 })
    expect(seedanceReferenceLimits('seedance-2-0')).toMatchObject({ maxVideoSec: 15, maxTotalVideoSec: 15, maxVideos: 3, maxImages: 9, maxAudio: 3, maxTotal: 12 })
  })

  describe('Seedance 2.5', () => {
    it('accepts a 20 s clip', () => {
      expect(submit('seedance-2-5', [clip(20)])).toMatchObject({ ok: true })
    })

    it('accepts 4 clips within 30 s in total', () => {
      expect(submit('seedance-2-5', clips(4, 7))).toMatchObject({ ok: true })
    })

    it('accepts 10 clips within 30 s in total', () => {
      expect(submit('seedance-2-5', clips(10, 3))).toMatchObject({ ok: true })
    })

    it('refuses a 31 s clip, naming 30 s', () => {
      expect(submit('seedance-2-5', [clip(31)])).toMatchObject({
        ok: false, message: 'Reference video duration must be between 2 and 30 seconds',
      })
    })

    it('refuses clips over 30 s in total, naming 30 s', () => {
      expect(submit('seedance-2-5', [clip(20, 'a.mp4'), clip(15, 'b.mp4')])).toMatchObject({
        ok: false, message: 'Combined reference video duration must not exceed 30 seconds',
      })
    })

    it('refuses an 11th clip', () => {
      expect(submit('seedance-2-5', clips(11, 2))).toMatchObject({ ok: false, message: 'Maximum 10 reference videos allowed' })
    })
  })

  describe('Seedance 2.0', () => {
    it('still refuses a 20 s clip, naming 15 s', () => {
      expect(submit('seedance-2-0', [clip(20)])).toMatchObject({
        ok: false, message: 'Reference video duration must be between 2 and 15 seconds',
      })
    })

    it('still refuses 4 clips, naming 3', () => {
      expect(submit('seedance-2-0', clips(4, 3))).toMatchObject({ ok: false, message: 'Maximum 3 reference videos allowed' })
    })

    it('still holds clips at 15 s', () => {
      const result = submit('seedance-2-0', [clip(5)])
      expect(result).toMatchObject({ ok: true })
      if (result.ok) expect(result.value.perVideoCost).toBe(calculateVideoCreditCost('seedance-2-0', 5, '720p', 15))
    })
  })
})

describe('Seedance 2.5 reference hold never loses money (ENG-1193)', () => {
  /** What BytePlus bills for the real seconds at 720p, priced exactly like the reconcile. */
  const realCost = (newSec: number, clipSec: number) => calculateSeedance25FinalCredits(
    Math.ceil((newSec + clipSec) * SEEDANCE_TOKENS_PER_SECOND['720p']), 'with-reference-video', '720p',
  )!

  it.each(['manual', 'auto_conservative'] as const)('holds the full 30 s for any claimed clip length (%s)', (pricingMode) => {
    for (const claimed of [2, 15, 20, 25, 30]) {
      const result = submit('seedance-2-5', [clip(claimed)], pricingMode)
      expect(result).toMatchObject({ ok: true })
      if (!result.ok) continue
      expect(result.value.perVideoCost).toBe(calculateSeedance25ReservationCredits(5, 'with-reference-video', 30, '720p'))
    }
  })

  it('an auto plan with a 25 s clip holds at least 25 s of input', () => {
    const result = submit('seedance-2-5', [clip(25)], 'auto_conservative')
    expect(result).toMatchObject({ ok: true })
    if (result.ok) {
      expect(result.value.perVideoCost).toBeGreaterThanOrEqual(calculateSeedance25ReservationCredits(5, 'with-reference-video', 25, '720p'))
    }
  })

  it('covers the real cost when a caller claims 2 s for a 30 s clip', () => {
    const result = submit('seedance-2-5', [clip(2)])
    expect(result).toMatchObject({ ok: true })
    if (result.ok) expect(result.value.perVideoCost).toBeGreaterThanOrEqual(realCost(5, 30))
  })

  it('covers the real cost of 30 s of clips spread over 10 videos', () => {
    const result = submit('seedance-2-5', clips(10, 3))
    expect(result).toMatchObject({ ok: true })
    if (result.ok) expect(result.value.perVideoCost).toBeGreaterThanOrEqual(realCost(5, 30))
  })

  it('holds extend clips at their 30 s cap on every Seedance model', () => {
    expect(seedanceReferenceVideoHoldSeconds('seedance-2-5', true)).toBe(30)
    expect(seedanceReferenceVideoHoldSeconds('seedance-2-0', true)).toBe(30)
    expect(seedanceReferenceVideoHoldSeconds('seedance-2-0')).toBe(15)
  })

  it('the 1080p version of a draft holds the same 30 s cap', () => {
    expect(referenceVideoHoldSeconds({ references: [clip(4)] })).toBe(30)
    expect(referenceVideoHoldSeconds({ references: [{ type: 'image', role: 'reference_image', url: OWN('a.png') }] })).toBe(0)
    // An edit stores duration -1. The new video can be as long as the clip, up to 30 s.
    expect(seedanceChargedSeconds(null, { duration: -1 })).toBe(30)
    expect(seedanceChargedSeconds(undefined, { duration: -1, references: [clip(13.6)] })).toBe(30)
    expect(seedanceChargedSeconds(13, { duration: -1 })).toBe(13)
  })
})
