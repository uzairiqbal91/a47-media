import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import {
  GROK_IMAGINE_20,
  KLING_30,
  SEEDANCE_25,
  buildSubmission,
  catalogueModel,
  defaultOptions,
  enhanceRelevantOptions,
  normalizeOptions,
  previewUsd,
  seedanceUsd,
  shapeFollowsStartFrame,
  nearestSeedanceAspect,
  withTaskOpening,
  GROK_VIDEO_15,
  FEATURED_MODELS,
  KLING_30_MOTION,
  motionSecondsLimit,
  motionClipRefusal,
  klingPerSecond,
  outputMustBeSilent,
  KLING_VIDEO_REFERENCE_ENDPOINT,
  jobEtaSeconds,
} from '../models'

const noInputs = { startUrl: null, endUrl: null, referenceUrls: [], referenceVideoUrls: [], referenceAudioUrls: [], sourceUrl: null, sourceTask: null }


// The Kling prices below are Higgsfield's until 1 October 2026 (klingPerSecond).
beforeAll(() => vi.setSystemTime(new Date('2026-09-26T12:00:00Z')))
afterAll(() => vi.useRealTimers())

describe('normalizeOptions', () => {
  it('fills defaults and drops unknown keys', () => {
    const { options, error } = normalizeOptions(SEEDANCE_25, { resolution: '480p', bogus: 1 })
    expect(error).toBeNull()
    expect(options).toEqual({ ...defaultOptions(SEEDANCE_25), resolution: '480p' })
  })

  it('refuses a choice the model does not offer — 1080p is not a Seedance 2.5 option', () => {
    const { error } = normalizeOptions(SEEDANCE_25, { resolution: '1080p' })
    expect(error).toMatch(/Quality must be one of 480p, 720p/)
  })

  it('refuses a duration outside the model range', () => {
    expect(normalizeOptions(KLING_30, { duration: 20 }).error).toMatch(/between 3 and 15/)
    expect(normalizeOptions(SEEDANCE_25, { duration: 31 }).error).toMatch(/between 4 and 30/)
  })
})

