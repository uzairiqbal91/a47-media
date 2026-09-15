import { describe, expect, it } from 'vitest'
import { normalizeVideoSubmission } from '@/lib/ai/normalize-video-submission'
import { calculateSeedance25ReservationCredits } from '@/lib/ai/seedance-2-5-pricing'

const OWN = (name: string) => `https://projectref.supabase.co/storage/v1/object/public/ai_videos/user-1/uploads/${name}`

function normalize(draft: Parameters<typeof normalizeVideoSubmission>[0]) {
  return normalizeVideoSubmission(draft, { pricingMode: 'manual' })
}

describe('normalizeVideoSubmission', () => {
  it('normalizes Seedance prompt-only requests and resolution casing', () => {
    expect(normalize({
      prompt: 'A quiet tracking shot',
      model: 'seedance-2-0-mini',
      options: { duration: 5, resolution: '720P', ratio: '9:16', quantity: 1 },
    })).toEqual({
      ok: true,
      value: expect.objectContaining({
        prompt: 'A quiet tracking shot',
        model: 'seedance-2-0-mini',
        provider: 'byteplus',
        duration: 5,
        resolution: '720p',
        quantity: 1,
        providerOptions: {
          ratio: '9:16', duration: 5, resolution: '720p', generate_audio: true,
          watermark: false, references: [],
        },
        referencedUploads: [],
        totalCost: expect.any(Number),
      }),
    })
  })

  it('normalizes Seedance references and keeps runtime metadata out of stored options', () => {
    const result = normalize({
      prompt: 'Animate the source clip',
      model: 'seedance-2-5',
      options: {
        references: [{ type: 'video', role: 'reference_video', url: OWN('reference.mp4'), durationSec: 8 }],
      },
    })

    expect(result).toEqual({
      ok: true,
      value: expect.objectContaining({
        seedance25Tier: 'with-reference-video',
        referencedUploads: [{ type: 'video', url: OWN('reference.mp4'), durationSec: 8 }],
        providerOptions: expect.objectContaining({ references: [{ type: 'video', role: 'reference_video', url: OWN('reference.mp4'), durationSec: 8 }] }),
      }),
    })
    if (result.ok) {
      expect(result.value.providerOptions).not.toHaveProperty('callbackUrl')
      expect(result.value.providerOptions).not.toHaveProperty('safetyIdentifier')
    }
  })

  it.each(['seedance-2-0', 'seedance-2-0-fast', 'seedance-2-0-mini'] as const)('keeps the full reference-video hold for Manual and Auto %s despite a two-second claim', model => {
    const draft = {
      prompt: 'Animate the source clip',
      model,
      options: { references: [{ type: 'video', role: 'reference_video', url: OWN('reference.mp4'), durationSec: 2 }] },
    }
    const manual = normalizeVideoSubmission(draft, { pricingMode: 'manual' })
    const conservative = normalizeVideoSubmission(draft, { pricingMode: 'auto_conservative' })
    const fullReference = normalize({ ...draft, options: {
      references: [{ type: 'video', role: 'reference_video', url: OWN('reference.mp4'), durationSec: 15 }],
    } })

    expect(manual).toMatchObject({ ok: true })
    expect(conservative).toMatchObject({ ok: true })
    expect(fullReference).toMatchObject({ ok: true })
    if (manual.ok && conservative.ok && fullReference.ok) {
      expect(manual.value.perVideoCost).toBe(fullReference.value.perVideoCost)
      expect(manual.value.perVideoCost).toBe(conservative.value.perVideoCost)
    }
  })

  it.each([['manual', 2], ['auto_conservative', 15]] as const)('preserves the separate Seedance 2.5 %s reservation', (pricingMode, referenceSeconds) => {
    const result = normalizeVideoSubmission({
      prompt: 'Animate the source clip',
      model: 'seedance-2-5',
      options: { references: [{ type: 'video', role: 'reference_video', url: OWN('reference.mp4'), durationSec: 2 }] },
    }, { pricingMode })

    expect(result).toMatchObject({ ok: true })
    if (result.ok) {
      expect(result.value.perVideoCost).toBe(
        calculateSeedance25ReservationCredits(5, 'with-reference-video', referenceSeconds),
      )
    }
  })

  it('returns a validation result for a malformed model id instead of throwing', () => {
    expect(() => normalizeVideoSubmission({
      prompt: 'A scene',
      model: 'not-a-real-model' as never,
      options: {},
    }, { pricingMode: 'manual' })).not.toThrow()
    expect(normalizeVideoSubmission({
      prompt: 'A scene',
      model: 'not-a-real-model' as never,
      options: {},
    }, { pricingMode: 'manual' })).toEqual({
      ok: false, code: 'invalid_model', message: 'Invalid model',
    })
  })

  it.each([
    ['wan2.7-t2v', { audioUrl: OWN('audio.mp3') }, { audioUrl: OWN('audio.mp3') }],
    ['wan2.7-i2v', { imgUrl: OWN('frame.png') }, { media: [{ type: 'first_frame', url: OWN('frame.png'), name: 'input.jpg' }] }],
    ['wan2.7-r2v', { media: [{ type: 'reference_image', url: OWN('reference.png'), name: 'reference.png' }] }, { media: [{ type: 'reference_image', url: OWN('reference.png'), name: 'reference.png' }] }],
    ['gemini-omni-flash', { firstFrameUrl: OWN('first.png'), referenceUrls: [OWN('reference.png')] }, { firstFrameUrl: OWN('first.png'), referenceUrls: [OWN('reference.png')] }],
    ['kling-3-0', {}, { generateAudio: false }],
    ['kling-3-0-omni', { referenceImageUrls: [OWN('reference.png')] }, { referenceImageUrls: [OWN('reference.png')] }],
    ['kling-3-0-motion', { motionImageUrl: OWN('appearance.png'), motionVideoUrl: OWN('motion.mp4'), characterOrientation: 'video' }, { motionControl: true, characterOrientation: 'video' }],
  ] as const)('normalizes %s provider options', (model, options, expectedOptions) => {
    const result = normalize({ prompt: 'A scene', model, options })
    expect(result).toMatchObject({ ok: true, value: { providerOptions: expect.objectContaining(expectedOptions) } })
  })

  it('puts I2V driving audio in media rather than input audio URL', () => {
    const result = normalize({
      prompt: 'The presenter speaks to camera',
      model: 'wan2.7-i2v',
      options: { media: [
        { type: 'first_frame', url: OWN('presenter.png'), name: 'presenter.png' },
        { type: 'driving_audio', url: OWN('line.wav'), name: 'line.wav', durationSec: 4 },
      ] },
    })

    expect(result).toMatchObject({ ok: true, value: {
      providerOptions: { media: expect.arrayContaining([expect.objectContaining({ type: 'driving_audio' })]) },
    } })
    if (result.ok) expect(result.value.providerOptions).not.toHaveProperty('audioUrl')
  })

  it('rejects invalid model media and invalid resolution', () => {
    expect(normalize({ prompt: 'A scene', model: 'wan2.7-i2v', options: {} })).toEqual({
      ok: false, code: 'invalid_media', message: 'An image is required for Image-to-Video',
    })
    expect(normalize({ prompt: 'A scene', model: 'seedance-2-0-mini', options: { resolution: '1080p' } })).toEqual({
      ok: false, code: 'invalid_resolution', message: 'Resolution must be one of: 720p',
    })
  })

  it('clamps quantity with the model-specific maximum', () => {
    expect(normalize({ prompt: 'A scene', model: 'seedance-2-0-mini', options: { quantity: 99 } }))
      .toMatchObject({ ok: true, value: { quantity: 2 } })
  })
})
