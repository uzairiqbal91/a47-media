import { describe, expect, it } from 'vitest'
import { normalizeVideoSubmission } from '@/lib/ai/normalize-video-submission'
import { calculateSeedance25ReservationCredits } from '@/lib/ai/seedance-2-5-pricing'
import { calculateVideoCreditCost, HIDDEN_VIDEO_MODEL_UNAVAILABLE, SEEDANCE_LAST_FRAME_NEEDS_FIRST_MESSAGE } from '@/lib/ai/ai-video-models'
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

  it('refuses a Seedance end picture without a start picture before charging (ENG-1331)', () => {
    const run = (roles: string[]) => normalize({
      prompt: 'A slow push in',
      model: 'seedance-2-5',
      options: { duration: 5, resolution: '720p', references: roles.map((role, i) => ({ type: 'image', url: OWN(`${i}.jpg`), role })) },
    })
    expect(run(['last_frame'])).toMatchObject({ ok: false, message: SEEDANCE_LAST_FRAME_NEEDS_FIRST_MESSAGE })
    expect(run(['first_frame', 'last_frame'])).toMatchObject({ ok: true })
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

  it('refuses a fractional quantity instead of charging for a video nobody gets (ENG-1533)', () => {
    const result = normalizeVideoSubmission({
      prompt: 'A city at night',
      model: 'wan3.0-t2v',
      options: { duration: 30, resolution: '1080P', quantity: 1.5, ratio: '16:9' },
    }, { pricingMode: 'manual' })
    expect(result).toEqual({ ok: false, code: 'invalid_quantity', message: 'Quantity must be a whole number' })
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

  it.each(['manual', 'auto_conservative'] as const)('holds the Seedance 2.5 clip cap, not the claimed length, in %s pricing (ENG-1193)', (pricingMode) => {
    const result = normalizeVideoSubmission({
      prompt: 'Animate the source clip',
      model: 'seedance-2-5',
      options: { references: [{ type: 'video', role: 'reference_video', url: OWN('reference.mp4'), durationSec: 2 }] },
    }, { pricingMode })

    expect(result).toMatchObject({ ok: true })
    if (result.ok) {
      expect(result.value.resolution).toBe('480p')
      expect(result.value.perVideoCost).toBe(
        calculateSeedance25ReservationCredits(5, 'with-reference-video', 30, '480p'),
      )
    }
  })

  it('refuses an extend that is not exactly one clip', () => {
    const extend = (references: unknown[]) => normalize({
      prompt: 'What happens next',
      model: 'seedance-2-5',
      options: { duration: 5, resolution: '720p', omniReferenceTaskType: 'extend', references },
    })
    expect(extend([])).toMatchObject({ ok: false, message: 'An extend needs exactly one video clip' })
    expect(extend([
      { type: 'video', role: 'reference_video', url: OWN('a.mp4'), durationSec: 8 },
      { type: 'video', role: 'reference_video', url: OWN('b.mp4'), durationSec: 8 },
    ])).toMatchObject({ ok: false, message: 'An extend needs exactly one video clip' })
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
      calculateSeedance25ReservationCredits(5, 'with-reference-video', 30, '720p'),
    )
  })

  it('sends a Seedance 2.5 edit at the clip\'s own length and shape, flagged for BytePlus (ENG-1155)', () => {
    const result = normalize({
      prompt: 'Edit @Video 1: swap the background',
      model: 'seedance-2-5',
      options: {
        duration: 5,
        resolution: '720p',
        ratio: '9:16',
        omniReferenceTaskType: 'edit',
        references: [{ type: 'video', role: 'reference_video', url: OWN('clip.mp4'), durationSec: 13.6 }],
      },
    })
    expect(result).toMatchObject({ ok: true, value: { duration: -1 } })
    if (!result.ok) return
    expect(result.value.providerOptions).toMatchObject({ ratio: 'adaptive', duration: -1, omni_reference_task_type: 'edit' })
    // -1 holds the 30 s output maximum and the clip at its 30 s cap (ENG-1193); both settle on real tokens.
    expect(result.value.perVideoCost).toBe(
      calculateSeedance25ReservationCredits(30, 'with-reference-video', 30, '720p'),
    )
  })

  it('takes a 4–30 s clip to edit, per BytePlus (ENG-1155)', () => {
    const edit = (durationSec: number) => normalize({
      prompt: 'Edit @Video 1: swap the background',
      model: 'seedance-2-5',
      options: { resolution: '720p', omniReferenceTaskType: 'edit', references: [{ type: 'video', role: 'reference_video', url: OWN('clip.mp4'), durationSec }] },
    })
    expect(edit(24)).toMatchObject({ ok: true })
    expect(edit(3)).toMatchObject({ ok: false, message: 'The clip to edit must be between 4 and 30 seconds' })
    expect(edit(31)).toMatchObject({ ok: false })
  })

  it('does not flag an edit on Seedance 2.0, which has no edit task', () => {
    const result = normalize({
      prompt: 'Edit @Video 1: swap the background',
      model: 'seedance-2-0',
      options: { duration: 5, resolution: '720p', omniReferenceTaskType: 'edit', references: [{ type: 'video', role: 'reference_video', url: OWN('clip.mp4'), durationSec: 8 }] },
    })
    expect(result.ok && result.value.providerOptions).not.toHaveProperty('omni_reference_task_type')
  })

  it('refuses an edit without exactly one clip (ENG-1155)', () => {
    const edit = (references: unknown[]) => normalize({
      prompt: 'Edit @Video 1: swap the background',
      model: 'seedance-2-5',
      options: { resolution: '720p', omniReferenceTaskType: 'edit', references },
    })
    expect(edit([{ type: 'image', role: 'reference_image', url: OWN('a.png') }])).toMatchObject({ ok: false })
    expect(edit([
      { type: 'video', role: 'reference_video', url: OWN('a.mp4'), durationSec: 5 },
      { type: 'video', role: 'reference_video', url: OWN('b.mp4'), durationSec: 5 },
    ])).toMatchObject({ ok: false })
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
    ['wan3.0-t2v', { ratio: '9:16' }, { ratio: '9:16' }],
    ['wan3.0-i2v', { imgUrl: OWN('frame.png') }, { imgUrl: OWN('frame.png') }],
    ['wan3.0-i2v', { imgUrl: OWN('start.png'), lastFrameUrl: OWN('end.png') }, { imgUrl: OWN('start.png'), lastFrameUrl: OWN('end.png') }],
    ['wan3.0-r2v', { media: [{ type: 'reference_image', url: OWN('reference.png'), name: 'reference.png' }] }, { media: [{ type: 'reference_image', url: OWN('reference.png'), name: 'reference.png' }] }],
    ['gemini-omni-flash', { firstFrameUrl: OWN('first.png'), referenceUrls: [OWN('reference.png')] }, { firstFrameUrl: OWN('first.png'), referenceUrls: [OWN('reference.png')] }],
    ['kling-3-0', {}, { generateAudio: false }],
    ['kling-3-0-omni', { referenceImageUrls: [OWN('reference.png')] }, { referenceImageUrls: [OWN('reference.png')] }],
    ['kling-3-0-motion', { motionImageUrl: OWN('appearance.png'), motionVideoUrl: OWN('motion.mp4'), characterOrientation: 'video' }, { motionControl: true, characterOrientation: 'video' }],
  ] as const)('normalizes %s provider options', (model, options, expectedOptions) => {
    const result = normalize({ prompt: 'A scene', model, options })
    expect(result).toMatchObject({ ok: true, value: { providerOptions: expect.objectContaining(expectedOptions) } })
  })

  // ENG-1743: Prime ignores a custom soundtrack, so Wan 3.0 never carries one.
  it.each([
    ['wan3.0-t2v', {}],
    ['wan3.0-i2v', { imgUrl: OWN('frame.png') }],
  ] as const)('drops a custom soundtrack on %s', (model, media) => {
    const result = normalize({ prompt: 'A scene', model, options: { ...media, audioUrl: OWN('audio.mp3') } })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.providerOptions).not.toHaveProperty('audioUrl')
    expect(result.value.referencedUploads).not.toContainEqual(expect.objectContaining({ type: 'audio' }))
  })

  it('checks a Wan 3.0 last frame as an upload of the caller', () => {
    const result = normalize({ prompt: 'A scene', model: 'wan3.0-i2v', options: { imgUrl: OWN('start.png'), lastFrameUrl: OWN('end.png') } })
    expect(result).toMatchObject({ ok: true, value: { referencedUploads: [
      { url: OWN('start.png'), type: 'image' },
      { url: OWN('end.png'), type: 'image' },
    ] } })
  })

  it.each([
    ['wan3.0-i2v', { lastFrameUrl: OWN('end.png') }, 'An image is required for Image-to-Video'],
    ['wan3.0-t2v', { lastFrameUrl: OWN('end.png') }, 'Last frame requires a first frame'],
    ['wan3.0-r2v', { media: [{ type: 'image', url: OWN('a.png'), name: 'a.png' }], lastFrameUrl: OWN('end.png') }, 'Last frame requires a first frame'],
    ['happyhorse-1.1-i2v', { imgUrl: OWN('start.png'), lastFrameUrl: OWN('end.png') }, 'This model does not support first + last frame'],
  ] as const)('rejects a last frame %s cannot send', (model, options, message) => {
    expect(normalize({ prompt: 'A scene', model, options })).toEqual({ ok: false, code: 'invalid_media', message })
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

  describe('MiniMax H3 Max (ENG-1135)', () => {
    const frameRef = (role: 'first_frame' | 'last_frame', name: string) => ({ type: 'image', role, url: OWN(name) })

    it('accepts a prompt-only H3 Max request and prices 768p at cost × 2.25', () => {
      expect(normalize({ prompt: 'A kitten', model: 'minimax-h3-max', options: { duration: 6 } })).toMatchObject({
        ok: true,
        value: {
          provider: 'minimax',
          resolution: '768p',
          perVideoCost: 117,
          providerOptions: { duration: 6, resolution: '768p', ratio: '16:9', promptExpansionMode: 'disabled', references: [] },
          referencedUploads: [],
        },
      })
    })

    it('prices each resolution at fal list × tax × 2.25, in cents (ENG-1390)', () => {
      expect(calculateVideoCreditCost('minimax-h3-max', 5, '480p')).toBe(61)
      expect(calculateVideoCreditCost('minimax-h3-max', 5, '768p')).toBe(98)
      expect(calculateVideoCreditCost('minimax-h3-max', 5, '1080p')).toBe(195)
      expect(calculateVideoCreditCost('minimax-h3-max-reference', 5, '1080P')).toBe(195)
    })

    it('carries first and last frames and reports them for the ownership check', () => {
      const result = normalize({
        prompt: 'Morph',
        model: 'minimax-h3-max',
        options: { references: [frameRef('first_frame', 'a.png'), frameRef('last_frame', 'b.png')] },
      })
      expect(result.ok && result.value.referencedUploads).toEqual([
        { url: OWN('a.png'), type: 'image' },
        { url: OWN('b.png'), type: 'image' },
      ])
    })

    it.each([
      ['a last frame with no first frame', { references: [frameRef('last_frame', 'b.png')] }],
      ['reference media on the frames block', { references: [{ type: 'image', role: 'reference_image', url: OWN('r.png') }] }],
    ])('rejects %s on H3 Max', (_name, options) => {
      expect(normalize({ prompt: 'x', model: 'minimax-h3-max', options })).toMatchObject({ ok: false, code: 'invalid_media' })
    })

    it('rejects an unsupported resolution', () => {
      expect(normalize({ prompt: 'x', model: 'minimax-h3-max', options: { resolution: '4k' } })).toMatchObject({ ok: false, code: 'invalid_resolution' })
    })

    it('requires at least one reference on the Reference block and allows frames beside references', () => {
      expect(normalize({ prompt: 'x', model: 'minimax-h3-max-reference', options: {} })).toMatchObject({ ok: false, code: 'invalid_media' })
      const result = normalize({
        prompt: 'Image 1 walks',
        model: 'minimax-h3-max-reference',
        options: {
          references: [
            { type: 'image', role: 'reference_image', url: OWN('r.png') },
            { type: 'video', role: 'reference_video', url: OWN('c.mp4'), durationSec: 4 },
            { type: 'audio', role: 'reference_audio', url: OWN('s.mp3') },
            frameRef('first_frame', 'a.png'),
          ],
        },
      })
      expect(result.ok).toBe(true)
    })

    it('applies the 9 image, 3 clip, 3 audio, 15 s and 12 file limits on the Reference block', () => {
      const images = (n: number) => Array.from({ length: n }, (_, i) => ({ type: 'image', role: 'reference_image', url: OWN(`i${i}.png`) }))
      const clip = (i: number, durationSec: number) => ({ type: 'video', role: 'reference_video', url: OWN(`c${i}.mp4`), durationSec })
      expect(normalize({ prompt: 'x', model: 'minimax-h3-max-reference', options: { references: images(10) } })).toMatchObject({ ok: false })
      expect(normalize({ prompt: 'x', model: 'minimax-h3-max-reference', options: { references: [clip(1, 10), clip(2, 6)] } })).toMatchObject({ ok: false })
      expect(normalize({ prompt: 'x', model: 'minimax-h3-max-reference', options: { references: [clip(1, 1)] } })).toMatchObject({ ok: false })
    })
  })
})