describe('buildSubmission', () => {
  it('routes Seedance to image-to-video when a start frame is attached and never sends aspect_ratio there', () => {
    const r = buildSubmission(SEEDANCE_25, 'a cat', defaultOptions(SEEDANCE_25), { ...noInputs, startUrl: 'https://x/a.jpg', endUrl: 'https://x/b.jpg' })
    expect(r.submission?.endpoint).toBe('bytedance/seedance-2.5/image-to-video')
    expect(r.submission?.body).toMatchObject({ image_url: 'https://x/a.jpg', end_image_url: 'https://x/b.jpg', generate_audio: true })
    expect(r.submission?.body).not.toHaveProperty('aspect_ratio')
  })

  it('sends Seedance references (pictures, video and sound clips) to reference-to-video, with the chosen shape (ENG-831)', () => {
    const r = buildSubmission(SEEDANCE_25, 'the dancer from @Image 1 moves like @Video 1', defaultOptions(SEEDANCE_25), {
      ...noInputs,
      referenceUrls: ['https://x/1.jpg'],
      referenceVideoUrls: ['https://x/1.mp4'],
      referenceAudioUrls: ['https://x/1.wav'],
    })
    expect(r.submission?.endpoint).toBe('bytedance/seedance-2.5/reference-to-video')
    expect(r.submission?.body).toMatchObject({ image_urls: ['https://x/1.jpg'], video_urls: ['https://x/1.mp4'], audio_urls: ['https://x/1.wav'], aspect_ratio: '16:9' })
    expect(r.submission?.body).not.toHaveProperty('image_url')

    const soundOnly = buildSubmission(SEEDANCE_25, 'a drummer keeps time to @Audio 1', defaultOptions(SEEDANCE_25), { ...noInputs, referenceAudioUrls: ['https://x/1.wav'] })
    expect(soundOnly.submission?.body).toMatchObject({ audio_urls: ['https://x/1.wav'] })
    expect(soundOnly.submission?.body).not.toHaveProperty('image_urls')
  })

  it('edits a video on video-edit, keeping its length and shape, with pictures as references (ENG-832)', () => {
    const r = buildSubmission(SEEDANCE_25, 'Replace the red car in @Video 1 with @Image 1', defaultOptions(SEEDANCE_25), {
      ...noInputs,
      sourceUrl: 'https://x/src.mp4',
      sourceTask: 'edit',
      referenceUrls: ['https://x/car.jpg'],
    })
    expect(r.submission?.endpoint).toBe('bytedance/seedance-2.5/video-edit')
    expect(r.submission?.body).toMatchObject({ prompt: 'Edit @Video 1: Replace the red car in @Video 1 with @Image 1', video_url: 'https://x/src.mp4', image_urls: ['https://x/car.jpg'] })
    expect(r.submission?.body).not.toHaveProperty('duration')
    expect(r.submission?.body).not.toHaveProperty('aspect_ratio')
  })

  it('extends a video on video-extend by the chosen length, and says "Extend" when the prompt does not', () => {
    const r = buildSubmission(SEEDANCE_25, 'the dancer spins and bows', { ...defaultOptions(SEEDANCE_25), duration: 8 }, { ...noInputs, sourceUrl: 'https://x/src.mp4', sourceTask: 'extend' })
    expect(r.submission?.endpoint).toBe('bytedance/seedance-2.5/video-extend')
    expect(r.submission?.body).toMatchObject({ prompt: 'Extend @Video 1: the dancer spins and bows', duration: 8, video_url: 'https://x/src.mp4' })
    const edit = buildSubmission(SEEDANCE_25, 'make it night', defaultOptions(SEEDANCE_25), { ...noInputs, sourceUrl: 'https://x/src.mp4', sourceTask: 'edit' })
    expect(edit.submission?.body).toMatchObject({ prompt: 'Edit @Video 1: make it night' })
  })

  it('refuses to send a clip to a model that cannot take one, rather than dropping it from a paid job', () => {
    const grok = buildSubmission(GROK_IMAGINE_20, 'a dog', defaultOptions(GROK_IMAGINE_20), { ...noInputs, referenceVideoUrls: ['https://x/1.mp4'] })
    expect(grok).toEqual({ submission: null, error: 'Grok Imagine 2.0 does not take video clips.' })
    const sound = buildSubmission(KLING_30, 'a dog', defaultOptions(KLING_30), { ...noInputs, referenceAudioUrls: ['https://x/1.wav'] })
    expect(sound).toEqual({ submission: null, error: 'Kling 3.0 does not take sound clips.' })
    const twoClips = buildSubmission(KLING_30, 'a dog', defaultOptions(KLING_30), { ...noInputs, referenceVideoUrls: ['https://x/1.mp4', 'https://x/2.mp4'] })
    expect(twoClips).toEqual({ submission: null, error: 'Kling 3.0 takes up to 1 video clip.' })
    const edit = buildSubmission(KLING_30, 'a dog', defaultOptions(KLING_30), { ...noInputs, sourceUrl: 'https://x/src.mp4', sourceTask: 'edit' })
    expect(edit).toEqual({ submission: null, error: 'Kling 3.0 does not edit or extend videos.' })
  })

  it('opens every edit and extension with its task, the same way every time (ENG-832)', () => {
    expect(withTaskOpening('The car continues down the road; change the sky to night', 'edit')).toBe('Edit @Video 1: The car continues down the road; change the sky to night')
    expect(withTaskOpening('Extend @Video 1: she bows', 'extend')).toBe('Extend @Video 1: she bows')
    expect(withTaskOpening('  edit the sky to dusk', 'edit')).toBe('  edit the sky to dusk')
  })

  it('routes Kling through std by default, pro on the switch, and O3 for references', () => {
    const std = buildSubmission(KLING_30, 'a dog', defaultOptions(KLING_30), noInputs)
    expect(std.submission?.endpoint).toBe('kling-video/v3.0/std/text-to-video')
    expect(std.submission?.body).toMatchObject({ sound: 'on', duration: 5, aspect_ratio: '16:9' })

    const pro = buildSubmission(KLING_30, 'a dog', { ...defaultOptions(KLING_30), pro: true }, { ...noInputs, startUrl: 'https://x/a.jpg' })
    expect(pro.submission?.endpoint).toBe('kling-video/v3.0/pro/image-to-video')

    const refs = buildSubmission(KLING_30, 'a dog', defaultOptions(KLING_30), { ...noInputs, referenceUrls: ['https://x/1.jpg'] })
    expect(refs.submission?.endpoint).toBe('kling-video/o3/image-reference')
    expect(refs.submission?.body).toMatchObject({ image_urls: ['https://x/1.jpg'], mode: 'std' })
    // The Pro switch reaches O3 too (it once went to O3's default, std, whatever the switch said).
    const proRefs = buildSubmission(KLING_30, 'a dog', { ...defaultOptions(KLING_30), pro: true }, { ...noInputs, referenceUrls: ['https://x/1.jpg'] })
    expect(proRefs.submission?.body).toMatchObject({ mode: 'pro' })
  })

  it('sends Kling an end picture on 3.0’s own image-to-video (ENG-833)', () => {
    const r = buildSubmission(KLING_30, 'the door opens', defaultOptions(KLING_30), { ...noInputs, startUrl: 'https://x/a.jpg', endUrl: 'https://x/b.jpg' })
    expect(r.submission?.endpoint).toBe('kling-video/v3.0/std/image-to-video')
    expect(r.submission?.body).toEqual({ prompt: 'the door opens', duration: 5, sound: 'on', image_url: 'https://x/a.jpg', last_image_url: 'https://x/b.jpg' })
  })

  it('sends a Kling video clip to O3 video reference: one clip, up to four pictures, up to 10 s, the tier always named (ENG-833)', () => {
    const clip = { ...noInputs, referenceVideoUrls: ['https://x/1.mp4'], referenceUrls: ['https://x/p.jpg'] }
    const r = buildSubmission(KLING_30, 'the next shot', { ...defaultOptions(KLING_30), duration: 8, aspect_ratio: '9:16' }, clip)
    expect(r.submission?.endpoint).toBe('kling-video/o3/video-reference')
    // No sound setting: Kling makes no new sound beside a reference video (the clip's own can carry
    // over). Higgsfield's default tier is pro.
    expect(r.submission?.body).toEqual({ prompt: 'the next shot', video_urls: ['https://x/1.mp4'], image_urls: ['https://x/p.jpg'], duration: 8, aspect_ratio: '9:16', mode: 'std' })

    const fivePictures = { ...clip, referenceUrls: Array.from({ length: 5 }, (_, i) => `https://x/${i}.jpg`) }
    expect(buildSubmission(KLING_30, 'x', defaultOptions(KLING_30), fivePictures)).toEqual({ submission: null, error: 'Kling takes up to 4 pictures beside a video clip.' })
    expect(buildSubmission(KLING_30, 'x', { ...defaultOptions(KLING_30), duration: 12 }, clip)).toEqual({ submission: null, error: 'With a video clip, Kling makes up to 10 s.' })
  })

  it('sends Grok references as image_urls and caps them at 10', () => {
    const urls = Array.from({ length: 12 }, (_, i) => `https://x/${i}.jpg`)
    const r = buildSubmission(GROK_IMAGINE_20, 'sketch it', defaultOptions(GROK_IMAGINE_20), { ...noInputs, referenceUrls: urls })
    expect((r.submission?.body.image_urls as string[]).length).toBe(10)
  })

  it('refuses an empty prompt — an empty Kling body queued a real job during verification', () => {
    expect(buildSubmission(KLING_30, '   ', defaultOptions(KLING_30), noInputs).error).toMatch(/Write what you want/)
  })

  it('passes a catalogue model straight through with its slug as the endpoint', () => {
    const m = catalogueModel('vendor/model/text-to-video', 'Vendor', 'video', ['text2video'])
    const r = buildSubmission(m, 'hello', defaultOptions(m), noInputs)
    expect(r.submission?.endpoint).toBe('vendor/model/text-to-video')
  })
})

