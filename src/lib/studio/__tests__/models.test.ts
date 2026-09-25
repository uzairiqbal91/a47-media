import { describe, expect, it } from 'vitest'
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
} from '../models'

const noInputs = { startUrl: null, endUrl: null, referenceUrls: [], referenceVideoUrls: [], referenceAudioUrls: [], sourceUrl: null, sourceTask: null }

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
    const r = buildSubmission(KLING_30, 'a dog', defaultOptions(KLING_30), { ...noInputs, referenceVideoUrls: ['https://x/1.mp4'] })
    expect(r).toEqual({ submission: null, error: 'Kling 3.0 does not take video or sound clips.' })
    const edit = buildSubmission(KLING_30, 'a dog', defaultOptions(KLING_30), { ...noInputs, sourceUrl: 'https://x/src.mp4', sourceTask: 'edit' })
    expect(edit.submission).toBeNull()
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
    expect(refs.submission?.body).toMatchObject({ image_urls: ['https://x/1.jpg'] })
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
    expect(previewUsd(KLING_30, defaultOptions(KLING_30), [])).toBe(0.32)
    expect(previewUsd(KLING_30, { ...defaultOptions(KLING_30), pro: true }, [])).toBe(0.42)
    expect(previewUsd(GROK_IMAGINE_20, defaultOptions(GROK_IMAGINE_20), [])).toBe(0.06)
    expect(previewUsd(GROK_IMAGINE_20, { ...defaultOptions(GROK_IMAGINE_20), resolution: '2k' }, [{ assetId: 'a', role: 'reference' }])).toBe(0.1)
  })
})

describe('enhanceRelevantOptions (ENG-829)', () => {
  it('keeps only the settings an enhanced prompt is written for', () => {
    expect(enhanceRelevantOptions(KLING_30, { aspect_ratio: '16:9', duration: 5, sound: 'on', pro: true }, [])).toEqual({ aspect_ratio: '16:9', duration: 5, sound: 'on' })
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
