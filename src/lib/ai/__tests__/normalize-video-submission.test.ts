import { describe, expect, it } from 'vitest'
import { normalizeVideoSubmission } from '@/lib/ai/normalize-video-submission'
import { calculateSeedance25ReservationCredits } from '@/lib/ai/seedance-2-5-pricing'
import { calculateVideoCreditCost, HIDDEN_VIDEO_MODEL_UNAVAILABLE } from '@/lib/ai/ai-video-models'
import { GENJUTSU_RESTYLE_STYLES } from '@/lib/ai/genjutsu-restyle-styles'

const OWN = (name: string) => `https://projectref.supabase.co/storage/v1/object/public/ai_videos/user-1/uploads/${name}`

function normalize(draft: Parameters<typeof normalizeVideoSubmission>[0]) {
  return normalizeVideoSubmission(draft, { pricingMode: 'manual' })
}

describe('normalizeVideoSubmission', () => {
  it('prices Kling with sound dearer than without, from the same flag the provider gets (ENG-1142)', () => {
    const run = (generateAudio: boolean) => normalize({
      prompt: 'A dancer on a rooftop',
      model: 'kling-3-0',
      options: { duration: 5, resolution: '720p', generateAudio },
    })
    const silent = run(false)
    const sound = run(true)
    expect(silent).toMatchObject({ ok: true, value: { perVideoCost: 103, providerOptions: expect.objectContaining({ generateAudio: false }) } })
    expect(sound).toMatchObject({ ok: true, value: { perVideoCost: 153, providerOptions: expect.objectContaining({ generateAudio: true }) } })
  })

  it('holds a Wan 3.0 R2V reference clip at its 15-second allowance on top of the new seconds (ENG-1142)', () => {
    const withClip = normalize({
      prompt: 'Follow the dancer',
      model: 'wan3.0-r2v',
      options: { duration: 5, resolution: '720P', media: [{ type: 'video', url: OWN('clip.mp4'), name: 'clip.mp4', durationSec: 4 }] },
    })
    const imageOnly = normalize({
      prompt: 'Follow the dancer',
      model: 'wan3.0-r2v',
      options: { duration: 5, resolution: '720P', media: [{ type: 'reference_image', url: OWN('a.png'), name: 'a.png' }] },
    })
    expect(withClip).toMatchObject({ ok: true, value: { perVideoCost: calculateVideoCreditCost('wan3.0-r2v', 5, '720P', 15) } })
    expect(imageOnly).toMatchObject({ ok: true, value: { perVideoCost: calculateVideoCreditCost('wan3.0-r2v', 5, '720P') } })
  })

  it('normalizes Seedance prompt-only requests and resolution casing', () => {
    expect(normalize({
      prompt: 'A quiet tracking shot',
      model: 'seedance-2-0',
      options: { duration: 5, resolution: '720P', ratio: '9:16', quantity: 1 },
    })).toEqual({
      ok: true,
      value: expect.objectContaining({
        prompt: 'A quiet tracking shot',
        model: 'seedance-2-0',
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

  it('forces a Seedance 2.5 preview to 480p draft pricing but keeps requested quantity', () => {
    const result = normalizeVideoSubmission({
      prompt: 'A bottle on a bathroom shelf',
      model: 'seedance-2-5',
      options: { duration: 5, resolution: '720p', quantity: 2, ratio: '9:16' },
    }, { pricingMode: 'manual', seedanceDraftPreview: true })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.resolution).toBe('480p')
    expect(result.value.quantity).toBe(2)
    expect(result.value.seedanceDraftRole).toBe('preview')
    expect(result.value.perVideoCost).toBe(calculateSeedance25ReservationCredits(5, 'without-reference-video', 0, '480p'))
    expect(result.value.totalCost).toBe(result.value.perVideoCost * 2)
    expect(result.value.providerOptions).not.toHaveProperty('draft')
  })

  it('prices a finished Seedance 2.5 clip at the chosen resolution and does not mark it as a draft', () => {
    for (const resolution of ['480p', '720p', '1080p'] as const) {
      const result = normalize({
        prompt: 'A bottle on a bathroom shelf',
        model: 'seedance-2-5',
        options: { duration: 5, resolution, quantity: 1, ratio: '9:16' },
      })
      expect(result.ok).toBe(true)
      if (!result.ok) return
      expect(result.value.resolution).toBe(resolution)
      expect(result.value.seedanceDraftRole).toBeUndefined()
      expect(result.value.perVideoCost).toBe(
        calculateSeedance25ReservationCredits(5, 'without-reference-video', 0, resolution),
      )
    }
  })

  it('defaults Seedance 2.5 draft preview quantity to 1 when omitted', () => {
    const result = normalizeVideoSubmission({
      prompt: 'A bottle on a bathroom shelf',
      model: 'seedance-2-5',
      options: { duration: 5, resolution: '720p', ratio: '9:16' },
    }, { pricingMode: 'manual', seedanceDraftPreview: true })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.quantity).toBe(1)
    expect(result.value.resolution).toBe('480p')
  })

  it('keeps a display file name on a Seedance reference and reduces a path to its last segment', () => {
    const result = normalize({
      prompt: 'Animate the portrait',
      model: 'seedance-2-0',
      options: {
        references: [{
          type: 'image',
          role: 'reference_image',
          url: OWN('face.jpg'),
          fileName: 'C:\\uploads\\face.jpg',
        }],
      },
    })

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.providerOptions).toEqual(expect.objectContaining({
      references: [{ type: 'image', role: 'reference_image', url: OWN('face.jpg'), fileName: 'face.jpg' }],
    }))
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

  it.each(['seedance-2-0'] as const)('keeps the full reference-video hold for Manual and Auto %s despite a two-second claim', model => {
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
      expect(result.value.resolution).toBe('480p')
      expect(result.value.perVideoCost).toBe(
        calculateSeedance25ReservationCredits(5, 'with-reference-video', referenceSeconds, '480p'),
      )
    }
  })

  it('accepts a 4–30s clip when the task is extend and forces adaptive', () => {
    const result = normalize({
      prompt: 'What happens next',
      model: 'seedance-2-5',
      options: {
        duration: 5,
        resolution: '720p',
        ratio: '9:16',
        omniReferenceTaskType: 'extend',
        references: [{ type: 'video', role: 'reference_video', url: OWN('clip.mp4'), durationSec: 12 }],
      },
    })
    expect(result).toMatchObject({ ok: true })
    if (!result.ok) return
    expect(result.value.providerOptions).toMatchObject({
      ratio: 'adaptive',
      duration: 5,
      omni_reference_task_type: 'extend',
    })
    expect(result.value.perVideoCost).toBe(
      calculateSeedance25ReservationCredits(5, 'with-reference-video', 12, '720p'),
    )
  })

  it('keeps Seedance 2.5 output duration up to 30s and still clamps 2.0 at 15s', () => {
    expect(normalize({
      prompt: 'A long tracking shot',
      model: 'seedance-2-5',
      options: { duration: 30, resolution: '720p', quantity: 1 },
    })).toMatchObject({ ok: true, value: { duration: 30 } })
    expect(normalize({
      prompt: 'A long tracking shot',
      model: 'seedance-2-0',
      options: { duration: 30, resolution: '720p', quantity: 1 },
    })).toMatchObject({ ok: true, value: { duration: 15 } })
  })

  it('holds smart duration at the model max (15s on 2.0, 30s on 2.5)', () => {
    const seedance20 = normalize({
      prompt: 'A tracking shot',
      model: 'seedance-2-0',
      options: { duration: -1, resolution: '720p', quantity: 1 },
    })
    const seedance25 = normalize({
      prompt: 'A tracking shot',
      model: 'seedance-2-5',
      options: { duration: -1, resolution: '720p', quantity: 1 },
    })
    expect(seedance20).toMatchObject({ ok: true, value: { duration: -1 } })
    expect(seedance25).toMatchObject({ ok: true, value: { duration: -1 } })
    if (seedance20.ok && seedance25.ok) {
      expect(seedance20.value.perVideoCost).toBe(calculateVideoCreditCost('seedance-2-0', 15, '720p'))
      expect(seedance25.value.perVideoCost).toBe(calculateSeedance25ReservationCredits(30, 'without-reference-video'))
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
    ['wan3.0-t2v', { audioUrl: OWN('audio.mp3') }, { audioUrl: OWN('audio.mp3') }],
    ['wan3.0-i2v', { imgUrl: OWN('frame.png') }, { imgUrl: OWN('frame.png') }],
    ['wan3.0-r2v', { media: [{ type: 'reference_image', url: OWN('reference.png'), name: 'reference.png' }] }, { media: [{ type: 'reference_image', url: OWN('reference.png'), name: 'reference.png' }] }],
    ['gemini-omni-flash', { firstFrameUrl: OWN('first.png'), referenceUrls: [OWN('reference.png')] }, { firstFrameUrl: OWN('first.png'), referenceUrls: [OWN('reference.png')] }],
    ['kling-3-0', {}, { generateAudio: false }],
    ['kling-3-0-omni', { referenceImageUrls: [OWN('reference.png')] }, { referenceImageUrls: [OWN('reference.png')] }],
    ['kling-3-0-motion', { motionImageUrl: OWN('appearance.png'), motionVideoUrl: OWN('motion.mp4'), characterOrientation: 'video' }, { motionControl: true, characterOrientation: 'video' }],
  ] as const)('normalizes %s provider options', (model, options, expectedOptions) => {
    const result = normalize({ prompt: 'A scene', model, options })
    expect(result).toMatchObject({ ok: true, value: { providerOptions: expect.objectContaining(expectedOptions) } })
  })

  it('refuses hidden models before media or pricing work', () => {
    expect(normalize({
      prompt: 'The presenter speaks to camera',
      model: 'wan2.7-i2v',
      options: { media: [
        { type: 'first_frame', url: OWN('presenter.png'), name: 'presenter.png' },
        { type: 'driving_audio', url: OWN('line.wav'), name: 'line.wav', durationSec: 4 },
      ] },
    })).toEqual({
      ok: false, code: 'model_hidden', message: HIDDEN_VIDEO_MODEL_UNAVAILABLE,
    })
  })

  it('rejects invalid model media and invalid resolution', () => {
    expect(normalize({ prompt: 'A scene', model: 'wan3.0-i2v', options: {} })).toEqual({
      ok: false, code: 'invalid_media', message: 'An image is required for Image-to-Video',
    })
    expect(normalize({ prompt: 'A scene', model: 'seedance-2-5', options: { resolution: '4k' } })).toEqual({
      ok: false, code: 'invalid_resolution', message: 'Resolution must be one of: 480p, 720p, 1080p',
    })
  })

  it('treats a blank Motion Control orientation as Follow video', () => {
    const result = normalize({
      prompt: 'Drive the character',
      model: 'kling-3-0-motion',
      options: { motionImageUrl: OWN('appearance.png'), motionVideoUrl: OWN('motion.mp4') },
    })
    expect(result).toMatchObject({
      ok: true,
      value: { duration: 30, providerOptions: expect.objectContaining({ characterOrientation: 'video' }) },
    })
  })

  it('rejects a Motion Control orientation that is neither video nor image', () => {
    expect(normalize({
      prompt: 'Drive the character',
      model: 'kling-3-0-motion',
      options: {
        motionImageUrl: OWN('appearance.png'),
        motionVideoUrl: OWN('motion.mp4'),
        characterOrientation: 'Yes',
      },
    })).toEqual({
      ok: false,
      code: 'invalid_media',
      message: 'Character orientation must be "video" or "image"',
    })
  })

  it('clamps quantity with the model-specific maximum', () => {
    expect(normalize({ prompt: 'A scene', model: 'seedance-2-0', options: { quantity: 99 } }))
      .toMatchObject({ ok: true, value: { quantity: 2 } })
  })

  it('stores a blank Genjutsu note as a dot and prices the clip, not a duration slider', () => {
    const result = normalize({
      prompt: '   ',
      model: 'genjutsu-restyle',
      options: {
        videoUrl: OWN('clip.mp4'),
        imageUrls: [],
        presetId: GENJUTSU_RESTYLE_STYLES[0].id,
        sourceDurationSec: 10.2,
        resolution: '720p',
      },
    })
    expect(result).toMatchObject({
      ok: true,
      value: {
        prompt: '.',
        provider: 'higgsfield',
        duration: 11,
        // ENG-1142: 11 billed seconds × 68.1¢ × 2.25, in cents.
        perVideoCost: 1686,
        providerOptions: expect.objectContaining({
          videoUrl: OWN('clip.mp4'),
          billedSeconds: 11,
          presetId: GENJUTSU_RESTYLE_STYLES[0].id,
        }),
      },
    })
    if (!result.ok) return
    expect(result.value.providerOptions.prompt).toBeUndefined()
  })
})