describe('pricing', () => {
  it('prices Seedance from the published token formula', () => {
    // 5 s at 854x480: ceil(5*854*480*24/1024) = 48038 tokens → $1.03
    expect(seedanceUsd({ resolution: '480p', aspect_ratio: '16:9', duration: 5 })).toBe(1.03)
    // 5 s at 1280x720: 108000 tokens → $2.31
    expect(seedanceUsd({ resolution: '720p', aspect_ratio: '16:9', duration: 5 })).toBe(2.31)
    // ENG-831: reference video is billed as input seconds at 0.6x, and Higgsfield uses at most 30 s of it.
    expect(seedanceUsd({ resolution: '720p', aspect_ratio: '16:9', duration: 5 }, 5)).toBe(2.77)
    expect(seedanceUsd({ resolution: '720p', aspect_ratio: '16:9', duration: 5 }, 40)).toBe(9.71)
    expect(previewUsd(SEEDANCE_25, { resolution: '720p', aspect_ratio: '16:9', duration: 5 }, [], { referenceVideoSeconds: 5 })).toBe(2.77)
    // ENG-832: an edit bills the video twice over (in and out) in its own shape; an extension, in + added.
    const options = { resolution: '720p', aspect_ratio: '9:16', duration: 5 }
    expect(previewUsd(SEEDANCE_25, options, [], { source: { task: 'edit', seconds: 6, width: 1280, height: 720 } })).toBe(3.33)
    expect(previewUsd(SEEDANCE_25, options, [], { source: { task: 'extend', seconds: 6, width: 1280, height: 720 } })).toBe(3.05)
  })

  it('previews Kling and Grok at the measured per-unit rates', () => {
    // Higgsfield's estimate, 2026-09-26: $0.347 std, $0.462 pro, $0.231 std without sound, 5 s.
    expect(previewUsd(KLING_30, defaultOptions(KLING_30), [])).toBe(0.35)
    expect(previewUsd(KLING_30, { ...defaultOptions(KLING_30), pro: true }, [])).toBe(0.46)
    expect(previewUsd(KLING_30, { ...defaultOptions(KLING_30), sound: 'off' }, [])).toBe(0.23)
    // O3 image reference $0.308; O3 video reference $0.693 for 10 s, whatever the clip's own length.
    expect(previewUsd(KLING_30, defaultOptions(KLING_30), [{ assetId: 'a', role: 'reference' }])).toBe(0.31)
    expect(previewUsd(KLING_30, { ...defaultOptions(KLING_30), duration: 10 }, [{ assetId: 'a', role: 'reference' }], { referenceVideos: 1, referenceVideoSeconds: 4 })).toBe(0.69)
    // The rate follows the clip being sent, not its measured seconds (an unmeasured clip still sets it).
    expect(previewUsd(KLING_30, { ...defaultOptions(KLING_30), sound: 'off' }, [{ assetId: 'a', role: 'reference' }], { referenceVideos: 1 })).toBe(0.35)
    expect(previewUsd(GROK_IMAGINE_20, defaultOptions(GROK_IMAGINE_20), [])).toBe(0.06)
    expect(previewUsd(GROK_IMAGINE_20, { ...defaultOptions(GROK_IMAGINE_20), resolution: '2k' }, [{ assetId: 'a', role: 'reference' }])).toBe(0.1)
  })
})

describe('enhanceRelevantOptions (ENG-829)', () => {
  it('keeps only the settings an enhanced prompt is written for', () => {
    expect(enhanceRelevantOptions(KLING_30, { aspect_ratio: '16:9', duration: 5, sound: 'on', pro: true }, [])).toEqual({ aspect_ratio: '16:9', duration: 5, sound: 'on' })
    // Beside a reference video Kling makes no new sound, whatever the setting (ENG-833).
    expect(enhanceRelevantOptions(KLING_30, { aspect_ratio: '16:9', duration: 5, sound: 'on' }, [{ role: 'reference', kind: 'video' }])).toEqual({ aspect_ratio: '16:9', duration: 5, sound: 'off' })
    // …and Enhance writes for the 10 s it will make, even when asked for more.
    expect(enhanceRelevantOptions(KLING_30, { duration: 15, sound: 'on' }, [{ role: 'reference', kind: 'video' }])).toEqual({ duration: 10, sound: 'off' })
    expect(enhanceRelevantOptions(SEEDANCE_25, { aspect_ratio: '9:16', duration: 8, resolution: '720p', generate_audio: false }, [])).toEqual({ aspect_ratio: '9:16', duration: 8, generate_audio: false })
  })

  it('drops the shape when a start picture sets it', () => {
    expect(enhanceRelevantOptions(SEEDANCE_25, { aspect_ratio: '9:16', duration: 8 }, [{ role: 'start' }])).toEqual({ duration: 8 })
    expect(shapeFollowsStartFrame(GROK_IMAGINE_20, [{ role: 'start' }])).toBe(false)
  })
})

describe('nearestSeedanceAspect (ENG-832)', () => {
  it('finds the Seedance shape a video already has', () => {
    expect(nearestSeedanceAspect(1080, 1920)).toBe('9:16')
    expect(nearestSeedanceAspect(1280, 720)).toBe('16:9')
    expect(nearestSeedanceAspect(1000, 1000)).toBe('1:1')
    expect(nearestSeedanceAspect(null, null)).toBe('16:9')
  })
})

describe('Grok Imagine Video (ENG-834)', () => {
  const none = { startUrl: null, endUrl: null, referenceUrls: [], referenceVideoUrls: [], referenceAudioUrls: [], sourceUrl: null, sourceTask: null }
  const opts = defaultOptions(GROK_VIDEO_15)

  it('stays behind the first video model, which the composer opens on', () => {
    expect(FEATURED_MODELS[0]).toBe(SEEDANCE_25)
    expect(FEATURED_MODELS.find((m) => m.kind === 'video')).toBe(SEEDANCE_25)
    expect(FEATURED_MODELS).toContain(GROK_VIDEO_15)
  })

  it('sends text in the chosen shape, a start picture in its own shape, and references in the chosen shape', () => {
    const text = buildSubmission(GROK_VIDEO_15, 'waves', opts, none)
    expect(text.submission).toEqual({ endpoint: 'xai/grok-imagine-video/v1.5/reference-to-video', body: { prompt: 'waves', duration: 5, resolution: '480p', aspect_ratio: '16:9' } })
    const start = buildSubmission(GROK_VIDEO_15, 'waves', opts, { ...none, startUrl: 'https://x/s.jpg' })
    expect(start.submission?.body).toEqual({ prompt: 'waves', duration: 5, resolution: '480p', image_url: 'https://x/s.jpg' })
    const refs = buildSubmission(GROK_VIDEO_15, 'waves', { ...opts, aspect_ratio: '9:16', resolution: '480p' }, { ...none, referenceUrls: ['https://x/1.jpg'] })
    expect(refs.submission?.body).toEqual({ prompt: 'waves', duration: 5, resolution: '480p', aspect_ratio: '9:16', image_urls: ['https://x/1.jpg'] })
  })

  it('refuses what Higgsfield would refuse, rather than trimming a paid job', () => {
    const eight = { ...none, referenceUrls: Array.from({ length: 8 }, (_, i) => `https://x/${i}.jpg`) }
    expect(buildSubmission(GROK_VIDEO_15, 'x', opts, eight)).toEqual({ submission: null, error: 'Grok Imagine Video takes up to 7 reference pictures.' })
    expect(buildSubmission(GROK_VIDEO_15, 'x', opts, { ...none, startUrl: 'https://x/s.jpg', referenceUrls: ['https://x/1.jpg'] })).toEqual({ submission: null, error: 'Grok Imagine Video takes a start picture or references, not both.' })
    expect(buildSubmission(GROK_VIDEO_15, 'x', opts, { ...none, referenceVideoUrls: ['https://x/v.mp4'] })).toEqual({ submission: null, error: 'Grok Imagine Video does not take video clips.' })
    // A sound clip failed every staging job (2026-09-26): it is refused, never sent, and never dropped
    // either, even if the model's limits were raised again.
    expect(buildSubmission(GROK_VIDEO_15, 'x', opts, { ...none, referenceUrls: ['https://x/1.jpg'], referenceAudioUrls: ['https://x/a.wav'] })).toEqual({ submission: null, error: 'Grok Imagine Video does not take sound clips.' })
    const oneSound = { ...GROK_VIDEO_15, supports: { ...GROK_VIDEO_15.supports, audioReferences: 1 } }
    expect(buildSubmission(oneSound, 'x', opts, { ...none, referenceAudioUrls: ['https://x/a.wav'] }).error).toBe('Grok Imagine Video does not take sound clips.')
    expect(buildSubmission(oneSound, 'x', opts, { ...none, referenceAudioUrls: ['https://x/a.wav', 'https://x/b.wav'] }).error).toBe('Grok Imagine Video takes up to 1 sound clip.')
    // It takes no end picture: one is refused, never dropped.
    expect(buildSubmission(GROK_VIDEO_15, 'x', opts, { ...none, startUrl: 'https://x/s.jpg', endUrl: 'https://x/e.jpg' })).toEqual({ submission: null, error: 'Grok Imagine Video takes no end picture.' })
    expect(normalizeOptions(GROK_VIDEO_15, { resolution: '1080p' }).error).toMatch(/Quality must be one of 480p, 720p/)
  })

  it('prices by the second and resolution, a cent a reference picture, the sound free', () => {
    // Higgsfield's estimate, 2026-09-26: $0.40 (480p) and $0.70 (720p) for 5 s; $0.71 with one picture.
    // The composer opens on 480p, the cheaper rate.
    expect(previewUsd(GROK_VIDEO_15, opts, [])).toBe(0.4)
    expect(previewUsd(GROK_VIDEO_15, { ...opts, resolution: '720p' }, [])).toBe(0.7)
    expect(previewUsd(GROK_VIDEO_15, { ...opts, resolution: '720p', duration: 10 }, [])).toBe(1.4)
    expect(previewUsd(GROK_VIDEO_15, { ...opts, resolution: '720p' }, [{ assetId: 'a', role: 'reference' }, { assetId: 'b', role: 'reference' }], { referencePictures: 1 })).toBe(0.71)
    // A start picture costs the same cent ($0.71 with image_url in the estimate).
    expect(previewUsd(GROK_VIDEO_15, { ...opts, resolution: '720p' }, [{ assetId: 's', role: 'start' }])).toBe(0.71)
  })

  it('takes the start picture’s shape, which the shape setting then does not change', () => {
    // A capability each model declares, not a list of ids.
    for (const model of FEATURED_MODELS) expect(shapeFollowsStartFrame(model, [{ role: 'start' }])).toBe(!!model.supports.startFrameSetsShape)
    expect([SEEDANCE_25, KLING_30, GROK_VIDEO_15].every((m) => m.supports.startFrameSetsShape)).toBe(true)
    expect(shapeFollowsStartFrame(GROK_VIDEO_15, [{ role: 'start' }])).toBe(true)
    expect(shapeFollowsStartFrame(GROK_VIDEO_15, [{ role: 'reference' }])).toBe(false)
  })
})

describe('Kling Motion Control (ENG-834)', () => {
  const none = { startUrl: null, endUrl: null, referenceUrls: [], referenceVideoUrls: [], referenceAudioUrls: [], sourceUrl: null, sourceTask: null }
  const both = { ...none, startUrl: 'https://x/person.jpg', referenceVideoUrls: ['https://x/moves.mp4'] }
  const opts = defaultOptions(KLING_30_MOTION)

  it('sends the person and the motion video, with no length (the video sets it)', () => {
    const r = buildSubmission(KLING_30_MOTION, 'in a red dress on a rooftop', opts, both)
    expect(r.submission).toEqual({
      endpoint: 'kling-video/v3/motion-control/std',
      body: { prompt: 'in a red dress on a rooftop', image_url: 'https://x/person.jpg', video_url: 'https://x/moves.mp4', character_orientation: 'video', keep_original_sound: 'yes' },
    })
    const pro = buildSubmission(KLING_30_MOTION, 'x', { ...opts, pro: true, character_orientation: 'image', keep_original_sound: 'no' }, both)
    expect(pro.submission?.endpoint).toBe('kling-video/v3/motion-control/pro')
    expect(pro.submission?.body).toMatchObject({ character_orientation: 'image', keep_original_sound: 'no' })
  })

  it('refuses a job missing the person or the video, before anything is sent', () => {
    const error = 'Kling Motion Control needs a picture of the person and a video of the movement.'
    expect(buildSubmission(KLING_30_MOTION, 'x', opts, none)).toEqual({ submission: null, error })
    expect(buildSubmission(KLING_30_MOTION, 'x', opts, { ...none, startUrl: 'https://x/p.jpg' })).toEqual({ submission: null, error })
    expect(buildSubmission(KLING_30_MOTION, 'x', opts, { ...none, referenceVideoUrls: ['https://x/m.mp4'] })).toEqual({ submission: null, error })
  })

  it('takes up to 30 s of video, or 10 s facing like the picture, and says so plainly', () => {
    expect(motionSecondsLimit(KLING_30_MOTION, opts)).toBe(30)
    expect(motionSecondsLimit(KLING_30_MOTION, { ...opts, character_orientation: 'image' })).toBe(10)
    expect(motionSecondsLimit(KLING_30, defaultOptions(KLING_30))).toBeNull()
    const facing = { ...opts, character_orientation: 'image' }
    expect(motionClipRefusal(KLING_30_MOTION, facing, 10.04)).toBeNull()
    expect(motionClipRefusal(KLING_30_MOTION, facing, 10.3)).toBe('Facing like the picture, Kling Motion Control takes up to 10 s of video, and this one is 10.3 s. Pick “Like the video”, or a shorter clip.')
    expect(motionClipRefusal(KLING_30_MOTION, opts, 20)).toBeNull()
    expect(motionClipRefusal(KLING_30, facing, 20)).toBeNull()
  })

  it('refuses anything beyond the person and the motion video, never dropping it', () => {
    const error = 'Kling Motion Control takes the person’s picture and the motion video only.'
    expect(buildSubmission(KLING_30_MOTION, 'x', opts, { ...both, referenceUrls: ['https://x/p2.jpg'] })).toEqual({ submission: null, error })
    expect(buildSubmission(KLING_30_MOTION, 'x', opts, { ...both, endUrl: 'https://x/e.jpg' })).toEqual({ submission: null, error })
  })

  it('shows a working price from the video’s length at Kling 3.0’s rate, since Higgsfield gives none ahead', () => {
    const inputs = [{ assetId: 'p', role: 'start' as const }, { assetId: 'v', role: 'reference' as const }]
    // A 5 s video measures 5.04 s: that is 5 seconds, not 6.
    expect(previewUsd(KLING_30_MOTION, opts, inputs, { referenceVideos: 1, referenceVideoSeconds: 5.04 })).toBe(0.35)
    expect(previewUsd(KLING_30_MOTION, opts, inputs, { referenceVideos: 1, referenceVideoSeconds: 5.6 })).toBe(0.42)
    expect(previewUsd(KLING_30_MOTION, opts, inputs, { referenceVideos: 1, referenceVideoSeconds: 5 })).toBe(0.35)
    expect(previewUsd(KLING_30_MOTION, { ...opts, pro: true }, inputs, { referenceVideos: 1, referenceVideoSeconds: 5 })).toBe(0.46)
    expect(previewUsd(KLING_30_MOTION, opts, inputs, { referenceVideos: 1, referenceVideoSeconds: 20 })).toBe(1.39)
    expect(previewUsd(KLING_30_MOTION, opts, [], {})).toBe(0)
  })

  it('is listed after the first video model', () => {
    expect(FEATURED_MODELS.find((m) => m.kind === 'video')).toBe(SEEDANCE_25)
    expect(FEATURED_MODELS).toContain(KLING_30_MOTION)
  })
})

describe('Kling prices after the discount (1 October 2026)', () => {
  it('switches to Higgsfield’s standard rates, which Motion Control’s recorded price relies on', () => {
    const before = Date.UTC(2026, 8, 30, 23, 59)
    const after = Date.UTC(2026, 9, 1, 0, 1)
    expect(klingPerSecond(0.0693, before)).toBe(0.0693)
    expect(klingPerSecond(0.0693, after)).toBeCloseTo(0.126, 6)
    expect(klingPerSecond(0.0924, after)).toBeCloseTo(0.168, 6)
    expect(klingPerSecond(0.0462, after)).toBeCloseTo(0.084, 6)
    vi.setSystemTime(new Date(after))
    const inputs = [{ assetId: 'p', role: 'start' as const }, { assetId: 'v', role: 'reference' as const }]
    expect(previewUsd(KLING_30_MOTION, defaultOptions(KLING_30_MOTION), inputs, { referenceVideos: 1, referenceVideoSeconds: 5 })).toBe(0.63)
    expect(previewUsd(KLING_30, defaultOptions(KLING_30), [])).toBe(0.63)
    vi.setSystemTime(new Date('2026-09-26T12:00:00Z'))
  })
})

describe('a Kling video reference with Sound off (ENG-838)', () => {
  it('is saved silent; with Sound on it keeps the clip’s own sound; nothing else is touched', () => {
    const clip = [{ role: 'reference' as const, kind: 'video' as const }]
    expect(outputMustBeSilent(KLING_30, { sound: 'off' }, clip)).toBe(true)
    expect(outputMustBeSilent(KLING_30, { sound: 'on' }, clip)).toBe(false)
    // Kling 3.0 without a clip already makes no sound with Sound off; nothing to strip.
    expect(outputMustBeSilent(KLING_30, { sound: 'off' }, [{ role: 'reference', kind: 'image' }])).toBe(false)
    expect(outputMustBeSilent(KLING_30, { sound: 'off' }, [{ role: 'start', kind: 'image' }])).toBe(false)
    // Only models whose clip keeps its own sound.
    expect(outputMustBeSilent(SEEDANCE_25, { generate_audio: false, sound: 'off' }, clip)).toBe(false)
    expect(outputMustBeSilent(null, { sound: 'off' }, clip)).toBe(false)
  })

  it('still sends Kling no sound setting with a clip: the choice is applied when the video is saved', () => {
    const clip = { startUrl: null, endUrl: null, referenceUrls: [], referenceVideoUrls: ['https://x/1.mp4'], referenceAudioUrls: [], sourceUrl: null, sourceTask: null }
    const r = buildSubmission(KLING_30, 'the next shot', { ...defaultOptions(KLING_30), sound: 'off' }, clip)
    expect(r.submission?.endpoint).toBe(KLING_VIDEO_REFERENCE_ENDPOINT)
    expect(r.submission?.body).not.toHaveProperty('sound')
  })
})

describe('jobEtaSeconds (ENG-838)', () => {
  it('guesses from the clip when a clip sets the result’s length, measured history or not', () => {
    const mc = defaultOptions(KLING_30_MOTION)
    // Motion Control copies the motion video's length: a 20 s video is a 20 s result.
    expect(jobEtaSeconds(KLING_30_MOTION, mc, { referenceVideoSeconds: 20 }, undefined)).toBe(300)
    expect(jobEtaSeconds(KLING_30_MOTION, mc, { referenceVideoSeconds: 20 }, 413)).toBe(300)
    // A Seedance edit keeps the video's own length.
    const edit = { source: { task: 'edit' as const, seconds: 12, width: null, height: null } }
    expect(jobEtaSeconds(SEEDANCE_25, defaultOptions(SEEDANCE_25), edit, 250)).toBe(204)
  })

  it('otherwise uses the measured average, then the Length setting', () => {
    expect(jobEtaSeconds(KLING_30_MOTION, defaultOptions(KLING_30_MOTION), {}, undefined)).toBe(120)
    expect(jobEtaSeconds(KLING_30, { ...defaultOptions(KLING_30), duration: 10 }, { referenceVideoSeconds: 8 }, undefined)).toBe(180)
    expect(jobEtaSeconds(KLING_30, defaultOptions(KLING_30), {}, 95)).toBe(95)
    const extend = { source: { task: 'extend' as const, seconds: 12, width: null, height: null } }
    expect(jobEtaSeconds(SEEDANCE_25, { ...defaultOptions(SEEDANCE_25), duration: 5 }, extend, undefined)).toBe(120)
    expect(jobEtaSeconds(GROK_IMAGINE_20, defaultOptions(GROK_IMAGINE_20), {}, undefined)).toBe(20)
    expect(jobEtaSeconds(null, {}, {}, undefined)).toBe(90)
  })
})
