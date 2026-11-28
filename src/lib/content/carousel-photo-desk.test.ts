import { describe, expect, it, vi } from 'vitest'
import sharp from 'sharp'

import {
  assignWithPhotoDesk,
  candidatesOfTakenPhotos,
  checkPhotoForSlide,
  dHashDistance,
  duplicatePhotoGroups,
  isPaidStockUrl,
  measureCandidatePhoto,
  mergeSameScene,
  PHOTO_DESK_SCENE_CHECK_MIN_LEFT_MS,
  PHOTO_DESK_DUPLICATE_HAMMING,
  PHOTO_DESK_MIN_SHARPNESS,
  PHOTO_DESK_MIN_SHARPNESS_VIDEO_STILL,
  photoDHash,
  photoFitsWindow,
  pickRunnerUps,
  photoUrlKey,
  rightPersonCheck,
  separateRepeatedScenes,
  suspectedSceneRepeats,
  type CandidatePhotoMeasurement,
  type FindPhotoRepeats,
  pickExtraPanelPhotos,
  slidesWithTheirOwnPhoto,
  withPortraitsOffPhotos,
  dealDeskThenOthers,
  placedPhotoOutlet,
  placedPhotoRecord,
  barPersonRefusedElsewhere,
  offDeskPairsWithoutPersonRefusals,
  personOnNonPersonSlide,
  personRefusals,
  PERSON_ON_NON_PERSON_SLIDE,
  PERSON_REFUSED_ON_ANOTHER_SLIDE,
  PHOTO_IS_COLLAGE,
  PHOTO_SHOWS_VIOLENCE,
  type PhotoDeskRecord,
} from '@/lib/content/carousel-photo-desk'
import { assignCarouselImages, type CarouselImageAnalysis, type CarouselImageAssignment, type CarouselImageCandidate, type CarouselSlideImageScore } from '@/lib/content/carousel-image-matcher'
import { carouselEntityKey, pagePortraitPersonInPart, PERSON_NAMED_BY_SHORT_NAME, readableAddress, type CarouselSubjectRequirement } from '@/lib/content/carousel-subject-requirement'

/** A deterministic photo-like frame: fine texture over broad shapes, so it has real detail. */
async function texturedPhoto(width: number, height: number, seed = 3): Promise<Buffer> {
  let s = seed
  const next = () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff }
  const raw = Buffer.alloc(width * height * 3)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const base = ((Math.floor(x / 40) + Math.floor(y / 40)) % 2) * 90 + 60
      const p = (y * width + x) * 3
      const n = (next() - 0.5) * 90
      raw[p] = Math.max(0, Math.min(255, base + n))
      raw[p + 1] = Math.max(0, Math.min(255, base * 0.8 + n))
      raw[p + 2] = Math.max(0, Math.min(255, base * 0.6 + n))
    }
  }
  return sharp(raw, { raw: { width, height, channels: 3 } }).jpeg({ quality: 92 }).toBuffer()
}

const WINDOW = { width: 1080, height: 950 }

describe('ENG-891 — the photo desk\'s measurements', () => {
  it('a sharp photo clears the sharpness bar at slide size; blurred it does not; blown up from 300 px it fails the size check, never stretched', async () => {
    const sharpPhoto = await texturedPhoto(1600, 1200)
    const measured = await measureCandidatePhoto(sharpPhoto, WINDOW)
    expect(measured.sharpness).toBeGreaterThanOrEqual(PHOTO_DESK_MIN_SHARPNESS)
    expect(measured.width).toBe(1600)
    const blurred = await sharp(sharpPhoto).blur(4).jpeg().toBuffer()
    expect((await measureCandidatePhoto(blurred, WINDOW)).sharpness).toBeLessThan(PHOTO_DESK_MIN_SHARPNESS)
    const small = await sharp(sharpPhoto).resize(300).jpeg().toBuffer()
    const upscaled = await measureCandidatePhoto(small, WINDOW)
    // The TRUE scale the window needs is recorded; the photo is never enlarged past 2x, so it fails on size.
    expect(upscaled.coverScale).toBeGreaterThan(3)
    expect(photoFitsWindow(upscaled, WINDOW).pass).toBe(false)
    expect(photoFitsWindow({ width: 700, height: 600 }, { width: 1600, height: 1400 })).toMatchObject({ pass: false, reason: 'upscale_past_2x' })
  })

  it('sharpness is measured at each window size of the deck, and each slide is checked at its own (review, 1 Oct)', async () => {
    const photo = await texturedPhoto(1600, 1200)
    const small = { width: 540, height: 400 }
    const measured = await measureCandidatePhoto(photo, WINDOW, [WINDOW, small])
    expect(Object.keys(measured.sharpnessByWindow ?? {}).sort()).toEqual(['1080x950', '540x400'])
    expect(measured.sharpness).toBe(measured.sharpnessByWindow!['1080x950'])
    // Read at the slide's own window: a verdict for the small window cites the small window's score.
    const soft = { ...measured, sharpness: 10, sharpnessByWindow: { '1080x950': 10, '540x400': 500 } }
    const verdict = (window: { width: number; height: number }) => checkPhotoForSlide({
      slidePosition: 1,
      candidate: { id: 'p', imageUrl: 'https://cdn.example/p.jpg', sourceUrl: 'https://news.example/p' },
      score: { totalScore: 0.8, entityMatch: 0.3 },
      analysis: undefined,
      measurement: soft,
      window,
      requirement: undefined,
      minScore: 0.5,
    })
    expect(verdict(small).checks.sharpness).toMatchObject({ score: 500, pass: true, window: '540x400' })
    expect(verdict(WINDOW).checks.sharpness).toMatchObject({ score: 10, pass: false })
  })

  it('ENG-2445 — a mended photo needing no enlargement is not held to the sharpness bar; enlarged again, or not mended, it is', () => {
    const soft = { width: 2048, height: 2048, dhash: '0', sharpness: 30, window: WINDOW, coverScale: 0.53 }
    const check = (photoFix: boolean, measurement = soft, fix: { recipe: 'clean' | 'upscale'; soft?: boolean } = { recipe: 'clean' }) => checkPhotoForSlide({
      slidePosition: 1,
      candidate: { id: 'p-fixed', imageUrl: 'https://store.example/p.jpg', sourceUrl: 'https://news.example/p', ...(photoFix ? { photoFix: { ...fix, from: 'p', originalImageUrl: 'https://cdn.example/p.jpg' } } : {}) },
      score: { totalScore: 0.8, entityMatch: 0.3 },
      analysis: undefined,
      measurement,
      requirement: undefined,
      minScore: 0.5,
    })
    expect(check(true).checks.sharpness).toMatchObject({ score: 30, pass: true, mended: true })
    expect(check(true).failed).not.toContain('sharpness')
    expect(check(false).failed).toContain('sharpness')
    expect(check(true, { ...soft, width: 900, height: 900 }).failed).toContain('sharpness')
    // Review of #2881 — an enlargement of a small photo that was sharp enough is exempt too; a mend of a SOFT original
    // (either recipe) still has to clear the bar; and a mend the slide enlarges even slightly (1076 px in 1080) is held.
    expect(check(true, soft, { recipe: 'upscale' }).failed).not.toContain('sharpness')
    expect(check(true, soft, { recipe: 'upscale', soft: true }).failed).toContain('sharpness')
    expect(check(true, soft, { recipe: 'clean', soft: true }).failed).toContain('sharpness')
    expect(check(true, { ...soft, width: 1076, height: 1076 }).failed).toContain('sharpness')
  })

  it('a 64-bit dHash sees the same photo re-encoded or resized as a duplicate, and another photo as not', async () => {
    // A photo's broad light and shade: a few soft blobs over a gradient, with grain.
    const scene = async (seed: number) => {
      let s = seed
      const next = () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff }
      const blobs = Array.from({ length: 5 }, () => ({ x: next() * 1200, y: next() * 800, r: 120 + next() * 200, v: next() * 160 - 60 }))
      const raw = Buffer.alloc(1200 * 800 * 3)
      for (let y = 0; y < 800; y++) {
        for (let x = 0; x < 1200; x++) {
          let v = 60 + (x / 1200) * 80
          for (const blob of blobs) v += blob.v * Math.exp(-((x - blob.x) ** 2 + (y - blob.y) ** 2) / (2 * blob.r ** 2))
          v = Math.max(0, Math.min(255, v + (next() - 0.5) * 20))
          const p = (y * 1200 + x) * 3
          raw[p] = v; raw[p + 1] = v * 0.9; raw[p + 2] = v * 0.8
        }
      }
      return sharp(raw, { raw: { width: 1200, height: 800, channels: 3 } }).jpeg({ quality: 90 }).toBuffer()
    }
    const photo = await scene(5)
    const reencoded = await sharp(photo).resize(900).jpeg({ quality: 60 }).toBuffer()
    const other = await scene(11)
    const [a, b, c] = await Promise.all([photoDHash(photo), photoDHash(reencoded), photoDHash(other)])
    expect(a).toMatch(/^[0-9a-f]{16}\/[0-9a-f]{16}(?::[0-9a-f]{16}\/[0-9a-f]{16})*$/)
    expect(dHashDistance(a, b)).toBeLessThanOrEqual(PHOTO_DESK_DUPLICATE_HAMMING)
    expect(dHashDistance(a, c)).toBeGreaterThan(PHOTO_DESK_DUPLICATE_HAMMING)
    expect(duplicatePhotoGroups([{ id: 'x', dhash: a }, { id: 'y', dhash: b }, { id: 'z', dhash: c }, { id: 'w' }]))
      .toEqual(new Map([['x', 'x'], ['y', 'x'], ['z', 'z'], ['w', 'w']]))
  })

  it('a 10% crop of the same photo is a duplicate; a different photo of the same building is not', async () => {
    // One street — a fixed skyline round a tower — under the sky of each shot's own day, framed
    // from `left` at `zoom`. (Real photos of one place, 29 Sep: never under 14 bits apart.)
    const street = async (params: { left: number; zoom: number; light: number; clouds: number }) => {
      let s = params.clouds
      const next = () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff }
      const clouds = Array.from({ length: 6 }, () => ({ x: next() * 1.4, y: next() * 0.4, r: 0.05 + next() * 0.12, v: 40 + next() * 60 }))
      const skyline = Array.from({ length: 14 }, (_, i) => ({ x0: i * 0.1, x1: i * 0.1 + 0.08, top: 0.3 + ((i * 37) % 11) / 30, shade: 60 + ((i * 53) % 7) * 12 }))
      const W = 1200, H = 800
      const raw = Buffer.alloc(W * H * 3)
      for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
          // World coordinates of this pixel under the framing.
          const wx = params.left + (x / W) / params.zoom
          const wy = (y / H) / params.zoom
          let v = 175 - wy * 80
          for (const c of clouds) v += c.v * Math.exp(-((wx - c.x) ** 2 + (wy - c.y) ** 2) / (2 * c.r ** 2))
          const building = skyline.find((b) => wx >= b.x0 && wx < b.x1 && wy > b.top)
          if (building) v = building.shade + ((Math.floor(wx * 90) + Math.floor(wy * 60)) % 2) * 25
          if (wx > 0.52 && wx < 0.64 && wy > 0.12) v = 80 + ((Math.floor(wx * 60) + Math.floor(wy * 40)) % 2) * 45
          if (wy > 0.8) v = 50 + wx * 25
          v = Math.max(0, Math.min(255, v * params.light + (next() - 0.5) * 16))
          const p = (y * W + x) * 3
          raw[p] = v; raw[p + 1] = v * 0.95; raw[p + 2] = v * 0.9
        }
      }
      return sharp(raw, { raw: { width: W, height: H, channels: 3 } }).jpeg({ quality: 90 }).toBuffer()
    }
    const original = await street({ left: 0, zoom: 1, light: 1, clouds: 3 })
    // Re-published copies: 10% cropped off every edge, and 10% off one edge only.
    const centreCrop = await sharp(original).extract({ left: 60, top: 40, width: 1080, height: 720 }).jpeg({ quality: 80 }).toBuffer()
    const sideCrop = await sharp(original).extract({ left: 0, top: 0, width: 1080, height: 800 }).jpeg({ quality: 80 }).toBuffer()
    // The same tower, other photographers: further along the street, closer in, another day.
    const atDusk = await street({ left: 0.18, zoom: 1.35, light: 0.7, clouds: 9 })
    const nextDay = await street({ left: 0.3, zoom: 1.2, light: 0.8, clouds: 21 })
    const [o, c10, s10, dusk, day] = await Promise.all([original, centreCrop, sideCrop, atDusk, nextDay].map(photoDHash))
    expect(dHashDistance(o, c10)).toBeLessThanOrEqual(PHOTO_DESK_DUPLICATE_HAMMING)
    expect(dHashDistance(o, s10)).toBeLessThanOrEqual(PHOTO_DESK_DUPLICATE_HAMMING)
    expect(dHashDistance(o, dusk)).toBeGreaterThan(PHOTO_DESK_DUPLICATE_HAMMING)
    expect(dHashDistance(o, day)).toBeGreaterThan(PHOTO_DESK_DUPLICATE_HAMMING)
    expect(duplicatePhotoGroups([{ id: 'original', dhash: o }, { id: 'crop', dhash: c10 }, { id: 'tower-at-dusk', dhash: dusk }]))
      .toEqual(new Map([['original', 'original'], ['crop', 'original'], ['tower-at-dusk', 'tower-at-dusk']]))
  })

  it('a photo must be ≥ 70% of its window\'s width, ≥ 600 px on its short side, and never upscaled past 2x', () => {
    expect(photoFitsWindow({ width: 1200, height: 800 }, WINDOW)).toEqual({ pass: true, coverScale: 1.19 })
    // The standard 1200x630 og:image in a full-bleed window: 1.5x on its height, allowed.
    expect(photoFitsWindow({ width: 1200, height: 630 }, { width: 1080, height: 945 })).toEqual({ pass: true, coverScale: 1.5 })
    expect(photoFitsWindow({ width: 700, height: 700 }, WINDOW)).toMatchObject({ pass: false, reason: 'too_small_for_window' })
    expect(photoFitsWindow({ width: 1000, height: 550 }, { width: 400, height: 300 })).toMatchObject({ pass: false, reason: 'short_side_below_600px' })
    expect(photoFitsWindow({ width: 640, height: 640 }, { width: 1080, height: 1350 })).toMatchObject({ pass: false, reason: 'upscale_past_2x' })
  })

  it('refuses paid stock libraries', () => {
    expect(isPaidStockUrl('https://media.gettyimages.com/id/123/photo.jpg')).toBe(true)
    expect(isPaidStockUrl('https://www.shutterstock.com/image-photo/x')).toBe(true)
    expect(isPaidStockUrl('https://upload.wikimedia.org/x.jpg')).toBe(false)
    expect(isPaidStockUrl('https://www.thenationalnews.com/a.jpg')).toBe(false)
  })
})

describe('ENG-891 — right person', () => {
  const named: Pick<CarouselSubjectRequirement, 'kind' | 'identityEntities' | 'entityKinds' | 'protectedEntities'> = {
    kind: 'named_person',
    identityEntities: ['Sheikh Mohammed bin Rashid'],
    protectedEntities: ['Sheikh Mohammed bin Rashid', 'Dubai'],
  }
  const withPerson = { entities: ['Sheikh Mohammed bin Rashid'], depictsIdentifiablePeople: true }

  it('a photo of people is used on a named-person slide only when its page names them AND the matcher agrees', () => {
    expect(rightPersonCheck({ requirement: named, analysis: withPerson, entityMatch: 0.86, pageText: 'Sheikh Mohammed bin Rashid inaugurates the Blue Line' }))
      .toEqual({ pass: true, code: 'page_text_and_matcher_agree' })
    expect(rightPersonCheck({ requirement: named, analysis: withPerson, entityMatch: 0.86, pageText: 'Crowds at the Blue Line opening' }))
      .toEqual({ pass: false, code: 'page_text_does_not_name_person' })
    expect(rightPersonCheck({ requirement: named, analysis: withPerson, entityMatch: 0.86 }))
      .toEqual({ pass: false, code: 'page_text_does_not_name_person' })
    expect(rightPersonCheck({ requirement: named, analysis: { entities: ['Hamdan'], depictsIdentifiablePeople: true }, entityMatch: 0.9, pageText: 'Sheikh Mohammed bin Rashid visits' }))
      .toEqual({ pass: false, code: 'matcher_does_not_confirm_person' })
    expect(rightPersonCheck({ requirement: named, analysis: withPerson, entityMatch: 0.5, pageText: 'Sheikh Mohammed bin Rashid visits' }))
      .toEqual({ pass: false, code: 'matcher_does_not_confirm_person' })
  })

  it('ENG-2385 — a portrait the gate passed needs its page to name the person; its own sureness stands in for the share of people named', () => {
    expect(rightPersonCheck({ requirement: named, analysis: withPerson, entityMatch: 0.33, pageText: 'Sheikh Mohammed bin Rashid', namedPersonPortrait: true }))
      .toEqual({ pass: true, code: 'page_text_and_matcher_agree' })
    expect(rightPersonCheck({ requirement: named, analysis: withPerson, entityMatch: 0.33, pageText: 'A portrait', namedPersonPortrait: true }))
      .toEqual({ pass: false, code: 'page_text_does_not_name_person' })
    expect(rightPersonCheck({ requirement: named, analysis: { entities: ['Hamdan bin Mohammed'], depictsIdentifiablePeople: true }, entityMatch: 1, pageText: 'Sheikh Mohammed bin Rashid', namedPersonPortrait: true }))
      .toEqual({ pass: false, code: 'matcher_does_not_confirm_person' })
  })

  it('ENG-2444 — a portrait its page names (nothing read off it) passes, held, only when its page names the person', () => {
    const unnamed = { entities: [], depictsIdentifiablePeople: true }
    expect(rightPersonCheck({ requirement: named, analysis: unnamed, entityMatch: 0, pageText: 'Sheikh Mohammed bin Rashid - The Business Year', namedPersonPagePortrait: true }))
      .toEqual({ pass: true, code: 'named_person_page_portrait' })
    expect(rightPersonCheck({ requirement: named, analysis: unnamed, entityMatch: 0, pageText: 'A portrait', namedPersonPagePortrait: true }))
      .toEqual({ pass: false, code: 'page_text_does_not_name_person' })
    // Without the gate's pass, the same frame is refused as before.
    expect(rightPersonCheck({ requirement: named, analysis: unnamed, entityMatch: 0, pageText: 'Sheikh Mohammed bin Rashid - The Business Year' }))
      .toEqual({ pass: false, code: 'matcher_does_not_confirm_person' })
  })

  it('ENG-2444 — a page portrait is dealt as a portrait: held back from a photo a slide elsewhere takes, and covering no slide for a search', () => {
    const page = (slidePosition: number, candidateId: string) => ({ slidePosition, candidateId, reasonCodes: ['named_person_page_portrait'] })
    expect(withPortraitsOffPhotos([page(2, 'place'), page(2, 'face')], (id) => id, new Set(['place']))).toEqual([page(2, 'face')])
    expect(slidesWithTheirOwnPhoto([{ slidePosition: 1, reasonCodes: ['exact_named_entity_match'] }, { slidePosition: 2, reasonCodes: ['named_person_page_portrait'] }])).toEqual([1])
  })

  it('ENG-2402 — a portrait is held back only from a photo, or a copy of one, that a slide dealt elsewhere takes', () => {
    const pair = (slidePosition: number, candidateId: string, portrait = false) => ({ slidePosition, candidateId, reasonCodes: portrait ? ['named_person_portrait'] : [] })
    const eligible = [pair(1, 'face', true), pair(5, 'face'), pair(2, 'face-2', true), pair(2, 'copy-of-place', true), pair(5, 'place')]
    const groups = new Map([['copy-of-place', 'place']])
    // Slide 5 is dealt after the desk and takes "place": its copy is held back; "face" slide 5 could take but does not.
    expect(withPortraitsOffPhotos(eligible, (id) => groups.get(id) ?? id, new Set(['place'])))
      .toEqual([pair(1, 'face', true), pair(5, 'face'), pair(2, 'face-2', true), pair(5, 'place')])
    expect(withPortraitsOffPhotos(eligible, (id) => groups.get(id) ?? id, new Set())).toEqual(eligible)
  })

  it('ENG-2385 — a slide that has only a portrait is still searched for its event\'s photo', () => {
    expect(slidesWithTheirOwnPhoto([{ slidePosition: 1, reasonCodes: ['same_event_match'] }, { slidePosition: 2, reasonCodes: ['named_person_portrait'] }, { slidePosition: 3, reasonCodes: [] }])).toEqual([1, 3])
  })

  it('a faceless related image (the building, the place) stands in; a slide naming nobody and the operator\'s own photo pass', () => {
    expect(rightPersonCheck({ requirement: named, analysis: { entities: ['Dubai Metro'], depictsIdentifiablePeople: false }, entityMatch: 0.2 }))
      .toEqual({ pass: true, code: 'faceless_related_image' })
    expect(rightPersonCheck({ requirement: { kind: 'generic', protectedEntities: [] }, analysis: withPerson, entityMatch: 0 }))
      .toEqual({ pass: true, code: 'no_person_named' })
    expect(rightPersonCheck({ requirement: named, analysis: withPerson, entityMatch: 0, operatorSupplied: true }))
      .toEqual({ pass: true, code: 'operator_supplied' })
  })

  it('ENG-1893 — a still of the deck\'s own video the gate passed unconfirmed: its page must name the person, the matcher need not agree', () => {
    const twoPeople = { entities: [], depictsIdentifiablePeople: true }
    const still = { id: 'video-still-1', imageUrl: 'https://storage/still-12.jpg', sourceUrl: 'https://youtu.be/pod?t=12', pageText: 'Gold talk — Aurum Story — Sheikh Mohammed bin Rashid' }
    const check = (candidate: typeof still, reasonCodes: string[]) => checkPhotoForSlide({
      slidePosition: 1, candidate, score: { totalScore: 0.8, entityMatch: 0.2, reasonCodes }, analysis: { ...twoPeople, editorialPhoto: true },
      measurement: undefined, requirement: named, minScore: 0.5,
    })
    expect(check(still, ['source_video_frame_unconfirmed']).checks.right_person).toBe('source_video_frame_unconfirmed')
    // No gate flag: the strict rule.
    expect(check(still, []).checks.right_person).toBe('matcher_does_not_confirm_person')
    // A web photo carrying the code is not a still: the strict rule.
    expect(check({ ...still, id: 'visual-search-image-1', sourceUrl: 'https://web.example/p' }, ['source_video_frame_unconfirmed']).checks.right_person).toBe('matcher_does_not_confirm_person')
    // The video page does not name the person: refused.
    expect(check({ ...still, pageText: 'Gold talk — Aurum Story' }, ['source_video_frame_unconfirmed']).checks.right_person).toBe('page_text_does_not_name_person')
  })

  it('ENG-1893 — a still the gate passed as cut at the named person\'s own quote (ENG-1907) is them here too, not held (staging 6b882550)', () => {
    const onePerson = { entities: [], depictsIdentifiablePeople: true }
    const still = { id: 'video-still-4', imageUrl: 'https://storage/still-460.jpg', sourceUrl: 'https://youtu.be/pod?t=460', pageText: 'Gold talk — Aurum Story — Sheikh Mohammed bin Rashid' }
    const check = (candidate: typeof still, reasonCodes: string[]) => checkPhotoForSlide({
      slidePosition: 1, candidate, score: { totalScore: 0.8, entityMatch: 0.2, reasonCodes }, analysis: { ...onePerson, editorialPhoto: true },
      measurement: undefined, requirement: named, minScore: 0.5,
    })
    expect(check(still, ['quoted_speaker_at_this_moment']).checks.right_person).toBe('quoted_speaker_at_this_moment')
    // A web photo carrying the code is not a still: the strict rule.
    expect(check({ ...still, id: 'visual-search-image-1', sourceUrl: 'https://web.example/p' }, ['quoted_speaker_at_this_moment']).checks.right_person).toBe('matcher_does_not_confirm_person')
    // The video page must still name the person.
    expect(check({ ...still, pageText: 'Gold talk — Aurum Story' }, ['quoted_speaker_at_this_moment']).checks.right_person).toBe('page_text_does_not_name_person')
  })

  it('ENG-889 — reads the classifier\'s identity names: an unsure name is held to the rule; a name it filed as a place is not a person in the frame', () => {
    // "Al Maktoum" is not a confirmed person (no `personEntities`), but the classifier could not rule
    // it out: the photo gate's identity set still carries it, so the rule still applies.
    const unsure: Pick<CarouselSubjectRequirement, 'kind' | 'identityEntities' | 'entityKinds' | 'protectedEntities'> = {
      kind: 'named_person',
      identityEntities: ['Al Maktoum'],
      entityKinds: { 'al maktoum': 'unsure' },
      protectedEntities: ['Al Maktoum'],
    }
    expect(rightPersonCheck({ requirement: unsure, analysis: { entities: ['Al Maktoum'], depictsIdentifiablePeople: true }, entityMatch: 0.9, pageText: 'Crowds at the airport' }))
      .toEqual({ pass: false, code: 'page_text_does_not_name_person' })
    // The frame's only entity is filed as a place, and it shows no one: a faceless related image.
    const placed = { ...unsure, entityKinds: { 'al maktoum': 'unsure' as const, 'al maktoum international': 'place' as const } }
    expect(rightPersonCheck({ requirement: placed, analysis: { entities: ['Al Maktoum International'], depictsIdentifiablePeople: false }, entityMatch: 0.9 }))
      .toEqual({ pass: true, code: 'faceless_related_image' })
  })
})

describe('ENG-891 — the desk\'s checks and assignment', () => {
  const measurement = (over: Partial<CandidatePhotoMeasurement> = {}): CandidatePhotoMeasurement => ({
    width: 1600, height: 1067, dhash: '0f0f0f0f0f0f0f0f', sharpness: 800, window: WINDOW, coverScale: 0.89, ...over,
  })
  const analysis = (candidateId: string, over: Partial<CarouselImageAnalysis> = {}): CarouselImageAnalysis => ({
    candidateId, visualSummary: '', subjects: ['train'], entities: [], depictsIdentifiablePeople: false,
    textDensity: 0, editorialPhoto: true, cropSuitability: 0.8, watermarked: false, ...over,
  })
  const candidate = (id: string, over: Partial<CarouselImageCandidate> = {}): CarouselImageCandidate => ({
    id, imageUrl: `https://cdn.example/${id}.jpg`, sourceUrl: `https://news.example/${id}`, ...over,
  })
  const score = (slidePosition: number, candidateId: string, totalScore: number): CarouselSlideImageScore => ({
    slidePosition, candidateId, semanticRelevance: totalScore, entityMatch: 0.3, sameEvent: false, totalScore, rationale: '', reasonCodes: [],
  })
  const generic = (position: number): CarouselSubjectRequirement => ({ position, kind: 'generic', protectedEntities: [], storyEntities: [], requiresExactEvent: false, reasonCodes: [] })

  it('ENG-1893 — a still from the deck\'s own video is held to the video bar (soft studio footage), a web photo to the usual one', () => {
    const verdict = (c: CarouselImageCandidate, sharpness: number) => checkPhotoForSlide({
      slidePosition: 2, candidate: c, score: { totalScore: 0.8, entityMatch: 0.3 }, analysis: analysis(c.id),
      measurement: measurement({ sharpness }), window: WINDOW, requirement: generic(2), minScore: 0.5,
    })
    const still = candidate('video-still-1', { sourceUrl: 'https://youtu.be/D76BdIPTfGw?t=188' })
    // Staging f3603985, 5 Nov: clean Kenn Ricci frames scored 37–43; blurred 1.5 px, 4–6.
    expect(verdict(still, 40)).toMatchObject({ pass: true, failed: [] })
    expect(verdict(still, 40).checks.sharpness).toMatchObject({ score: 40, threshold: PHOTO_DESK_MIN_SHARPNESS_VIDEO_STILL, pass: true })
    expect(verdict(still, 6).failed).toEqual(['sharpness'])
    // A web photo at the same score still fails; so does a still-looking id from somewhere else.
    expect(verdict(candidate('p'), 40).failed).toEqual(['sharpness'])
    expect(verdict(candidate('video-still-2', { sourceUrl: 'https://example.com/frame' }), 40).failed).toEqual(['sharpness'])
    expect(PHOTO_DESK_MIN_SHARPNESS_VIDEO_STILL).toBeLessThan(PHOTO_DESK_MIN_SHARPNESS)
  })

  it('names every check a photo failed: blurry, too small, a logo, watermarked, unsafe, paid stock, off-topic', () => {
    const verdict = (over: { m?: Partial<CandidatePhotoMeasurement>; a?: Partial<CarouselImageAnalysis> & { unsafe?: boolean }; c?: Partial<CarouselImageCandidate>; total?: number; own?: boolean }) => checkPhotoForSlide({
      slidePosition: 2,
      candidate: candidate('p', over.c),
      score: { totalScore: over.total ?? 0.8, entityMatch: 0.3, ...(over.own ? { ownMaterial: true } : {}) },
      analysis: { ...analysis('p'), ...over.a },
      measurement: measurement(over.m),
      window: WINDOW,
      requirement: generic(2),
      minScore: 0.5,
    })
    expect(verdict({})).toMatchObject({ pass: true, failed: [] })
    expect(verdict({ m: { sharpness: 40 } }).failed).toEqual(['sharpness'])
    expect(verdict({ m: { width: 600, height: 600 } }).failed).toEqual(['size'])
    expect(verdict({ a: { editorialPhoto: false } }).failed).toEqual(['editorial_photo'])
    // A product story's own logo or screenshot, read as such by the matcher, is the story's picture (Andre, 14 Oct).
    expect(verdict({ a: { editorialPhoto: false }, own: true })).toMatchObject({ pass: true, failed: [] })
    expect(verdict({ a: { editorialPhoto: false, watermarked: true }, own: true }).failed).toEqual(['watermark'])
    expect(verdict({ a: { watermarked: true } }).failed).toEqual(['watermark'])
    expect(verdict({ a: { unsafe: true } }).failed).toEqual(['unsafe'])
    expect(verdict({ c: { imageUrl: 'https://media.gettyimages.com/x.jpg' } }).failed).toEqual(['paid_stock'])
    expect(verdict({ total: 0.4 }).failed).toEqual(['relevance'])
    const unmeasured = checkPhotoForSlide({ slidePosition: 2, candidate: candidate('p'), score: { totalScore: 0.8, entityMatch: 0 }, analysis: analysis('p'), measurement: undefined, requirement: generic(2), minScore: 0.5 })
    expect(unmeasured.failed).toEqual(['measured'])
    const operator = checkPhotoForSlide({ slidePosition: 2, candidate: candidate('p'), score: { totalScore: 0, entityMatch: 0 }, analysis: analysis('p'), measurement: measurement({ sharpness: 10 }), window: WINDOW, requirement: generic(2), minScore: 0, operatorSupplied: true })
    expect(operator).toMatchObject({ pass: true, failed: ['sharpness'] })
  })

  it('two different skylines under the same clear sky are not the same photo: the flat sky is not compared (review, 1 Oct)', async () => {
    // A skyline photo: three quarters clear sky (a smooth vertical gradient: no left-right step).
    const raw = Buffer.alloc(1200 * 800 * 3)
    const shades = [60, 200, 60, 200, 60, 200, 60, 200, 60]
    for (let y = 0; y < 800; y++) {
      for (let x = 0; x < 1200; x++) {
        const v = y >= 600 ? shades[Math.min(8, Math.floor(x / (1200 / 9)))] : 150 + (y / 800) * 60
        const p = (y * 1200 + x) * 3
        raw[p] = v; raw[p + 1] = v; raw[p + 2] = Math.min(255, v + 20)
      }
    }
    const skyline = await sharp(raw, { raw: { width: 1200, height: 800, channels: 3 } }).jpeg({ quality: 92 }).toBuffer()
    const [whole] = (await photoDHash(skyline)).split(':')
    // The sky's rows (the first five of eight) carry no confident bit: they are not compared.
    expect(whole.split('/')[1].slice(0, 10)).toBe('0000000000')
    // Two skylines: the same 48 sky bits, and 8 of their 16 skyline bits different.
    const sky = '000000000000'
    const one = `${sky}5555/${sky}ffff`
    const other = `${sky}56aa/${sky}ffff`
    expect(dHashDistance(one, other)).toBeGreaterThan(PHOTO_DESK_DUPLICATE_HAMMING)
    // On every bit, as before, the shared sky made them one photo.
    expect(dHashDistance(one.split('/')[0], other.split('/')[0])).toBeLessThanOrEqual(PHOTO_DESK_DUPLICATE_HAMMING)
    // The same skyline, one skyline bit flipped by a re-encode: still the same photo.
    expect(dHashDistance(one, `${sky}5554/${sky}ffff`)).toBeLessThanOrEqual(PHOTO_DESK_DUPLICATE_HAMMING)
  })

  it('the subject-repeat penalty only reorders: a sole passing photo at 0.55 keeps its slide with a 0.5 bar (review, 1 Oct)', () => {
    const building = (id: string) => analysis(id, { entities: ['Toyota building'] })
    const ids = ['t1', 't2', 't3']
    const result = assignWithPhotoDesk({
      slides: [1, 2, 3].map((position) => ({ position, headline: `s${position}` })),
      candidates: ids.map((id) => candidate(id)),
      eligible: [score(1, 't1', 0.9), score(2, 't2', 0.8), score(3, 't3', 0.55)],
      analyses: ids.map(building),
      measurements: new Map([['t1', measurement({ dhash: '0000000000000000' })], ['t2', measurement({ dhash: 'ffffffffffffffff' })], ['t3', measurement({ dhash: '0f0f0f0f0f0f0f0f' })]]),
      windowFor: () => WINDOW,
      requirements: [generic(1), generic(2), generic(3)],
      minScore: 0.5,
    })
    // Three slides of one subject: the third is penalised (0.55 - 0.1 = 0.45), yet still placed.
    expect(result.penalised.get(3)).toBe('toyota building')
    expect(result.assignments.map((assignment) => [assignment.slidePosition, assignment.candidateId]).sort()).toEqual([[1, 't1'], [2, 't2'], [3, 't3']])
    expect(result.assignments.find((assignment) => assignment.slidePosition === 3)?.totalScore).toBe(0.55)
  })

  it('ENG-1893 — a slide every photo was used up for reuses a still from the deck\'s own video, not the one next to it; never a web photo', () => {
    const still = (id: string, at: number) => candidate(id, { sourceUrl: `https://youtu.be/D76BdIPTfGw?t=${at}` })
    // Two distinct stills (a and b) for three slides: slide 2 has no photo of its own left.
    const run = (ids: Array<{ id: string; c: CarouselImageCandidate }>, eligible: CarouselSlideImageScore[]) => assignWithPhotoDesk({
      slides: [1, 2, 3].map((position) => ({ position, headline: `s${position}` })),
      candidates: ids.map((entry) => entry.c),
      eligible,
      analyses: ids.map((entry) => analysis(entry.id)),
      measurements: new Map(ids.map((entry, index) => [entry.id, measurement({ dhash: ['0000000000000000', 'ffffffffffffffff', '0f0f0f0f0f0f0f0f'][index] })])),
      windowFor: () => WINDOW,
      requirements: [generic(1), generic(2), generic(3)],
      minScore: 0.5,
    })
    const stills = [{ id: 'video-still-1', c: still('video-still-1', 165) }, { id: 'video-still-2', c: still('video-still-2', 2551) }]
    const result = run(stills, [score(1, 'video-still-1', 0.9), score(3, 'video-still-2', 0.9), score(2, 'video-still-1', 0.8), score(2, 'video-still-2', 0.7)])
    const placed = new Map(result.assignments.map((assignment) => [assignment.slidePosition, assignment.candidateId]))
    expect(placed.get(1)).toBe('video-still-1')
    expect(placed.get(3)).toBe('video-still-2')
    // Both stills are beside slide 2; the better one for it is taken, and recorded as a reuse.
    expect(placed.get(2)).toBe('video-still-1')
    expect(result.records.get(2)).toMatchObject({ outcome: 'placed', candidate_id: 'video-still-1', reused_still: true })
    expect(result.records.get(1)).not.toHaveProperty('reused_still')
    // A web photo is still used once: slide 2 stays without one.
    const web = run([{ id: 'w1', c: candidate('w1') }, { id: 'w2', c: candidate('w2') }], [score(1, 'w1', 0.9), score(3, 'w2', 0.9), score(2, 'w1', 0.8)])
    expect(web.assignments.some((assignment) => assignment.slidePosition === 2)).toBe(false)
    expect(web.records.get(2)).toMatchObject({ outcome: 'no_photo_passed' })
  })

  it('ENG-1893 — a reused still takes an unused moment of the same shot before repeating a frame (prod 6 Nov, 48ac847b)', () => {
    const still = (id: string, at: number) => candidate(id, { sourceUrl: `https://youtu.be/D76BdIPTfGw?t=${at}` })
    // still-6 and still-3 are one shot (dHash 1 bit apart); still-4 and still-5 are other shots.
    const ids = ['video-still-6', 'video-still-5', 'video-still-4', 'video-still-3']
    const dhash = ['0000000000000000', 'ffffffffffffffff', '0f0f0f0f0f0f0f0f', '0000000000000001']
    const result = assignWithPhotoDesk({
      slides: [1, 2, 3, 4].map((position) => ({ position, headline: `s${position}` })),
      candidates: ids.map((id, index) => still(id, 100 + index * 900)),
      eligible: [
        score(1, 'video-still-6', 0.95), score(2, 'video-still-5', 0.95), score(3, 'video-still-4', 0.95),
        // Slide 4: the shot's first frame scores higher than its other moment; slide 3's shot is beside it.
        score(4, 'video-still-6', 0.9), score(4, 'video-still-3', 0.8), score(4, 'video-still-4', 0.85),
      ],
      analyses: ids.map((id) => analysis(id)),
      measurements: new Map(ids.map((id, index) => [id, measurement({ dhash: dhash[index] })])),
      windowFor: () => WINDOW,
      requirements: [1, 2, 3, 4].map(generic),
      minScore: 0.5,
    })
    const placed = new Map(result.assignments.map((assignment) => [assignment.slidePosition, assignment.candidateId]))
    expect(placed.get(1)).toBe('video-still-6')
    // Not slide 1's very frame: the same shot's other, unused moment.
    expect(placed.get(4)).toBe('video-still-3')
    expect(result.records.get(4)).toMatchObject({ outcome: 'placed', candidate_id: 'video-still-3', reused_still: 'other_moment' })
  })

  it('ENG-1893 — with no unused moment left, the reused still is the very frame and says so', () => {
    const still = (id: string, at: number) => candidate(id, { sourceUrl: `https://youtu.be/D76BdIPTfGw?t=${at}` })
    const ids = ['video-still-1', 'video-still-2', 'video-still-3']
    const result = assignWithPhotoDesk({
      slides: [1, 2, 3, 4].map((position) => ({ position, headline: `s${position}` })),
      candidates: ids.map((id, index) => still(id, 100 + index * 900)),
      eligible: [score(1, 'video-still-1', 0.9), score(2, 'video-still-2', 0.9), score(3, 'video-still-3', 0.9), score(4, 'video-still-1', 0.8)],
      analyses: ids.map((id) => analysis(id)),
      measurements: new Map(ids.map((id, index) => [id, measurement({ dhash: ['0000000000000000', 'ffffffffffffffff', '0f0f0f0f0f0f0f0f'][index] })])),
      windowFor: () => WINDOW,
      requirements: [1, 2, 3, 4].map(generic),
      minScore: 0.5,
    })
    expect(result.records.get(4)).toMatchObject({ outcome: 'placed', candidate_id: 'video-still-1', reused_still: true })
  })

  it('ENG-1893 — a reused still prefers one the neighbouring slides do not show', () => {
    const still = (id: string, at: number) => candidate(id, { sourceUrl: `https://youtu.be/D76BdIPTfGw?t=${at}` })
    const ids = ['video-still-1', 'video-still-2', 'video-still-3']
    const result = assignWithPhotoDesk({
      slides: [1, 2, 3, 4].map((position) => ({ position, headline: `s${position}` })),
      candidates: ids.map((id, index) => still(id, 100 + index * 1000)),
      // 1 on slide 1, 2 on slide 3, 3 on slide 4; slide 2 sits beside 1 and 3, so it takes still 3 (on slide 4).
      eligible: [score(1, 'video-still-1', 0.9), score(3, 'video-still-2', 0.9), score(4, 'video-still-3', 0.9), score(2, 'video-still-1', 0.85), score(2, 'video-still-2', 0.85), score(2, 'video-still-3', 0.6)],
      analyses: ids.map((id) => analysis(id)),
      measurements: new Map(ids.map((id, index) => [id, measurement({ dhash: ['0000000000000000', 'ffffffffffffffff', '0f0f0f0f0f0f0f0f'][index] })])),
      windowFor: () => WINDOW,
      requirements: [1, 2, 3, 4].map(generic),
      minScore: 0.5,
    })
    expect(result.assignments.find((assignment) => assignment.slidePosition === 2)?.candidateId).toBe('video-still-3')
  })

  it('a photo with no subject is never marked as a subject repeat (review, 1 Oct)', () => {
    const faceless = (id: string) => analysis(id, { subjects: [], entities: [] })
    const result = assignWithPhotoDesk({
      slides: [{ position: 1, headline: 'a' }, { position: 2, headline: 'b' }],
      candidates: [candidate('p1'), candidate('p2')],
      eligible: [score(1, 'p1', 0.8), score(2, 'p2', 0.8)],
      analyses: [faceless('p1'), faceless('p2')],
      measurements: new Map([['p1', measurement({ dhash: '0000000000000000' })], ['p2', measurement({ dhash: 'ffffffffffffffff' })]]),
      windowFor: () => WINDOW,
      requirements: [generic(1), generic(2)],
      minScore: 0.5,
    })
    expect(result.assignments).toHaveLength(2)
    for (const record of result.records.values()) expect(record).not.toHaveProperty('subject_repeat_penalty')
  })

  it('one hero photo on two outlets\' pages is used once; the next slide takes a different photo', () => {
    const result = assignWithPhotoDesk({
      slides: [{ position: 1, headline: 'a' }, { position: 2, headline: 'b' }],
      candidates: [candidate('gulfnews'), candidate('khaleej'), candidate('commons')],
      eligible: [score(1, 'gulfnews', 0.86), score(2, 'khaleej', 0.86), score(2, 'commons', 0.7), score(1, 'commons', 0.6)],
      analyses: [analysis('gulfnews'), analysis('khaleej'), analysis('commons')],
      measurements: new Map([
        ['gulfnews', measurement({ dhash: 'ffff0000ffff0000' })],
        ['khaleej', measurement({ dhash: 'ffff0000ffff0001' })],
        ['commons', measurement({ dhash: '0123456789abcdef' })],
      ]),
      windowFor: () => WINDOW,
      requirements: [generic(1), generic(2)],
      minScore: 0.5,
    })
    const used = result.assignments.map((assignment) => assignment.candidateId).sort()
    expect(used).toContain('commons')
    expect(used.filter((id) => id === 'gulfnews' || id === 'khaleej')).toHaveLength(1)
    const placed = [...result.records.values()].find((record) => record.outcome === 'placed' && record.candidate_id !== 'commons')
    expect(placed).toMatchObject({ duplicates: [expect.stringMatching(/gulfnews|khaleej/)] })
  })

  it('the same subject on four slides is marked down, so a close alternative takes the extra slides (soft)', () => {
    const building = (id: string) => analysis(id, { entities: ['Toyota building'] })
    const candidates = ['t1', 't2', 't3', 't4', 'o3', 'o4'].map((id) => candidate(id))
    const measurements = new Map(candidates.map((c, i) => [c.id, measurement({ dhash: `${i}`.repeat(16).slice(0, 16).replace(/\d/g, (d) => 'fedcba98'[Number(d)] ?? 'f') })]))
    // Distinct hashes so no two count as the same photo.
    ;['0000000000000000', '00000000ffffffff', 'ffffffff00000000', 'ffffffffffffffff', '0f0f0f0f0f0f0f0f', 'f0f0f0f0f0f0f0f0'].forEach((hash, i) => measurements.set(candidates[i].id, measurement({ dhash: hash })))
    const result = assignWithPhotoDesk({
      slides: [1, 2, 3, 4].map((position) => ({ position, headline: `s${position}` })),
      candidates,
      eligible: [
        score(1, 't1', 0.9), score(2, 't2', 0.88), score(3, 't3', 0.8), score(4, 't4', 0.78),
        score(3, 'o3', 0.75), score(4, 'o4', 0.74),
      ],
      analyses: [building('t1'), building('t2'), building('t3'), building('t4'), analysis('o3', { entities: ['Metro'] }), analysis('o4', { entities: ['Marina'] })],
      measurements,
      windowFor: () => WINDOW,
      requirements: [1, 2, 3, 4].map(generic),
      minScore: 0.5,
    })
    const bySlide = Object.fromEntries(result.assignments.map((assignment) => [assignment.slidePosition, assignment.candidateId]))
    expect(bySlide).toEqual({ 1: 't1', 2: 't2', 3: 'o3', 4: 'o4' })
    // The recorded score is the matcher's own, not the penalised one.
    expect(result.assignments.find((assignment) => assignment.slidePosition === 3)?.totalScore).toBe(0.75)
    expect([...result.penalised.keys()].sort()).toEqual([3, 4])
  })

  it('a slide no photo passed for is recorded with what was tried and why it failed', () => {
    const result = assignWithPhotoDesk({
      slides: [{ position: 2, headline: 'x' }],
      candidates: [candidate('blurry')],
      eligible: [score(2, 'blurry', 0.9)],
      analyses: [analysis('blurry')],
      measurements: new Map([['blurry', measurement({ sharpness: 20 })]]),
      windowFor: () => WINDOW,
      requirements: [generic(2)],
      minScore: 0.5,
    })
    expect(result.assignments).toEqual([])
    expect(result.records.get(2)).toEqual({
      outcome: 'no_photo_passed',
      considered: 1,
      rejected: [{ candidate_id: 'blurry', source_url: 'https://news.example/blurry', failed: ['sharpness'] }],
    })
  })

  it('ENG-2245 — a slide no photo reached says what was found and dropped before the checks, and why', () => {
    const result = assignWithPhotoDesk({
      slides: [{ position: 3, headline: 'x' }],
      candidates: [candidate('person'), candidate('weak')],
      eligible: [],
      analyses: [analysis('person'), analysis('weak')],
      measurements: new Map(),
      windowFor: () => WINDOW,
      requirements: [generic(3)],
      minScore: 0.5,
      screened: [
        { slidePosition: 3, candidateId: 'person', why: ['depicts_different_person_than_named'] },
        { slidePosition: 3, candidateId: 'weak', why: ['match_score_below_bar:0.31'] },
        { slidePosition: 4, candidateId: 'weak', why: ['match_score_below_bar:0.2'] },
      ],
    })
    expect(result.records.get(3)).toEqual({
      outcome: 'no_photo_passed',
      considered: 0,
      rejected: [],
      screened_out: 2,
      screened: [
        { candidate_id: 'person', source_url: 'https://news.example/person', why: ['depicts_different_person_than_named'] },
        { candidate_id: 'weak', source_url: 'https://news.example/weak', why: ['match_score_below_bar:0.31'] },
      ],
    })
  })
  it('ENG-2444 — a named-person slide\'s refused photos of people say what the matcher read, listed first (staging cdd9b9aa)', () => {
    // The Business Year's page for Mattar Al Tayer, as Google gave it on 27 Nov: its large images are other interviewees.
    const page = 'https://thebusinessyear.com/interview/mattar-al-tayer/?srsltid=AY6E962KRhAEndmAy_B40ClV1pqo_PdUK9V3uzxjbuVPUwZLgyRtuES8'
    const mattar: CarouselSubjectRequirement = {
      position: 2, kind: 'named_person', protectedEntities: ['Ministry', 'Energy', 'Al Nahda', 'Mattar Al Tayer'], identityEntities: ['Mattar Al Tayer'],
      storyEntities: ['Mattar Al Tayer'], requiresExactEvent: false, reasonCodes: [],
    }
    const stranger = { ...candidate('google-2-2'), sourceUrl: page }
    const reading: CarouselSlideImageScore = {
      slidePosition: 2, candidateId: 'google-2-2', semanticRelevance: 0.1, entityMatch: 0, sameEvent: false, totalScore: 0.12,
      namedPortraitReading: 0, rationale: 'This person is not Mattar Al Tayer.', reasonCodes: ['identity_evidence_unavailable'],
    }
    const result = assignWithPhotoDesk({
      slides: [{ position: 2, headline: 'Mattar Al Tayer’s RTA connection' }],
      candidates: [candidate('road'), stranger],
      eligible: [],
      analyses: [analysis('road', { depictsIdentifiablePeople: false, prominentPeople: 0 }), analysis('google-2-2', { entities: [], depictsIdentifiablePeople: true, prominentPeople: 1 })],
      measurements: new Map(),
      windowFor: () => WINDOW,
      requirements: [mattar],
      minScore: 0.5,
      scores: [reading],
      screened: [
        { slidePosition: 2, candidateId: 'road', why: ['match_score_below_bar:0.15'] },
        { slidePosition: 2, candidateId: 'google-2-2', why: ['identity_evidence_unavailable'] },
      ],
    })
    const record = result.records.get(2) as Extract<PhotoDeskRecord, { outcome: 'no_photo_passed' }>
    expect(record.screened).toEqual([
      {
        candidate_id: 'google-2-2', source_url: page, why: ['identity_evidence_unavailable'],
        reading: { entities: [], prominent_people: 1, identifiable_people: true, entity_match: 0, named_portrait: 0, rationale: 'This person is not Mattar Al Tayer.' },
      },
      { candidate_id: 'road', source_url: 'https://news.example/road', why: ['match_score_below_bar:0.15'] },
    ])
  })

  it('ENG-2444 review — refused photos the desk checked list people first too; a long reason is cut by characters; a pre-gate portrait is only a candidate', () => {
    const mattar: CarouselSubjectRequirement = {
      position: 2, kind: 'named_person', protectedEntities: ['Mattar Al Tayer'], identityEntities: ['Mattar Al Tayer'],
      storyEntities: ['Mattar Al Tayer'], requiresExactEvent: false, reasonCodes: [],
    }
    // Emoji take two UTF-16 units: a cut by units would keep fewer characters, or split one.
    const reason = '😀 ليس هو '.repeat(40)
    const pair = (candidateId: string, over: Partial<CarouselSlideImageScore> = {}): CarouselSlideImageScore => ({
      slidePosition: 2, candidateId, semanticRelevance: 0.2, entityMatch: 0, sameEvent: false, totalScore: 0.2, rationale: '', reasonCodes: [], ...over,
    })
    const scores = [pair('road-1'), pair('road-2'), pair('road-3'), pair('road-4'), pair('face', { namedPortrait: true, namedPortraitReading: 0.9, rationale: reason })]
    const result = assignWithPhotoDesk({
      slides: [{ position: 2, headline: 'Mattar Al Tayer' }],
      candidates: ['road-1', 'road-2', 'road-3', 'road-4', 'face'].map((id) => candidate(id)),
      eligible: scores,
      analyses: [...['road-1', 'road-2', 'road-3', 'road-4'].map((id) => analysis(id, { depictsIdentifiablePeople: false, prominentPeople: 0 })), analysis('face', { entities: [], depictsIdentifiablePeople: true, prominentPeople: 1 })],
      measurements: new Map(),
      windowFor: () => WINDOW,
      requirements: [mattar],
      minScore: 0.5,
      scores,
    })
    const record = result.records.get(2) as Extract<PhotoDeskRecord, { outcome: 'no_photo_passed' }>
    expect(record.rejected.map((entry) => entry.candidate_id)).toEqual(['face', 'road-1', 'road-2', 'road-3'])
    const reading = record.rejected[0].reading!
    expect(reading).toMatchObject({ named_portrait: 0.9, portrait_candidate: true })
    expect(reading).not.toHaveProperty('portrait')
    expect(Array.from(reading.rationale!)).toHaveLength(200)
    expect(reading.rationale).toBe(Array.from(reason).slice(0, 200).join(''))
  })
})

describe('ENG-983 — the same photo is used once in a deck', () => {
  it('files one picture at two sizes under one address; an image proxy under the picture it carries', () => {
    expect(photoUrlKey('https://www.thenationalnews.com/resizer/v2/TLPE.jpg?auth=abc&width=1200&height=630'))
      .toBe(photoUrlKey('https://thenationalnews.com/resizer/v2/TLPE.jpg?width=800'))
    expect(photoUrlKey('https://cdn.example/a.jpg')).not.toBe(photoUrlKey('https://cdn.example/b.jpg'))
    expect(photoUrlKey('https://site.example/_next/image?url=https%3A%2F%2Fcdn.example%2Fa.jpg&w=1080'))
      .toBe(photoUrlKey('https://cdn.example/a.jpg'))
    // Two different pictures through one proxy are two photos.
    expect(photoUrlKey('https://site.example/_next/image?url=https%3A%2F%2Fcdn.example%2Fa.jpg'))
      .not.toBe(photoUrlKey('https://site.example/_next/image?url=https%3A%2F%2Fcdn.example%2Fb.jpg'))
    // A query that NAMES the picture is kept: two different photos, two addresses.
    expect(photoUrlKey('https://img.example/image.php?id=1')).not.toBe(photoUrlKey('https://img.example/image.php?id=2'))
    expect(photoUrlKey('https://www.youtube.com/watch?v=A')).not.toBe(photoUrlKey('https://www.youtube.com/watch?v=B'))
    expect(photoUrlKey('https://encrypted-tbn0.gstatic.com/images?q=tbn:A')).not.toBe(photoUrlKey('https://encrypted-tbn0.gstatic.com/images?q=tbn:B'))
    // A signed storage link with a fresh token, and the khaleejtimes og:image rendition, are the same picture.
    expect(photoUrlKey('https://x.supabase.co/storage/v1/object/sign/b/p.jpg?token=one'))
      .toBe(photoUrlKey('https://x.supabase.co/storage/v1/object/sign/b/p.jpg?token=two'))
    expect(photoUrlKey('https://imgengine.khaleejtimes.com/k/a-org.jpg?width=1200&height=630&q=60&format=auto&ogImage=true&mode=fill&fill=blur'))
      .toBe(photoUrlKey('https://imgengine.khaleejtimes.com/k/a-org.jpg'))
    expect(photoUrlKey('not a url')).toBeUndefined()
    expect(photoUrlKey(undefined)).toBeUndefined()
  })

  it('groups by address even when the dHashes disagree (a blurred-fill letterbox), and by page only when a dHash is missing', () => {
    const far = 'ffffffffffffffff'
    const near = '0000000000000000'
    expect(duplicatePhotoGroups([
      { id: 'cover', dhash: near, imageUrl: 'https://cdn.example/street.jpg?w=1200', sourceUrl: 'https://news.example/a' },
      // The same picture fetched at another size, letterboxed: its dHash says "different".
      { id: 'resized', dhash: far, imageUrl: 'https://cdn.example/street.jpg?w=600&fill=blur', sourceUrl: 'https://other.example/b' },
      // Unmeasured, from the cover's own page: nothing can tell it apart from the cover.
      { id: 'unmeasured-same-page', imageUrl: 'https://cdn.example/hero-2.jpg', sourceUrl: 'https://news.example/a/' },
      // Measured, from the same page, a different picture: its dHash decides.
      { id: 'measured-same-page', dhash: 'f0f0f0f0f0f0f0f0', imageUrl: 'https://cdn.example/inline.jpg', sourceUrl: 'https://news.example/a' },
      { id: 'elsewhere', imageUrl: 'https://cdn.example/tower.jpg', sourceUrl: 'https://news.example/c' },
    ])).toEqual(new Map([
      ['cover', 'cover'],
      ['resized', 'cover'],
      ['unmeasured-same-page', 'cover'],
      ['measured-same-page', 'measured-same-page'],
      ['elsewhere', 'elsewhere'],
    ]))
  })

  it('an unmeasured photo never bridges two measured photos of one page that their dHashes keep apart (review, round 1)', () => {
    expect(duplicatePhotoGroups([
      { id: 'unmeasured', imageUrl: 'https://cdn.example/u.jpg', sourceUrl: 'https://news.example/a' },
      { id: 'measured-a', dhash: '0000000000000000', imageUrl: 'https://cdn.example/a.jpg', sourceUrl: 'https://news.example/a' },
      { id: 'measured-c', dhash: 'f0f0f0f0f0f0f0f0', imageUrl: 'https://cdn.example/c.jpg', sourceUrl: 'https://news.example/a' },
    ])).toEqual(new Map([['unmeasured', 'unmeasured'], ['measured-a', 'unmeasured'], ['measured-c', 'measured-c']]))
    // Unmeasured cited pages that differ only in their query are different stories.
    expect(duplicatePhotoGroups([
      { id: 'one', sourceUrl: 'https://spa.gov.sa/viewfullstory.php?newsid=1' },
      { id: 'two', sourceUrl: 'https://spa.gov.sa/viewfullstory.php?newsid=2' },
    ])).toEqual(new Map([['one', 'one'], ['two', 'two']]))
  })

  it('names every candidate that is a photo already on a slide: an operator\'s, its copies, and a repaint\'s kept photo', () => {
    const candidates = [
      { id: 'operator-photo-1', imageUrl: 'https://storage.example/mine.jpg' },
      { id: 'twin-of-operator', imageUrl: 'https://cdn.example/x.jpg' },
      { id: 'kept-elsewhere', imageUrl: 'https://cdn.example/kept.jpg?width=1200' },
      { id: 'free', imageUrl: 'https://cdn.example/free.jpg' },
    ]
    const groups = new Map([['operator-photo-1', 'operator-photo-1'], ['twin-of-operator', 'operator-photo-1'], ['kept-elsewhere', 'kept-elsewhere'], ['free', 'free']])
    expect(candidatesOfTakenPhotos({ groups, candidates, taken: ['operator-photo-1'], takenUrls: ['https://cdn.example/kept.jpg', undefined] }))
      .toEqual(new Set(['operator-photo-1', 'twin-of-operator', 'kept-elsewhere']))
    expect(candidatesOfTakenPhotos({ groups, candidates })).toEqual(new Set())
  })
})

describe('ENG-1841 — one place or thing on one slide, not two different photos of it', () => {
  const measurement = (dhash: string): CandidatePhotoMeasurement => ({
    width: 1600, height: 1067, dhash, sharpness: 800, window: WINDOW, coverScale: 0.89,
  })
  const analysis = (candidateId: string, over: Partial<CarouselImageAnalysis> = {}): CarouselImageAnalysis => ({
    candidateId, visualSummary: '', subjects: [], entities: [], depictsIdentifiablePeople: false,
    textDensity: 0, editorialPhoto: true, cropSuitability: 0.8, watermarked: false, ...over,
  })
  const candidate = (id: string): CarouselImageCandidate => ({ id, imageUrl: `https://cdn.example/${id}.jpg`, sourceUrl: `https://news.example/${id}` })
  const score = (slidePosition: number, candidateId: string, totalScore: number): CarouselSlideImageScore => ({
    slidePosition, candidateId, semanticRelevance: totalScore, entityMatch: 0.3, sameEvent: false, totalScore, rationale: '', reasonCodes: [],
  })
  const generic = (position: number): CarouselSubjectRequirement => ({ position, kind: 'generic', protectedEntities: [], storyEntities: [], requiresExactEvent: false, reasonCodes: [] })
  // Staging 7e722e6e (3 Nov), as the matcher read it: every photo's entity is "Bursa Malaysia".
  const bursa = ['Bursa Malaysia', 'Exchange Square']
  const analyses = [
    analysis('exterior', { entities: bursa }),
    analysis('exterior-2', { entities: bursa }),
    analysis('bull-entrance', { entities: ['Bursa Malaysia'] }),
    analysis('sign', { entities: ['Bursa Malaysia'] }),
    analysis('trading-floor', { entities: ['Bursa Malaysia'] }),
  ]
  const candidates = analyses.map((row) => candidate(row.candidateId))
  const hashes = ['0000000000000000', '00000000ffffffff', 'ffffffff00000000', 'ffffffffffffffff', '0f0f0f0f0f0f0f0f']
  const measurements = new Map(candidates.map((c, i) => [c.id, measurement(hashes[i])]))
  const assign = (sameScene?: string[][]) => assignWithPhotoDesk({
    slides: [1, 2, 3, 4].map((position) => ({ position, headline: `s${position}` })),
    candidates,
    eligible: [
      score(1, 'exterior', 0.8), score(2, 'exterior-2', 0.6), score(3, 'bull-entrance', 0.82), score(4, 'sign', 0.81),
      score(2, 'trading-floor', 0.55),
    ],
    analyses,
    measurements,
    windowFor: () => WINDOW,
    requirements: [1, 2, 3, 4].map(generic),
    minScore: 0.5,
    ...(sameScene ? { sameScene } : {}),
  })
  const bySlide = (result: ReturnType<typeof assign>) => Object.fromEntries(result.assignments.map((a) => [a.slidePosition, a.candidateId]))
  const bytes = (id: string) => Buffer.from(id)
  const run = (findRepeats: FindPhotoRepeats, more: { mustKeepPhoto?: (position: number) => boolean; deadlineAt?: number } = {}) => separateRepeatedScenes({
    first: assign(),
    assignmentsOf: (result) => result.assignments,
    reassign: (sameScene) => assign(sameScene),
    analyses,
    bytesOf: bytes,
    findRepeats,
    ...more,
  })

  it('without the check, the deck carries the building on slides 1 and 2 (what staging shipped)', () => {
    expect(bySlide(assign())).toEqual({ 1: 'exterior', 2: 'exterior-2', 3: 'bull-entrance', 4: 'sign' })
  })

  it('shows every placed photo with no recognizable person, once two are placed — whatever they are named (staging 825a4f86: "Bursa Malaysia" and "Exchange Square", one building)', () => {
    const suspects = suspectedSceneRepeats({
      assignments: [
        { slidePosition: 1, candidateId: 'exterior' }, { slidePosition: 3, candidateId: 'exterior-2' },
        { slidePosition: 2, candidateId: 'ceo' }, { slidePosition: 4, candidateId: 'port' },
      ],
      analyses: [
        analysis('exterior', { entities: ['Bursa Malaysia'] }), analysis('exterior-2', { entities: ['Exchange Square'] }),
        analysis('ceo', { entities: ['Datuk Fad'], depictsIdentifiablePeople: true }),
        analysis('port', { subjects: ['container port'] }),
      ],
    })
    expect(suspects.map((group) => group.map((a) => `${a.slidePosition}:${a.candidateId}`))).toEqual([['1:exterior', '3:exterior-2', '4:port']])
    // One person-free photo (the other a person) is no pair: no call.
    expect(suspectedSceneRepeats({
      assignments: [{ slidePosition: 1, candidateId: 'exterior' }, { slidePosition: 2, candidateId: 'ceo' }],
      analyses: [analysis('exterior'), analysis('ceo', { depictsIdentifiablePeople: true })],
    })).toEqual([])
  })

  it('a scene group is used once, with every copy of its photos; the next slide takes its next-best photo', () => {
    const groups = new Map([['exterior', 'exterior'], ['exterior-copy', 'exterior'], ['exterior-2', 'exterior-2'], ['sign', 'sign']])
    expect(mergeSameScene(groups, [['exterior', 'exterior-2']])).toEqual(new Map([
      ['exterior', 'exterior'], ['exterior-copy', 'exterior'], ['exterior-2', 'exterior'], ['sign', 'sign'],
    ]))
    const result = assign([['exterior', 'exterior-2']])
    expect(bySlide(result)).toEqual({ 1: 'exterior', 2: 'trading-floor', 3: 'bull-entrance', 4: 'sign' })
    // A different photo of the scene is not filed as a copy of the photo.
    expect(result.records.get(1)).not.toHaveProperty('duplicates')
  })

  it('the check is shown the suspected photos; a repeat it finds moves the later slide, recorded', async () => {
    const findRepeats = vi.fn<FindPhotoRepeats>(async () => ({ status: 'checked', repeats: [{ positions: [1, 2], subject: 'the same building exterior' }] }))
    const { result, record } = await run(findRepeats)
    expect(findRepeats).toHaveBeenCalledTimes(1)
    expect(findRepeats.mock.calls[0][0].map((photo) => photo.position)).toEqual([1, 2, 3, 4])
    expect(bySlide(result)).toEqual({ 1: 'exterior', 2: 'trading-floor', 3: 'bull-entrance', 4: 'sign' })
    expect(record).toEqual({
      status: 'checked',
      shown: [1, 2, 3, 4],
      repeats: [{ positions: [1, 2], subject: 'the same building exterior' }],
      groups: [['exterior', 'exterior-2']],
      moved: [{ position: 2, from: 'exterior-2', to: 'trading-floor', scene_repeat: { of: 1, avoided: 'exterior-2', subject: 'the same building exterior' } }],
    })
  })

  it('no repeat found, a check that cannot run, or a check that throws: the photos stay as placed', async () => {
    for (const findRepeats of [
      vi.fn<FindPhotoRepeats>(async () => ({ status: 'checked', repeats: [] })),
      vi.fn<FindPhotoRepeats>(async () => ({ status: 'unavailable', reason: 'timeout' })),
      vi.fn<FindPhotoRepeats>(async () => { throw new Error('boom') }),
    ]) {
      const { result, record } = await run(findRepeats)
      expect(bySlide(result)).toEqual({ 1: 'exterior', 2: 'exterior-2', 3: 'bull-entrance', 4: 'sign' })
      expect(record?.status).toMatch(/checked|unavailable/)
    }
  })

  it('a deck with no suspected pair makes no call; nor does a render too near its deadline', async () => {
    const findRepeats = vi.fn<FindPhotoRepeats>()
    const lone = await separateRepeatedScenes({
      first: assign(),
      assignmentsOf: (result) => result.assignments.slice(0, 1),
      reassign: () => { throw new Error('never') },
      analyses, bytesOf: bytes, findRepeats,
    })
    expect(lone.record).toBeUndefined()
    const late = await run(findRepeats, { deadlineAt: Date.now() + PHOTO_DESK_SCENE_CHECK_MIN_LEFT_MS - 1_000 })
    expect(late.record).toEqual({ status: 'skipped', shown: [1, 2, 3, 4], reason: 'no_time_left' })
    expect(findRepeats).not.toHaveBeenCalled()
  })

  it('on a "no illustrations" deck a slide is never left without a photo for it: the repeat stays', async () => {
    const findRepeats = vi.fn<FindPhotoRepeats>(async () => ({ status: 'checked', repeats: [{ positions: [3, 4] }] }))
    // Slides 3 and 4 have no other passing photo: separating them leaves one empty.
    const { result, record } = await run(findRepeats, { mustKeepPhoto: () => true })
    expect(bySlide(result)).toEqual({ 1: 'exterior', 2: 'exterior-2', 3: 'bull-entrance', 4: 'sign' })
    expect(record).toMatchObject({ status: 'checked', groups: [], moved: [], kept: 'no_other_photo' })
    // Where the slide may be artwork, it goes without the photo.
    const free = await run(findRepeats)
    expect(free.record).toMatchObject({ moved: [{ position: 4, from: 'sign', to: null, scene_repeat: { of: 3, avoided: 'sign' } }] })
  })

  it('review: a slide OUTSIDE the repeat that the re-run leaves without a photo also counts — kept on a "no illustrations" deck, recorded otherwise', async () => {
    // A on 1 (0.9), B on 2 (0.8), C on 3 (0.7) and also fit for 2 (0.75): separating 1 and 2 hands C to
    // slide 2 and leaves slide 3 with nothing.
    const three = ['a', 'b', 'c'].map((id) => analysis(id, { entities: ['Exchange Square'] }))
    const assignThree = (sameScene?: string[][]) => assignWithPhotoDesk({
      slides: [1, 2, 3].map((position) => ({ position, headline: `s${position}` })),
      candidates: ['a', 'b', 'c'].map(candidate),
      eligible: [score(1, 'a', 0.9), score(2, 'b', 0.8), score(3, 'c', 0.7), score(2, 'c', 0.75)],
      analyses: three,
      measurements: new Map([['a', measurement(hashes[0])], ['b', measurement(hashes[1])], ['c', measurement(hashes[2])]]),
      windowFor: () => WINDOW,
      requirements: [1, 2, 3].map(generic),
      minScore: 0.5,
      ...(sameScene ? { sameScene } : {}),
    })
    const findRepeats = vi.fn<FindPhotoRepeats>(async () => ({ status: 'checked', repeats: [{ positions: [1, 2] }] }))
    const go = (mustKeepPhoto?: (position: number) => boolean) => separateRepeatedScenes({
      first: assignThree(), assignmentsOf: (result) => result.assignments, reassign: assignThree,
      analyses: three, bytesOf: bytes, findRepeats, ...(mustKeepPhoto ? { mustKeepPhoto } : {}),
    })
    const kept = await go(() => true)
    expect(bySlide(kept.result)).toEqual({ 1: 'a', 2: 'b', 3: 'c' })
    expect(kept.record).toMatchObject({ kept: 'no_other_photo' })
    const free = await go()
    expect(bySlide(free.result)).toEqual({ 1: 'a', 2: 'c' })
    expect(free.record).toMatchObject({
      groups: [['a', 'b']],
      moved: [
        { position: 2, from: 'b', to: 'c', scene_repeat: { of: 1, avoided: 'b' } },
        { position: 3, from: 'c', to: null },
      ],
    })
    expect((free.record as { moved: Array<Record<string, unknown>> }).moved[1]).not.toHaveProperty('scene_repeat')
  })
})


describe('ENG-1893 — a several-panel slide takes further photos the desk passed for it', () => {
  const verdict = (slidePosition: number, candidateId: string, pass = true) => ({ slidePosition, candidateId, pass, failed: pass ? [] : ['size' as const], checks: {} })
  const score = (slidePosition: number, candidateId: string, totalScore: number) => ({ slidePosition, candidateId, totalScore })
  const base = {
    assignments: [{ slidePosition: 1, candidateId: 'video-still-1' }, { slidePosition: 2, candidateId: 'web-1' }],
    extraCount: (position: number) => (position === 1 ? 2 : 0),
    samePhoto: new Map<string, string>(),
    deckGroups: new Map<string, string>(),
    isStill: (id: string) => id.startsWith('video-still-'),
  }

  it('three panels, three different stills: the stills first, best score first, then other passing photos', () => {
    const picks = pickExtraPanelPhotos({
      ...base,
      verdicts: [verdict(1, 'video-still-1'), verdict(1, 'web-9'), verdict(1, 'video-still-2'), verdict(1, 'video-still-3')],
      eligible: [score(1, 'video-still-1', 0.9), score(1, 'web-9', 0.95), score(1, 'video-still-2', 0.6), score(1, 'video-still-3', 0.7)],
    })
    expect(picks.get(1)).toEqual(['video-still-3', 'video-still-2'])
    // A web photo takes a panel when the stills run out.
    const fewer = pickExtraPanelPhotos({ ...base, verdicts: [verdict(1, 'video-still-2'), verdict(1, 'web-9')], eligible: [score(1, 'video-still-2', 0.6), score(1, 'web-9', 0.95)] })
    expect(fewer.get(1)).toEqual(['video-still-2', 'web-9'])
  })

  it('never a copy of a photo on the slide, a photo or scene another slide shows, or one the desk or the subject gate refused', () => {
    const picks = pickExtraPanelPhotos({
      ...base,
      verdicts: [
        verdict(1, 'video-still-2'), // a near-duplicate (dHash) of the main still
        verdict(1, 'video-still-3'), // the same scene as slide 2's photo (ENG-1841)
        verdict(1, 'video-still-4', false), // refused by the desk for this slide
        verdict(1, 'video-still-5'), // the subject gate never admitted this pair
        verdict(2, 'video-still-6'), // passed for ANOTHER slide only
        verdict(1, 'web-1'), // the photo slide 2 shows
        verdict(1, 'video-still-7'),
        verdict(1, 'operator-photo-1'),
      ],
      eligible: ['video-still-2', 'video-still-3', 'video-still-4', 'video-still-7', 'web-1', 'operator-photo-1'].map((id) => score(1, id, 0.8)).concat([score(2, 'video-still-6', 0.9)]),
      samePhoto: new Map([['video-still-2', 'video-still-1']]),
      deckGroups: new Map([['video-still-2', 'video-still-1'], ['video-still-3', 'web-1']]),
      excluded: new Set(['operator-photo-1']),
    })
    // still-7 first (unused, nothing like it on the deck); then, short a panel, still-3 — a still of the
    // video another slide's scene shows — rather than the main still twice (ENG-1893, 6 Nov). Never the
    // dHash copy, the refused or unadmitted ones, a web photo another slide shows, or the operator's.
    expect(picks.get(1)).toEqual(['video-still-7', 'video-still-3'])
  })

  it('ENG-2385 — a portrait never shares panels with an event photo, nor takes a panel from a second one', () => {
    const portrait = (id: string, total: number) => ({ ...score(1, id, total), reasonCodes: ['named_person_portrait'] })
    const verdicts = [verdict(1, 'video-still-1'), verdict(1, 'face'), verdict(1, 'event-2'), verdict(1, 'face-2')]
    const trace = new Map()
    // An event photo first: only event photos beside it, however well the portraits score.
    expect(pickExtraPanelPhotos({ ...base, verdicts, eligible: [score(1, 'video-still-1', 0.7), portrait('face', 0.99), score(1, 'event-2', 0.6), portrait('face-2', 0.98)], trace }).get(1)).toEqual(['event-2'])
    expect(trace.get(1).skipped).toEqual(expect.arrayContaining([{ id: 'face', why: 'portrait_beside_event_photo' }]))
    // A portrait first: only portraits beside it.
    expect(pickExtraPanelPhotos({ ...base, verdicts, eligible: [portrait('video-still-1', 0.7), portrait('face', 0.9), score(1, 'event-2', 0.95)] }).get(1)).toEqual(['face'])
  })

  it('ENG-1893 — the trace says what each slide wanted, took, and why every other photo checked for it was passed over', () => {
    const trace = new Map()
    pickExtraPanelPhotos({
      ...base,
      verdicts: [verdict(1, 'video-still-2'), verdict(1, 'video-still-3'), verdict(1, 'video-still-4', false), verdict(1, 'video-still-5'), verdict(1, 'web-1'), verdict(1, 'video-still-7')],
      eligible: ['video-still-2', 'video-still-3', 'video-still-4', 'video-still-7', 'web-1'].map((id) => score(1, id, 0.8)),
      samePhoto: new Map([['video-still-2', 'video-still-1']]),
      deckGroups: new Map([['video-still-2', 'video-still-1'], ['video-still-3', 'web-1']]),
      trace,
    })
    const one = trace.get(1)
    expect(one).toMatchObject({ want: 2, chosen: ['video-still-7', 'video-still-3'], reused_from_other_slides: ['video-still-3'] })
    const why = Object.fromEntries(one.skipped.map((entry: { id: string; why: string }) => [entry.id, entry.why]))
    expect(why).toMatchObject({
      'video-still-2': 'same_photo_on_slide',
      'video-still-5': 'not_admitted',
      'web-1': 'on_another_slide',
    })
    expect(why['video-still-3']).toBeUndefined()
    expect(why['video-still-4']).toMatch(/^failed:/)
    expect(trace.has(2)).toBe(false)
  })

  it('ENG-1893 — "other moments, same shot": a slide short of photos takes other moments of its own shot, then of another slide\'s; never a frame shown twice, never within 10 s', () => {
    // Static podcast camera: stills 1–4 are one shot (dHash), 5–6 another; slide 2 shows still-5.
    const moments: Record<string, number> = { 'video-still-1': 188, 'video-still-2': 1262, 'video-still-3': 1266, 'video-still-4': 3782, 'video-still-5': 2552, 'video-still-6': 4201 }
    const shot = new Map([['video-still-2', 'video-still-1'], ['video-still-3', 'video-still-1'], ['video-still-4', 'video-still-1'], ['video-still-6', 'video-still-5']])
    const trace = new Map()
    const ids = ['video-still-2', 'video-still-3', 'video-still-4', 'video-still-6', 'web-1']
    const picks = pickExtraPanelPhotos({
      ...base,
      assignments: [{ slidePosition: 1, candidateId: 'video-still-1' }, { slidePosition: 2, candidateId: 'video-still-5' }],
      extraCount: (position: number) => (position === 1 ? 2 : 1),
      verdicts: [...ids.map((id) => verdict(1, id)), verdict(2, 'video-still-6'), verdict(2, 'video-still-4')],
      eligible: [...ids.map((id) => score(1, id, 0.8)), score(2, 'video-still-6', 0.8), score(2, 'video-still-4', 0.7)],
      samePhoto: shot,
      deckGroups: shot,
      momentOf: (id: string) => moments[id],
      trace,
    })
    // Slide 1: its own shot's other moments; 1266 is within 10 s of 1262, so 3782 instead.
    expect(picks.get(1)).toEqual(['video-still-2', 'video-still-4'])
    expect(trace.get(1).other_moments).toEqual(['video-still-2', 'video-still-4'])
    // Slide 2: its own shot (still-6); still-4 is already shown on slide 1.
    expect(picks.get(2)).toEqual(['video-still-6'])
    // A web photo is never an "other moment": no momentOf, the old rule.
    expect(Object.values(picks).flat()).not.toContain('web-1')
    // Without momentOf, the old behaviour: no same-shot frames.
    expect(pickExtraPanelPhotos({
      ...base,
      assignments: [{ slidePosition: 1, candidateId: 'video-still-1' }],
      verdicts: [verdict(1, 'video-still-2')],
      eligible: [score(1, 'video-still-2', 0.8)],
      samePhoto: shot,
      deckGroups: shot,
    }).size).toBe(0)
  })

  it('ENG-1893 (production 6ececd2b) — every still is on another slide: a slide reuses other slides\' stills, never its own frame three times', () => {
    // 8 stills of one podcast, 7 three-panel slides. Slide 1 takes two stills; slides 2–4 have only
    // stills other slides show. Slide 5's main photo is a web photo; its panels take stills too.
    const moments: Record<string, number> = { 'video-still-1': 100, 'video-still-2': 700, 'video-still-3': 1300, 'video-still-4': 1900, 'video-still-5': 2500, 'video-still-6': 3100, 'video-still-7': 3700, 'video-still-8': 4300 }
    const stills = Object.keys(moments)
    const mains = ['video-still-8', 'video-still-2', 'video-still-1', 'video-still-5', 'web-erau']
    const trace = new Map()
    const picks = pickExtraPanelPhotos({
      ...base,
      assignments: mains.map((candidateId, index) => ({ slidePosition: index + 1, candidateId })),
      extraCount: () => 2,
      verdicts: mains.flatMap((_, index) => [...stills, 'web-erau'].map((id) => verdict(index + 1, id))),
      eligible: mains.flatMap((_, index) => [...stills, 'web-erau'].map((id) => score(index + 1, id, 0.8))),
      momentOf: (id: string) => moments[id],
      trace,
    })
    for (const [position, main] of mains.entries()) {
      const panels = [main, ...(picks.get(position + 1) ?? [])]
      // Three panels, three different frames, on every slide.
      expect(panels).toHaveLength(3)
      expect(new Set(panels).size).toBe(3)
    }
    // Slide 1 had unused stills; the later slides reuse ones other slides show, least-shown first.
    expect(trace.get(1).reused_from_other_slides).toBeUndefined()
    expect(trace.get(3).reused_from_other_slides?.length).toBeGreaterThan(0)
    // A web photo is never reused onto another slide's panels.
    expect([...picks.values()].flat()).not.toContain('web-erau')
  })

  it('ENG-1893 (production 5e161ad3) — 8 stills of ONE camera shot for 7 three-panel slides: every slide shows 3 different moments, never one frame twice', () => {
    // A static podcast camera: every still is a dHash twin of every other (one `samePhoto` group), and
    // every still is some slide's main photo or already in a panel — so the only further photos left are
    // other moments of the same shot that other slides show.
    const moments: Record<string, number> = { 'video-still-1': 117, 'video-still-2': 700, 'video-still-3': 1300, 'video-still-4': 1900, 'video-still-5': 2500, 'video-still-6': 3100, 'video-still-7': 3700, 'video-still-8': 4300 }
    const stills = Object.keys(moments)
    const oneShot = new Map(stills.map((id) => [id, 'video-still-1']))
    const mains = ['video-still-8', 'video-still-1', 'video-still-5', 'video-still-3', 'video-still-5', 'video-still-6']
    const trace = new Map()
    const picks = pickExtraPanelPhotos({
      ...base,
      assignments: mains.map((candidateId, index) => ({ slidePosition: index + 1, candidateId })),
      extraCount: () => 2,
      verdicts: mains.flatMap((_, index) => stills.map((id) => verdict(index + 1, id))),
      eligible: mains.flatMap((_, index) => stills.map((id) => score(index + 1, id, 0.8))),
      samePhoto: oneShot,
      deckGroups: oneShot,
      momentOf: (id: string) => moments[id],
      trace,
    })
    for (const [position, main] of mains.entries()) {
      const panels = [main, ...(picks.get(position + 1) ?? [])]
      expect(panels, `slide ${position + 1}`).toHaveLength(3)
      expect(new Set(panels).size, `slide ${position + 1}`).toBe(3)
      // Never within 10 s of another still on the slide.
      const at = panels.map((id) => moments[id]).sort((a, b) => a - b)
      for (let i = 1; i < at.length; i++) expect(at[i] - at[i - 1]).toBeGreaterThanOrEqual(10)
    }
    // The trace names the same-shot reuse, and no slide is short.
    expect([...trace.values()].some((entry) => entry.reused_same_shot?.length)).toBe(true)
    expect([...trace.values()].every((entry) => entry.short_by === undefined)).toBe(true)
  })

  it('ENG-1893 — still too few photos: the trace says how many panels are short (the stack draws fewer, larger panels)', () => {
    const trace = new Map()
    pickExtraPanelPhotos({ ...base, verdicts: [verdict(1, 'video-still-2')], eligible: [score(1, 'video-still-2', 0.8)], trace })
    expect(trace.get(1)).toMatchObject({ want: 2, chosen: ['video-still-2'], short_by: 1 })
  })

  it('one passing photo only: no further photo (the main one repeats in every panel); a photo one slide takes is off the next', () => {
    expect(pickExtraPanelPhotos({ ...base, verdicts: [verdict(1, 'video-still-1')], eligible: [score(1, 'video-still-1', 0.9)] }).size).toBe(0)
    const both = pickExtraPanelPhotos({
      ...base,
      extraCount: () => 1,
      verdicts: [verdict(1, 'video-still-3'), verdict(2, 'video-still-3'), verdict(2, 'video-still-4')],
      eligible: [score(1, 'video-still-3', 0.7), score(2, 'video-still-3', 0.9), score(2, 'video-still-4', 0.5)],
    })
    expect(both.get(1)).toEqual(['video-still-3'])
    expect(both.get(2)).toEqual(['video-still-4'])
  })
})

describe('ENG-2444 — a page portrait records the second site that confirmed it', () => {
  it('records the other photo and its site; any other placement records none', () => {
    const assignment = { candidateId: 'visual-search-image-google-2-2', totalScore: 0.63, semanticRelevance: 0.7, entityMatch: 0, sameEvent: false }
    const candidate = { sourceUrl: 'https://thebusinessyear.com/interview/mattar-al-tayer/', imageUrl: 'https://tbywordpress.s3.eu-west-2.amazonaws.com/m.jpg', outlet: 'The Business Year' }
    const record = placedPhotoRecord({ assignment: { ...assignment, corroboratedBy: { candidateId: 'visual-search-image-google-2-5', site: 'gulfnews.com' } }, candidate, verdict: undefined })
    expect(record).toMatchObject({ corroborated_by: { candidate_id: 'visual-search-image-google-2-5', site: 'gulfnews.com' } })
    expect(placedPhotoRecord({ assignment, candidate, verdict: undefined })).not.toHaveProperty('corroborated_by')
  })
})

describe('ENG-1978 — a placed photo always records the outlet it is credited to', () => {
  const assignment = { candidateId: 'verified-source-image-2', totalScore: 0.71, semanticRelevance: 0.8, entityMatch: 1, sameEvent: false }
  const cited = {
    sourceUrl: 'https://cyprus-mail.com/2026/11/05/portugals-ronaldo-announces-international-retirement',
    imageUrl: 'https://cyprus-mail.com/wp-content/uploads/2026/11/RONALDO.jpg',
    sourceName: 'cyprus-mail.com',
  }
  const outletOf = (deskRecord: ReturnType<typeof placedPhotoRecord>) => (deskRecord.outcome === 'placed' ? deskRecord.outlet : 'not placed')

  it('a cited article photo (prod 22c79ae2: outlet was null) records the source name, else the site', () => {
    expect(outletOf(placedPhotoRecord({ assignment, candidate: cited, verdict: undefined }))).toBe('cyprus-mail.com')
    expect(placedPhotoOutlet({ ...cited, sourceName: 'Photo: Cyprus Mail' })).toBe('Cyprus Mail')
    expect(placedPhotoOutlet({ ...cited, sourceName: undefined, sourceUrl: 'https://www.cyprus-mail.com/a' })).toBe('cyprus-mail.com')
  })

  it('the search\'s outlet wins; the operator\'s own photo records none unless it is a kept web photo', () => {
    expect(placedPhotoOutlet({ ...cited, outlet: 'A / Wikimedia Commons, CC BY 2.0' })).toBe('A / Wikimedia Commons, CC BY 2.0')
    expect(outletOf(placedPhotoRecord({ assignment, candidate: { ...cited, sourceName: 'Operator-supplied photo' }, verdict: undefined, operatorSupplied: true }))).toBeUndefined()
    expect(placedPhotoOutlet({ ...cited, sourceName: 'Photo: thestar.com.my', kept: true }, true)).toBe('thestar.com.my')
  })

  it('no name and an unreadable page address → no outlet rather than a made-up one', () => {
    expect(placedPhotoOutlet({ sourceUrl: 'not a url', sourceName: '  ' })).toBeUndefined()
  })
})

describe('ENG-2402 — a real portrait is not held back because another slide could take it', () => {
  // Staging piece 5dd61d9c, render 8009b849 (26 Nov): slide 1 names Francis Halzen and his Nobel prize, slide 2 names him
  // too. Two real portraits of him passed for slide 1; slide 2 took one (nobelprize.org's photo gallery, 0.776), and both
  // were held back from slide 1, which got a held AI likeness. The render keeps one of the two addresses; the second
  // portrait's is not on the record.
  const halzen = 'Francis Halzen'
  const requirement = (position: number, requiresExactEvent: boolean): CarouselSubjectRequirement => ({
    position, kind: 'named_person', protectedEntities: [halzen], identityEntities: [halzen], storyEntities: [halzen],
    requiresExactEvent, ...(requiresExactEvent ? { eventLabel: 'award' } : {}), reasonCodes: [],
  })
  const requirements = [requirement(1, true), requirement(2, false), requirement(3, false)]
  const slides = [
    { position: 1, headline: 'Francis Halzen wins the 2026 Nobel Prize in Physics' },
    { position: 2, headline: 'Halzen built IceCube, a neutrino detector under the South Pole ice' },
    { position: 3, headline: 'What the prize means for neutrino astronomy' },
  ]
  const gallery: CarouselImageCandidate & { pageText: string } = {
    id: 'visual-search-image-1', imageUrl: 'https://www.nobelprize.org/images/halzen-portrait.jpg',
    sourceUrl: 'https://www.nobelprize.org/prizes/physics/2026/halzen/photo-gallery/', sourceName: 'nobelprize.org', pageText: 'Francis Halzen – Photo gallery – NobelPrize.org',
  }
  const second: CarouselImageCandidate & { pageText: string } = {
    id: 'visual-search-image-2', imageUrl: 'https://news.wisc.edu/halzen.jpg', sourceUrl: 'https://news.wisc.edu/francis-halzen/', pageText: 'Francis Halzen, IceCube principal investigator',
  }
  const analysis = (candidateId: string): CarouselImageAnalysis => ({
    candidateId, visualSummary: 'a man smiling at the camera', subjects: ['man'], entities: [halzen], depictsIdentifiablePeople: true,
    prominentPeople: 1, textDensity: 0, editorialPhoto: true, cropSuitability: 0.8, watermarked: false,
  })
  const pair = (slidePosition: number, candidateId: string, totalScore: number, portrait = false): CarouselSlideImageScore => ({
    slidePosition, candidateId, semanticRelevance: totalScore, entityMatch: portrait ? 0.4 : 1, sameEvent: false, totalScore, rationale: '',
    reasonCodes: portrait ? ['named_person_portrait'] : ['exact_named_entity_match'],
  })
  const measured = (ids: string[]) => new Map(ids.map((id, index) => [id, {
    width: 1600, height: 1067, dhash: index === 0 ? '0f0f0f0f0f0f0f0f' : 'f0f0f0f0f0f0f0f0', sharpness: 800, window: WINDOW, coverScale: 0.89,
  } satisfies CandidatePhotoMeasurement]))
  const desk = (candidates: Array<CarouselImageCandidate & { pageText: string }>, deskSlides = slides) => (pairs: CarouselSlideImageScore[]) => assignWithPhotoDesk({
    slides: deskSlides, candidates, eligible: pairs, analyses: candidates.map((candidate) => analysis(candidate.id)),
    measurements: measured(candidates.map((candidate) => candidate.id)), windowFor: () => WINDOW, requirements, minScore: 0.5,
  })
  const placed = (assignments: Array<{ slidePosition: number; candidateId: string; reasonCodes: string[] }>) => assignments
    .map((entry) => `${entry.slidePosition}:${entry.candidateId}${entry.reasonCodes.includes('named_person_portrait') ? ' (portrait)' : ''}`)

  it('Halzen: slide 2 keeps the photo it took, and slide 1 takes the other real portrait', () => {
    const eligible = [pair(1, gallery.id, 0.8, true), pair(1, second.id, 0.78, true), pair(2, gallery.id, 0.776), pair(2, second.id, 0.7)]
    const { desk: dealt, others } = dealDeskThenOthers({ eligible, deskPositions: new Set([1, 2, 3]), deal: desk([gallery, second]) })
    expect(placed(dealt.assignments)).toEqual(['1:visual-search-image-2 (portrait)', '2:visual-search-image-1'])
    expect(dealt.records.get(1)).toMatchObject({ outcome: 'placed', candidate_id: second.id })
    expect(others).toEqual([])
  })

  it('a portrait still never takes the one photo another slide takes, nor a copy of it', () => {
    const eligible = [pair(1, gallery.id, 0.8, true), pair(2, gallery.id, 0.776)]
    expect(placed(dealDeskThenOthers({ eligible, deskPositions: new Set([1, 2, 3]), deal: desk([gallery]) }).desk.assignments)).toEqual(['2:visual-search-image-1'])
    // The second portrait is a copy of the gallery's photo (one dHash): one use between them.
    const copy = { ...second, id: 'copy-of-gallery' }
    const same = (pairs: CarouselSlideImageScore[]) => assignWithPhotoDesk({
      slides, candidates: [gallery, copy], eligible: pairs, analyses: [analysis(gallery.id), analysis(copy.id)],
      measurements: new Map([[gallery.id, measured([gallery.id]).get(gallery.id)!], [copy.id, measured([copy.id]).get(copy.id)!]]), windowFor: () => WINDOW, requirements, minScore: 0.5,
    })
    expect(placed(same([pair(1, copy.id, 0.9, true), pair(2, gallery.id, 0.776)]).assignments)).toEqual(['2:visual-search-image-1'])
  })

  it('a slide off the desk, dealt after it, keeps the photo it would get; a portrait takes only what it would not', () => {
    const offDesk = (desk: { assignments: CarouselImageAssignment[]; duplicates: Map<string, string> }) => {
      const used = new Set(desk.assignments.map((entry) => desk.duplicates.get(entry.candidateId) ?? entry.candidateId))
      return assignCarouselImages([slides[1]], [gallery, second].filter((candidate) => !used.has(candidate.id)), [pair(2, gallery.id, 0.776), pair(2, second.id, 0.7)])
    }
    const deskOnly = desk([gallery, second], [slides[0]])
    const both = dealDeskThenOthers({ eligible: [pair(1, gallery.id, 0.8, true), pair(1, second.id, 0.78, true), pair(2, gallery.id, 0.776), pair(2, second.id, 0.7)], deskPositions: new Set([1]), deal: deskOnly, dealOthers: offDesk })
    expect([...placed(both.desk.assignments), ...placed(both.others)]).toEqual(['1:visual-search-image-2 (portrait)', '2:visual-search-image-1'])
    const one = dealDeskThenOthers({ eligible: [pair(1, gallery.id, 0.8, true), pair(2, gallery.id, 0.776)], deskPositions: new Set([1]), deal: deskOnly, dealOthers: offDesk })
    expect([...placed(one.desk.assignments), ...placed(one.others)]).toEqual(['2:visual-search-image-1'])
  })

  it('a portrait\'s further panels are filled after every other slide\'s', () => {
    const verdict = (slidePosition: number, candidateId: string) => ({ slidePosition, candidateId, pass: true, failed: [], checks: {} })
    const picks = pickExtraPanelPhotos({
      assignments: [{ slidePosition: 1, candidateId: 'face' }, { slidePosition: 2, candidateId: 'event' }],
      extraCount: () => 1,
      verdicts: [verdict(1, 'face-2'), verdict(2, 'face-2')],
      eligible: [{ ...pair(1, 'face', 0.9, true) }, { ...pair(1, 'face-2', 0.9, true) }, pair(2, 'event', 0.8), pair(2, 'face-2', 0.7)],
      samePhoto: new Map(), deckGroups: new Map(), isStill: () => false,
    })
    expect(picks.get(2)).toEqual(['face-2'])
    expect(picks.get(1) ?? []).not.toContain('face-2')
  })
})

describe('ENG-2402 — the desk takes the same strict short name on an ordinary named-person slide', () => {
  // Staging painted render b569c66f (26 Nov), piece 5dd61d9c slide 2 ("Rupa Biswas Sen sang Aaj Shanibar at the 1982
  // recording session for Disco Jazz"), its stored requirement: four real photos of her passed the gate and the desk
  // refused all four as `right_person`, two of them from pages naming her "Rupa Biswas" only. The render keeps their
  // addresses, not their words: the titles below are written from those addresses.
  const rupa = 'Rupa Biswas Sen'
  const slide2: Pick<CarouselSubjectRequirement, 'kind' | 'identityEntities' | 'entityKinds' | 'protectedEntities' | 'storyEntities'> = {
    kind: 'named_person', identityEntities: [rupa], protectedEntities: [rupa, 'Aaj Shanibar', 'Disco Jazz'], storyEntities: [rupa, 'Aaj Shanibar', 'Disco Jazz'],
    entityKinds: { [carouselEntityKey(rupa)]: 'person', [carouselEntityKey('Aaj Shanibar')]: 'other', [carouselEntityKey('Disco Jazz')]: 'other' },
  }
  const check = (pageText: string, read: string[], requirement = slide2, named = rupa) => rightPersonCheck({
    requirement: { ...requirement, identityEntities: [named], protectedEntities: [named, ...requirement.protectedEntities.slice(1)] },
    analysis: { entities: read, depictsIdentifiablePeople: true }, entityMatch: 1, pageText,
  })
  const theWeek = 'A song’s 44-year wait: how Rupa Biswas went from a Salt Lake loft to GTA 6'
  const indianExpress = 'GTA 6: Rupa Biswas’ Aaj Shanibar comeback'

  it.each([[theWeek], [indianExpress]])('takes the page "%s" for her, read by either name, and holds it for a person\'s check', (page) => {
    expect(check(page, ['Rupa Biswas'])).toEqual({ pass: true, code: PERSON_NAMED_BY_SHORT_NAME })
    expect(check(page, ['Rupa Biswas Sen'])).toEqual({ pass: true, code: PERSON_NAMED_BY_SHORT_NAME })
  })

  it('a page with her whole name passes as before, with no hold', () => {
    expect(check('Rupa Biswas Sen sang Aaj Shanibar', ['Rupa Biswas'])).toEqual({ pass: true, code: 'page_text_and_matcher_agree' })
    expect(check('Rupa Biswas Sen sang Aaj Shanibar', ['Rupa Biswas Sen'])).toEqual({ pass: true, code: 'page_text_and_matcher_agree' })
  })

  // The review of PR 2817: namesakes a short form lets through are placed, but held, never passed silently.
  it.each([
    ['John Quincy Adams', 'John Adams, second president', ['John Adams']],
    ['John Paul Jones', 'John Paul visits Poland', ['John Paul']],
    ['Mohammed Ali Khan', 'Mohammed Ali in the ring, 1974', ['Mohammed Ali']],
    ['John Paul Smith', 'John Smith, plumber', ['John Smith']],
    ['Rupa Biswas Sen', 'Rupa Biswas, 34, a nurse from Howrah', ['Rupa Biswas']],
  ])('%s on "%s" is held for a person\'s check', (named, page, read) => {
    expect(check(page, read, slide2, named)).toEqual({ pass: true, code: PERSON_NAMED_BY_SHORT_NAME })
  })

  it.each([
    ['Rupa Biswas Sen', 'Rupa Biswas Roy, singer', ['Rupa Biswas']],
    ['Rupa Biswas Sen', 'Rupa Biswas Roy, singer', ['Rupa Biswas Sen']],
    ['Rupa Biswas Sen', 'Rupa Sen Gupta portrait', ['Rupa Sen']],
    ['Rupa Biswas Sen', 'Rupa Biswas Bengali Disco Classic', ['Rupa Biswas']],
    ['Rupa Biswas Sen', 'Mita Biswas Sen sings', ['Rupa Biswas']],
    ['Rupa Biswas Sen', theWeek, ['Mita Biswas Sen']],
    ['Rupa Biswas Sen', 'Biswas Sen portrait', ['Biswas Sen']],
    ['Donald John Trump', 'Donald John Trump Jr. speaks at a rally', ['Donald Trump']],
    ['Donald John Trump', 'Donald John Trump Jr. speaks at a rally', ['Donald John Trump']],
    ['Martin Luther King', 'Martin Luther King Jr portrait', ['Martin Luther King']],
    ['John F Kennedy', 'John F. Kennedy Jr. portrait', ['John F Kennedy']],
    ['Kim Jong Un', 'Kim Jong Il official portrait', ['Kim Jong Un']],
    ['Kim Jong Un', 'Kim Jong portrait', ['Kim Jong']],
    ['Lee Hsien Loong', 'Lee Hsien Yang portrait', ['Lee Hsien Loong']],
    ['George Herbert Walker Bush', 'George Walker Bush portrait', ['George Walker Bush']],
    ['George W Bush', 'George W. Romney portrait', ['George W Bush']],
    ['Ludwig van Beethoven', 'Ludwig Beethoven portrait', ['Ludwig Beethoven']],
    ['Rupa Biswas Sen', 'Rupa Biswas de Souza poses', ['Rupa Biswas']],
    ['Maria Elena Garcia', 'Maria Garcia de la Cruz at the summit', ['Maria Garcia']],
    ['Pope John Paul', 'Pope John Paul II in Krakow', ['John Paul']],
  ])('still refuses %s on the page "%s", read as %j', (named, page, read) => {
    expect(check(page, read, slide2, named).pass).toBe(false)
  })

  it('the page\'s own address may refuse a short form it runs on into another word', () => {
    const at = (sourceUrl: string) => rightPersonCheck({ requirement: slide2, analysis: { entities: ['Rupa Biswas'], depictsIdentifiablePeople: true }, entityMatch: 1, pageText: 'Rupa Biswas speaks', addresses: sourceUrl })
    expect(at('/people/rupa-biswas-roy-profile').pass).toBe(false)
    expect(at('/leisure/society/2026/11/23/a-songs-44-year-wait-how-rupa-biswas-went-from-a-salt-lake-loft-to-gta-6.html')).toEqual({ pass: true, code: PERSON_NAMED_BY_SHORT_NAME })
    // "aaj" is a word of the slide's own "Aaj Shanibar".
    expect(at('/article/cities/kolkata/gta-6-rupa-biswas-aaj-shanibar-comeback-10976298/lite/')).toEqual({ pass: true, code: PERSON_NAMED_BY_SHORT_NAME })
  })

  // The re-review of PR 2817.
  it('the page\'s words alone say whether the whole name is there: an address with it never lets a longer name past', () => {
    const on = (pageText: string, sourceUrl: string) => rightPersonCheck({ requirement: slide2, analysis: { entities: ['Rupa Biswas'], depictsIdentifiablePeople: true }, entityMatch: 1, pageText, addresses: readableAddress(sourceUrl) })
    expect(on('Rupa Biswas Roy, singer', 'https://img.example/img/rupa-biswas-sen.jpg').pass).toBe(false)
    expect(on('Rupa Biswas, singer', 'https://img.example/img/rupa-biswas-sen.jpg')).toEqual({ pass: true, code: PERSON_NAMED_BY_SHORT_NAME })
  })

  it.each([
    ['a dot', 'https://img.example/img/rupa.biswas.roy.jpg'],
    ['a plus', 'https://img.example/search/rupa+biswas+roy'],
    ['an en dash', 'https://img.example/people/rupa\u2013biswas\u2013roy'],
    ['an em dash', 'https://img.example/people/rupa\u2014biswas\u2014roy'],
    ['a hyphen (U+2010)', 'https://img.example/people/rupa\u2010biswas\u2010roy'],
    ['a query string', 'https://site.example/_next/image?url=%2Fuploads%2Frupa-biswas-roy.jpg&w=1080'],
    ['a broken escape beside it', 'https://site.example/people/%E0%A4/rupa-biswas-roy'],
    ['an escape done twice', 'https://site.example/img?u=%252Fuploads%252Frupa-biswas-roy.jpg'],
  ])('an address that runs the short form on with %s refuses it', (_, url) => {
    expect(rightPersonCheck({ requirement: slide2, analysis: { entities: ['Rupa Biswas'], depictsIdentifiablePeople: true }, entityMatch: 1, pageText: 'Rupa Biswas speaks', addresses: readableAddress(url) }).pass).toBe(false)
  })

  it('a full stop that ends the sentence is no joint; one between letters is', () => {
    expect(check('Rupa Biswas. She sang Aaj Shanibar in 1982.', ['Rupa Biswas'])).toEqual({ pass: true, code: PERSON_NAMED_BY_SHORT_NAME })
    expect(check('Rupa Biswas.Roy performs', ['Rupa Biswas']).pass).toBe(false)
    expect(check('Rupa Biswas\u2013Roy performs', ['Rupa Biswas']).pass).toBe(false)
  })

  it('only the slide\'s own names may follow the form in an address, not every name of the story', () => {
    const story = { ...slide2, storyEntities: [...slide2.storyEntities, 'Arundhati Roy'], entityKinds: { ...slide2.entityKinds, [carouselEntityKey('Arundhati Roy')]: 'person' as const } }
    const at = (requirement: typeof slide2) => rightPersonCheck({ requirement, analysis: { entities: ['Rupa Biswas'], depictsIdentifiablePeople: true }, entityMatch: 1, pageText: 'Rupa Biswas speaks', addresses: '/people/rupa-biswas-roy-profile' })
    expect(at(story).pass).toBe(false)
    expect(at({ ...slide2, protectedEntities: [...slide2.protectedEntities, 'Roy Studios'] }).pass).toBe(true)
  })

  it('a "Jr" refuses only a page that never names the person on their own', () => {
    const trump = { ...slide2, identityEntities: ['Donald Trump'], protectedEntities: ['Donald Trump'], storyEntities: ['Donald Trump'] }
    const griffey = { ...slide2, identityEntities: ['Ken Griffey'], protectedEntities: ['Ken Griffey'], storyEntities: ['Ken Griffey'] }
    expect(check('Donald Trump celebrates in Des Moines with Donald Trump Jr.', ['Donald Trump'], trump, 'Donald Trump').pass).toBe(true)
    expect(check('Ken Griffey Sr. and Ken Griffey Jr.', ['Ken Griffey'], griffey, 'Ken Griffey').pass).toBe(true)
    expect(check('Donald John Trump Jr. speaks at rally', ['Donald John Trump'], trump, 'Donald John Trump').pass).toBe(false)
  })

  it('the desk tags a placed photo it passed by a short name with the hold, and only that one', () => {
    const candidates = [
      { id: 'visual-search-image-1', imageUrl: 'https://img.example/a.jpg', sourceUrl: 'https://www.theweek.in/leisure/society/2026/11/23/a-songs-44-year-wait-how-rupa-biswas-went-from-a-salt-lake-loft-to-gta-6.html', pageText: theWeek },
      { id: 'visual-search-image-2', imageUrl: 'https://img.example/b.jpg', sourceUrl: 'https://www.newsgram.com/interview/2026/11/24/conversation-with-bengali-singer-rupa-biswas-sen-disco-jazz-aaj-shanibar', pageText: 'Conversation with Bengali singer Rupa Biswas Sen' },
    ]
    const requirement = { ...slide2, position: 1, protectedEntities: slide2.protectedEntities, reasonCodes: [], requiresExactEvent: false } as CarouselSubjectRequirement
    const placed = (id: string) => assignWithPhotoDesk({
      slides: [{ position: 1, headline: 'Rupa Biswas Sen sang Aaj Shanibar' }],
      candidates: candidates.filter((candidate) => candidate.id === id),
      eligible: [{ slidePosition: 1, candidateId: id, semanticRelevance: 0.9, entityMatch: 1, sameEvent: false, totalScore: 0.9, rationale: '', reasonCodes: ['exact_named_entity_match'] }],
      analyses: [{ candidateId: id, visualSummary: '', subjects: ['woman'], entities: ['Rupa Biswas'], depictsIdentifiablePeople: true, textDensity: 0, editorialPhoto: true, cropSuitability: 0.8, watermarked: false }],
      measurements: new Map([[id, { width: 1600, height: 1067, dhash: '0f0f0f0f0f0f0f0f', sharpness: 800, window: WINDOW, coverScale: 0.89 }]]),
      windowFor: () => WINDOW, requirements: [requirement], minScore: 0.5,
    }).assignments[0]?.reasonCodes
    expect(placed('visual-search-image-1')).toContain(PERSON_NAMED_BY_SHORT_NAME)
    expect(placed('visual-search-image-2')).not.toContain(PERSON_NAMED_BY_SHORT_NAME)
  })

  it('a short form another person of the story shares names no one', () => {
    const two = { ...slide2, storyEntities: [...slide2.storyEntities, 'Rupa Biswas Roy'], entityKinds: { ...slide2.entityKinds, [carouselEntityKey('Rupa Biswas Roy')]: 'person' as const } }
    expect(check(theWeek, ['Rupa Biswas'], two)).toEqual({ pass: false, code: 'page_text_does_not_name_person' })
    // Her whole name on the page still stands, as before.
    expect(check('Rupa Biswas Sen at home', ['Rupa Biswas Sen'], two).pass).toBe(true)
  })
})

describe('ENG-2444 phase 2b — one person check for the whole carousel, people only where a slide is about people, no collages', () => {
  const WIN = { width: 1080, height: 950 }
  const rupa = 'Rupa Biswas Sen'
  const measurement = (dhash: string): CandidatePhotoMeasurement => ({ width: 1600, height: 1067, dhash, sharpness: 800, window: WIN, coverScale: 0.89 })
  const analysis = (candidateId: string, over: Partial<CarouselImageAnalysis> = {}): CarouselImageAnalysis => ({
    candidateId, visualSummary: '', subjects: ['woman'], entities: [], depictsIdentifiablePeople: true, prominentPeople: 1,
    textDensity: 0, editorialPhoto: true, cropSuitability: 0.8, watermarked: false, ...over,
  })
  const candidate = (id: string, over: Partial<CarouselImageCandidate & { pageText: string }> = {}) => ({
    id, imageUrl: `https://cdn.example/${id}.jpg`, sourceUrl: `https://news.example/${id}`, pageText: `${rupa} at the launch`, ...over,
  })
  const score = (slidePosition: number, candidateId: string, totalScore: number, entityMatch = 0.3): CarouselSlideImageScore => ({
    slidePosition, candidateId, semanticRelevance: totalScore, entityMatch, sameEvent: false, totalScore, rationale: '', reasonCodes: [],
  })
  const generic = (position: number): CarouselSubjectRequirement => ({ position, kind: 'generic', protectedEntities: [], storyEntities: [rupa], requiresExactEvent: false, reasonCodes: [] })
  const named = (position: number): CarouselSubjectRequirement => ({
    position, kind: 'named_person', protectedEntities: [rupa], identityEntities: [rupa], storyEntities: [rupa], requiresExactEvent: false, reasonCodes: [],
  })
  const dhashes = ['0000000000000000', 'ffffffffffffffff', '0f0f0f0f0f0f0f0f', 'f0f0f0f0f0f0f0f0', '00ff00ff00ff00ff']
  const desk = (params: {
    ids: string[]
    eligible: CarouselSlideImageScore[]
    requirements: CarouselSubjectRequirement[]
    analyses?: CarouselImageAnalysis[]
    candidates?: Array<ReturnType<typeof candidate>>
    screened?: Array<{ slidePosition: number; candidateId: string; why: string[] }>
    briefKindFor?: (position: number) => 'person' | 'scene' | 'event' | 'object' | 'abstract' | undefined
    isOperatorCandidate?: (candidate: CarouselImageCandidate) => boolean
  }) => assignWithPhotoDesk({
    slides: params.requirements.map((requirement) => ({ position: requirement.position, headline: `s${requirement.position}` })),
    candidates: params.candidates ?? params.ids.map((id) => candidate(id)),
    eligible: params.eligible,
    analyses: params.analyses ?? params.ids.map((id) => analysis(id)),
    measurements: new Map(params.ids.map((id, index) => [id, measurement(dhashes[index])])),
    windowFor: () => WIN,
    requirements: params.requirements,
    minScore: 0.5,
    ...(params.screened ? { screened: params.screened } : {}),
    ...(params.briefKindFor ? { briefKindFor: params.briefKindFor } : {}),
    ...(params.isOperatorCandidate ? { isOperatorCandidate: params.isOperatorCandidate } : {}),
  })

  it('review: a photo only NOT CONFIRMED as slide 1\'s person is not barred elsewhere (GTA 6 slide 6 is a person brief now: its own check runs)', () => {
    const result = desk({ ids: ['crowd'], requirements: [named(1), generic(6)], eligible: [score(1, 'crowd', 0.9), score(6, 'crowd', 0.8)] })
    expect(result.verdicts.find((verdict) => verdict.slidePosition === 1)).toMatchObject({ pass: false, checks: { right_person: 'matcher_does_not_confirm_person' } })
    expect(result.personRefused.size).toBe(0)
    expect(result.assignments.map((assignment) => [assignment.slidePosition, assignment.candidateId])).toEqual([[6, 'crowd']])
  })

  it('a different-person finding bars the photo on every slide, but a named-person slide whose own check passes it as them', () => {
    const screened = [{ slidePosition: 1, candidateId: 'gulf', why: ['requires_named_person_photo', 'depicts_different_person_than_named'] }]
    const result = desk({
      ids: ['gulf'],
      analyses: [analysis('gulf', { entities: [rupa] })],
      requirements: [named(1), named(3), generic(6)],
      eligible: [score(3, 'gulf', 0.85, 0.9), score(6, 'gulf', 0.8)],
      screened,
    })
    expect(result.personRefused.get('gulf')).toEqual({ slide: 1, code: 'depicts_different_person_than_named' })
    expect(result.assignments.map((assignment) => [assignment.slidePosition, assignment.candidateId])).toEqual([[3, 'gulf']])
    expect(result.verdicts.find((verdict) => verdict.slidePosition === 6)?.failed).toEqual([PERSON_REFUSED_ON_ANOTHER_SLIDE])
  })

  it('Sharjah (prod 56058ac4): a gate refusal about who (a different person) bars the photo from the beneficiaries slide', () => {
    const screened = [{ slidePosition: 2, candidateId: 'ruler', why: ['requires_named_person_photo', 'depicts_different_person_than_named'] }]
    const result = desk({ ids: ['ruler'], requirements: [named(2), generic(3)], eligible: [score(3, 'ruler', 0.8)], screened })
    expect(result.assignments).toEqual([])
    expect(result.records.get(3)).toMatchObject({ outcome: 'no_photo_passed', rejected: [{ candidate_id: 'ruler', person_refused_on: { slide: 2, code: 'depicts_different_person_than_named' } }] })
  })

  it('a refusal that is not about who (size, another occasion, an unconfirmed event, a stranger beside them) bars nothing', () => {
    const screened = ['photo_from_another_occasion', 'exact_event_not_confirmed', 'unnamed_person_in_frame', 'match_score_below_bar:0.4']
      .map((why, index) => ({ slidePosition: 1, candidateId: `p${index}`, why: [why] }))
    expect(personRefusals({ verdicts: [], screened, showsPerson: () => true }).size).toBe(0)
    const sizeOnly = { slidePosition: 1, candidateId: 'small', failed: ['size' as const], checks: { right_person: 'page_text_and_matcher_agree' } }
    expect(personRefusals({ verdicts: [sizeOnly], showsPerson: () => true }).size).toBe(0)
  })

  it('a frame with no one in it, the operator\'s photo and the deck\'s own video stills are never barred', () => {
    const screened = ['empty', 'mine', 'video-still-1'].map((candidateId) => ({ slidePosition: 1, candidateId, why: ['depicts_different_person_than_named'] }))
    const refusals = personRefusals({
      verdicts: [],
      screened,
      showsPerson: (id) => id !== 'empty',
      exempt: (id) => id === 'mine' || id.startsWith('video-still-'),
    })
    expect(refusals.size).toBe(0)
    // In the desk: an operator photo refused on slide 1 is still theirs on slide 2.
    const result = desk({
      ids: ['mine'],
      requirements: [named(1), generic(2)],
      eligible: [score(1, 'mine', 0.9), score(2, 'mine', 0.8)],
      isOperatorCandidate: (entry) => entry.id === 'mine',
    })
    expect(result.personRefused.size).toBe(0)
  })

  it('barPersonRefusedElsewhere leaves the refusing slide and a slide already failing right_person as they are', () => {
    const verdicts = [
      { slidePosition: 1, candidateId: 'a', pass: false, failed: ['right_person' as const], checks: { right_person: 'matcher_does_not_confirm_person' } },
      { slidePosition: 2, candidateId: 'a', pass: false, failed: ['right_person' as const], checks: { right_person: 'page_text_does_not_name_person' } },
      { slidePosition: 3, candidateId: 'a', pass: true, failed: [], checks: { right_person: 'no_person_named' } },
    ]
    const out = barPersonRefusedElsewhere({ verdicts, refusals: new Map([['a', { slide: 1, code: 'matcher_does_not_confirm_person' }]]), requirementFor: () => ({ kind: 'generic' }) })
    expect(out.slice(0, 2)).toEqual(verdicts.slice(0, 2))
    expect(out[2]).toMatchObject({ pass: false, failed: [PERSON_REFUSED_ON_ANOTHER_SLIDE], checks: { [PERSON_REFUSED_ON_ANOTHER_SLIDE]: { slide: 1 } } })
  })

  it('a photo of a person is refused on a slide that names no one and whose brief is of something else', () => {
    const person = analysis('p')
    const empty = analysis('e', { depictsIdentifiablePeople: false, prominentPeople: 0 })
    expect(personOnNonPersonSlide({ requirement: generic(2), briefKind: 'object', analysis: person })).toBe(true)
    expect(personOnNonPersonSlide({ requirement: generic(2), briefKind: 'abstract', analysis: analysis('q', { depictsIdentifiablePeople: false, prominentPeople: 2 }) })).toBe(true)
    for (const briefKind of ['person', 'scene', 'event', undefined] as const) {
      expect(personOnNonPersonSlide({ requirement: generic(2), briefKind, analysis: person })).toBe(false)
    }
    expect(personOnNonPersonSlide({ requirement: named(2), briefKind: 'object', analysis: person })).toBe(false)
    expect(personOnNonPersonSlide({ requirement: generic(2), briefKind: 'object', analysis: empty })).toBe(false)
    const result = desk({
      ids: ['p', 'video-still-1'],
      candidates: [candidate('p'), candidate('video-still-1', { sourceUrl: 'https://youtu.be/D76BdIPTfGw?t=40' })],
      requirements: [generic(2), generic(3)],
      eligible: [score(2, 'p', 0.9), score(3, 'video-still-1', 0.9)],
      briefKindFor: (position) => (position === 2 ? 'object' : 'abstract'),
    })
    expect(result.records.get(2)).toMatchObject({ outcome: 'no_photo_passed', rejected: [{ candidate_id: 'p', failed: [PERSON_ON_NON_PERSON_SLIDE] }] })
    // The deck's own video still is its story: placed.
    expect(result.records.get(3)).toMatchObject({ outcome: 'placed', candidate_id: 'video-still-1' })
  })

  it('a collage is refused for every slide; the operator\'s own is kept, its check recorded', () => {
    const check = (operatorSupplied: boolean) => checkPhotoForSlide({
      slidePosition: 1,
      candidate: candidate('grid'),
      score: { totalScore: 0.9, entityMatch: 0.9 },
      analysis: analysis('grid', { depictsIdentifiablePeople: false, prominentPeople: 0, collage: true }),
      measurement: measurement(dhashes[0]),
      window: WIN,
      requirement: generic(1),
      minScore: 0.5,
      operatorSupplied,
    })
    expect(check(false)).toMatchObject({ pass: false, failed: [PHOTO_IS_COLLAGE], checks: { collage: true } })
    expect(check(true)).toMatchObject({ pass: true, failed: [PHOTO_IS_COLLAGE] })
    const placed = desk({ ids: ['one'], analyses: [analysis('one', { depictsIdentifiablePeople: false, prominentPeople: 0 })], requirements: [generic(1)], eligible: [score(1, 'one', 0.9)] })
    expect(placed.records.get(1)).toMatchObject({ outcome: 'placed', checks: { collage: false } })
    expect((placed.records.get(1) as { checks_passed: string[] }).checks_passed).toEqual(expect.arrayContaining([PHOTO_IS_COLLAGE, PERSON_ON_NON_PERSON_SLIDE, PERSON_REFUSED_ON_ANOTHER_SLIDE]))
  })

  it('off the desk: a photo refused elsewhere for who it shows is dropped, unless the gate passed it on a named slide; people stay off a slide about something else', () => {
    const scores = [score(4, 'gulf', 0.8), score(5, 'gulf', 0.8), score(4, 'other', 0.8), score(6, 'p', 0.8), score(6, 'video-still-2', 0.8)]
    const kept = offDeskPairsWithoutPersonRefusals({
      scores,
      gateResults: [{ slidePosition: 5, candidateId: 'gulf', passed: true }],
      refusals: new Map([['gulf', { slide: 1, code: 'matcher_does_not_confirm_person' }]]),
      requirementFor: (position) => (position === 5 ? named(5) : generic(position)),
      briefKindFor: (position) => (position === 6 ? 'object' : undefined),
      analysisFor: (id) => analysis(id),
      exempt: (id) => id.startsWith('video-still-'),
    })
    expect(kept.map((entry) => `${entry.slidePosition}:${entry.candidateId}`)).toEqual(['5:gulf', '4:other', '6:video-still-2'])
  })
})

describe('ENG-2444 2b review — only a wrong-person finding bars a photo from the whole carousel', () => {
  it('an unverified, unsure or unreadable face is not barred elsewhere', () => {
    const refusals = personRefusals({
      verdicts: [],
      screened: ['depicts_unverified_person', 'identity_confidence_below_threshold', 'identity_evidence_unavailable']
        .map((why, index) => ({ slidePosition: 2, candidateId: `crowd-${index}`, why: [why] })),
      showsPerson: () => true,
    })
    expect(refusals.size).toBe(0)
  })
})

describe('ENG-2444 2b review — off the desk: collages refused, the operator\'s photos exempt', () => {
  it('drops a collage pair and keeps an exempt one', () => {
    const scores = [{ slidePosition: 2, candidateId: 'grid' }, { slidePosition: 2, candidateId: 'mine' }, { slidePosition: 2, candidateId: 'plain' }]
    const kept = offDeskPairsWithoutPersonRefusals({
      scores,
      gateResults: [],
      refusals: new Map(),
      requirementFor: () => undefined,
      briefKindFor: () => 'object',
      analysisFor: (id) => (id === 'grid' || id === 'mine' ? { depictsIdentifiablePeople: true, prominentPeople: 1, collage: true } : { depictsIdentifiablePeople: false, prominentPeople: 0 }),
      exempt: (id) => id === 'mine',
    })
    expect(kept.map((score) => score.candidateId)).toEqual(['mine', 'plain'])
  })
})

describe('ENG-2444 phase 2c — violence is refused unless the brand allows game and film violence', () => {
  const WIN = { width: 1080, height: 950 }
  const measurement: CandidatePhotoMeasurement = { width: 1600, height: 1067, dhash: '0000000000000000', sharpness: 800, window: WIN, coverScale: 0.89 }
  const analysis = (candidateId: string, over: Partial<CarouselImageAnalysis> = {}): CarouselImageAnalysis => ({
    candidateId, visualSummary: 'a gunfight in a game', subjects: ['car'], entities: [], depictsIdentifiablePeople: false, prominentPeople: 0,
    textDensity: 0, editorialPhoto: true, cropSuitability: 0.8, watermarked: false, ...over,
  })
  const generic = { position: 1, kind: 'generic' as const, protectedEntities: [], storyEntities: [], requiresExactEvent: false, reasonCodes: [] }
  const check = (params: { violence?: boolean; allowViolence?: boolean; operatorSupplied?: boolean }) => checkPhotoForSlide({
    slidePosition: 1,
    candidate: { id: 'gta', imageUrl: 'https://cdn.example/gta.jpg', sourceUrl: 'https://news.example/gta' },
    score: { totalScore: 0.9, entityMatch: 0 },
    analysis: analysis('gta', params.violence ? { violence: true } : {}),
    measurement,
    window: WIN,
    requirement: generic,
    minScore: 0.5,
    ...(params.operatorSupplied ? { operatorSupplied: true } : {}),
    ...(params.allowViolence ? { allowViolence: true } : {}),
  })

  it('refused with the `violence` check by default, passed with the brand\'s setting on, the operator\'s photo exempt', () => {
    expect(check({ violence: true })).toMatchObject({ pass: false, failed: [PHOTO_SHOWS_VIOLENCE], checks: { violence: true } })
    expect(check({ violence: true, allowViolence: true })).toMatchObject({ pass: true, failed: [], checks: { violence: true } })
    expect(check({ violence: true, operatorSupplied: true })).toMatchObject({ pass: true })
    // Unread (an older reply) is not violence.
    expect(check({})).toMatchObject({ pass: true, checks: { violence: false } })
  })

  it('the desk deals with the setting, and off the desk a violent pair is dropped unless allowed or exempt', () => {
    const deal = (allowViolence: boolean) => assignWithPhotoDesk({
      slides: [{ position: 1, headline: 's1' }],
      candidates: [{ id: 'gta', imageUrl: 'https://cdn.example/gta.jpg', sourceUrl: 'https://news.example/gta' }],
      eligible: [{ slidePosition: 1, candidateId: 'gta', semanticRelevance: 0.9, entityMatch: 0, sameEvent: false, totalScore: 0.9, rationale: '', reasonCodes: [] }],
      analyses: [analysis('gta', { violence: true })],
      measurements: new Map([['gta', measurement]]),
      windowFor: () => WIN,
      requirements: [generic],
      minScore: 0.5,
      ...(allowViolence ? { allowViolence: true } : {}),
    })
    expect(deal(false).records.get(1)).toMatchObject({ outcome: 'no_photo_passed', rejected: [{ candidate_id: 'gta', failed: [PHOTO_SHOWS_VIOLENCE] }] })
    expect(deal(true).records.get(1)).toMatchObject({ outcome: 'placed', candidate_id: 'gta' })
    const off = (allowViolence?: boolean) => offDeskPairsWithoutPersonRefusals({
      scores: [{ slidePosition: 2, candidateId: 'gta' }, { slidePosition: 2, candidateId: 'mine' }, { slidePosition: 2, candidateId: 'video-still-1' }, { slidePosition: 2, candidateId: 'plain' }],
      gateResults: [],
      refusals: new Map(),
      requirementFor: () => undefined,
      analysisFor: (id) => ({ depictsIdentifiablePeople: false, prominentPeople: 0, ...(id === 'plain' ? {} : { violence: true }) }),
      // A video still is exempt from the person checks, never from violence; only the operator's photo is.
      exempt: (id) => id === 'mine' || id === 'video-still-1',
      operatorPhoto: (id) => id === 'mine',
      ...(allowViolence ? { allowViolence } : {}),
    }).map((score) => score.candidateId)
    expect(off()).toEqual(['mine', 'plain'])
    expect(off(true)).toEqual(['gta', 'mine', 'video-still-1', 'plain'])
    const still = offDeskPairsWithoutPersonRefusals({
      scores: [{ slidePosition: 2, candidateId: 'video-still-1' }, { slidePosition: 2, candidateId: 'unknown' }],
      gateResults: [],
      refusals: new Map(),
      requirementFor: () => undefined,
      analysisFor: () => ({ depictsIdentifiablePeople: false, prominentPeople: 0, violence: true }),
      exempt: () => true,
      operatorPhoto: () => false,
    })
    expect(still).toEqual([])
  })
})

describe('ENG-2447 — the photos a slide offers as one-tap swaps', () => {
  const verdict = (candidateId: string, pass = true, rightPerson = 'no_person_named') => ({ slidePosition: 2, candidateId, pass, checks: { right_person: rightPerson } })
  const scores: Record<string, { total: number; codes: string[] }> = {
    placed: { total: 0.9, codes: [] }, a: { total: 0.6, codes: [] }, b: { total: 0.8, codes: [] }, copyOfB: { total: 0.79, codes: [] },
    c: { total: 0.7, codes: [] }, d: { total: 0.65, codes: [] }, portrait: { total: 0.95, codes: ['named_person_portrait'] },
    shortName: { total: 0.95, codes: [] }, elsewhere: { total: 0.99, codes: [] }, operator: { total: 0.99, codes: [] }, refused: { total: 0.99, codes: [] },
  }
  it('the passed photos best first, at most three: never the placed photo or a copy, one on a slide, the operator\'s, a refused one or a person to check', () => {
    const picks = pickRunnerUps({
      position: 2,
      placedId: 'placed',
      verdicts: [
        verdict('placed'), verdict('a'), verdict('b'), verdict('copyOfB'), verdict('c'), verdict('d'), verdict('portrait'),
        verdict('shortName', true, 'person_named_by_short_name'), verdict('elsewhere'), verdict('operator'), verdict('refused', false),
        { ...verdict('b'), slidePosition: 3 },
      ],
      scoreOf: (id) => scores[id],
      groupOf: (id) => (id === 'copyOfB' ? 'b' : id),
      taken: new Set(['elsewhere']),
      excluded: (id) => id === 'operator',
    })
    expect(picks).toEqual(['b', 'c', 'd'])
    // Review of #2887 — a copy of a photo another slide shows is never offered either.
    const second = pickRunnerUps({
      position: 2, placedId: 'placed', verdicts: [verdict('placed'), verdict('copyOfB'), verdict('c')],
      scoreOf: (id) => scores[id], groupOf: (id) => (id === 'copyOfB' ? 'b' : id), taken: new Set(['b']), excluded: () => false,
    })
    expect(second).toEqual(['c'])
  })
})

describe('ENG-2456 — real photos of a less-famous person (staging 067b6c43, Rupa Biswas Sen)', () => {
  const rupa = 'Rupa Biswas Sen'
  const slide1: CarouselSubjectRequirement = {
    position: 1, kind: 'named_person', reasonCodes: [], requiresExactEvent: false,
    identityEntities: [rupa], protectedEntities: [rupa, 'Aaj Shanibar', 'Worldwide FM', 'Disco Jazz'], storyEntities: [rupa, 'Aaj Shanibar', 'Worldwide FM', 'Disco Jazz', 'Mita Sen'],
    entityKinds: { [carouselEntityKey(rupa)]: 'person', [carouselEntityKey('Aaj Shanibar')]: 'other', [carouselEntityKey('Worldwide FM')]: 'organization', [carouselEntityKey('Disco Jazz')]: 'other', [carouselEntityKey('Mita Sen')]: 'person' },
  }
  const analysis = (candidateId: string, over: Partial<CarouselImageAnalysis> = {}): CarouselImageAnalysis => ({
    candidateId, visualSummary: '', subjects: ['woman'], entities: [], depictsIdentifiablePeople: true,
    textDensity: 0, editorialPhoto: true, cropSuitability: 0.8, watermarked: false, ...over,
  })
  const candidate = (id: string): CarouselImageCandidate => ({ id, imageUrl: `https://cdn.example/${id}.jpg`, sourceUrl: `https://news.example/${id}` })
  const guardianTitle = 'From Bengal to boogie: Rupa Biswas, India\'s rediscovered disco diva | Disco | The Guardian'
  const guardianPage = 'https://www.theguardian.com/music/2019/jun/21/from-bengal-to-boogie-rupa-biswas-indias-rediscovered-disco-diva'
  const check = (pageText: string, sourceUrl: string, over: Partial<Parameters<typeof rightPersonCheck>[0]> = {}) => rightPersonCheck({
    requirement: slide1, analysis: { entities: [rupa], depictsIdentifiablePeople: true }, entityMatch: 1, pageText, addresses: readableAddress(sourceUrl), ...over,
  })

  it('a page whose own words end the name ("Rupa Biswas, India\'s") is not refused by its address slugging the title on', () => {
    expect(check(guardianTitle, guardianPage)).toEqual({ pass: true, code: PERSON_NAMED_BY_SHORT_NAME })
    expect(check(guardianTitle, 'https://example.com/rupa-biswas-india-s-rediscovered-disco-diva')).toEqual({ pass: true, code: PERSON_NAMED_BY_SHORT_NAME })
  })

  it.each([
    ['the address runs on into a word the page never shows after the name', 'Rupa Biswas, singer', 'https://example.com/people/rupa-biswas-roy'],
    ['the page itself runs the name on', 'Rupa Biswas Roy, India\'s singer', 'https://example.com/rupa-biswas-roy-indias-singer'],
    ['the page gives the rest of a name in brackets', 'Rupa Biswas (Roy) performs in Kolkata', 'https://example.com/rupa-biswas-roy-performs'],
  ])('still refuses a short form when %s', (_, page, url) => {
    expect(check(page, url).pass).toBe(false)
  })

  it('a name run on into a story thing\'s bracketed name is no more of the name (staging df982db7, The Week\'s file name)', () => {
    const slide3: CarouselSubjectRequirement = {
      ...slide1, position: 3, protectedEntities: ['Disco Jazz', rupa],
      storyEntities: [rupa, 'Aaj Shanibar', 'Disco Jazz', 'Grand Theft Auto VI (GTA)'],
      entityKinds: { ...slide1.entityKinds, [carouselEntityKey('Grand Theft Auto VI (GTA)')]: 'other' },
    }
    const theWeek = (image: string) => rightPersonCheck({
      requirement: slide3, analysis: { entities: [rupa, 'Disco Jazz'], depictsIdentifiablePeople: true }, entityMatch: 1,
      pageText: 'A song\'s 44-year wait: How Rupa Biswas went from a Salt Lake loft to GTA 6',
      addresses: [readableAddress('https://www.theweek.in/leisure/society/2026/11/23/a-songs-44-year-wait-how-rupa-biswas-went-from-a-salt-lake-loft-to-gta-6.html'), readableAddress(image)].join(' . '),
    })
    expect(theWeek('https://img.theweek.in/content/dam/week/images/2026/11/23/Rupa-Biswas-gta-6-salil.jpg')).toEqual({ pass: true, code: PERSON_NAMED_BY_SHORT_NAME })
    expect(theWeek('https://img.theweek.in/content/dam/week/images/2026/11/23/Rupa-Biswas-grand-theft-auto-vi.jpg')).toEqual({ pass: true, code: PERSON_NAMED_BY_SHORT_NAME })
    // One word of the thing is not the thing: "Grand" alone may be a family name.
    expect(theWeek('https://img.theweek.in/content/dam/week/images/2026/11/23/Rupa-Biswas-grand.jpg').pass).toBe(false)
    expect(theWeek('https://img.theweek.in/content/dam/week/images/2026/11/23/Rupa-Biswas-roy.jpg').pass).toBe(false)
  })

  it('review — a bracketed name counts only as an abbreviation or a longer name, never a label or a family name', () => {
    const withThing = (thing: string): CarouselSubjectRequirement => ({
      ...slide1, storyEntities: [rupa, thing], entityKinds: { ...slide1.entityKinds, [carouselEntityKey(thing)]: 'organization' },
    })
    const at = (requirement: CarouselSubjectRequirement, image: string) => rightPersonCheck({
      requirement, analysis: { entities: [rupa], depictsIdentifiablePeople: true }, entityMatch: 1, pageText: 'Rupa Biswas speaks', addresses: readableAddress(image),
    }).pass
    expect(at(withThing('Roy Records (Roy)'), 'https://cdn.example/rupa-biswas-roy.jpg')).toBe(false)
    expect(at(withThing('Disco Records (album)'), 'https://cdn.example/rupa-biswas-album.jpg')).toBe(false)
    expect(at(withThing('Saregama India (SIL)'), 'https://cdn.example/rupa-biswas-sil.jpg')).toBe(true)
    expect(at(withThing('Saregama (Gramophone Company)'), 'https://cdn.example/rupa-biswas-gramophone-company.jpg')).toBe(true)
  })

  it('review — in a page\'s own words a one-word thing ends a name only written as an abbreviation', () => {
    const mansour: CarouselSubjectRequirement = {
      ...slide1, identityEntities: ['Ahmed Khalid Mansour'], protectedEntities: ['Ahmed Khalid Mansour'], storyEntities: ['Ahmed Khalid Mansour', 'Dubai', 'Grand Theft Auto VI (GTA)'],
      entityKinds: { [carouselEntityKey('Ahmed Khalid Mansour')]: 'person', [carouselEntityKey('Dubai')]: 'place', [carouselEntityKey('Grand Theft Auto VI (GTA)')]: 'other' },
    }
    const page = (pageText: string) => rightPersonCheck({ requirement: mansour, analysis: { entities: ['Ahmed Khalid'], depictsIdentifiablePeople: true }, entityMatch: 1, pageText }).pass
    // "Ahmed Khalid Dubai" may be another man's whole name, the city a story names or not.
    expect(page('Ahmed Khalid Dubai speaks')).toBe(false)
    expect(pagePortraitPersonInPart(mansour, 'Khalid Dubai speaks')).toBeUndefined()
    expect(page('Ahmed Khalid GTA fan night')).toBe(true)
    expect(page('Ahmed Khalid Grand Theft Auto VI fan night')).toBe(true)
  })

  it('a page portrait its page names only in part passes the desk, as a page portrait (held), only with that note', () => {
    const vogue = 'Rupa\'s \'Aaj Shanibar\' bombed 44 years ago. Now, it\'s playing on GTA 6\'s radio stations | Vogue India'
    const url = 'https://www.vogue.in/content/her-debut-album-bombed-42-years-ago-now-at-69-rupa-is-finally-getting-the-praise-she-deserves'
    expect(check(vogue, url)).toEqual({ pass: false, code: 'page_text_does_not_name_person' })
    expect(check(vogue, url, { namedPersonPagePortrait: true })).toEqual({ pass: false, code: 'page_text_does_not_name_person' })
    expect(check(vogue, url, { namedPersonPagePortrait: true, pagePortraitInPart: true })).toEqual({ pass: true, code: 'named_person_page_portrait' })
  })

  it('names her in part: a word of her name in the page\'s own words, and no other of the story\'s people', () => {
    expect(pagePortraitPersonInPart(slide1, 'Rupa - Jazzapedia', '/artists/rupa')).toBe(rupa)
    expect(pagePortraitPersonInPart(slide1, 'Rupa\'s \'Aaj Shanibar\' bombed 44 years ago | Vogue India', '/content/now-at-69-rupa-is-finally-getting-the-praise')).toBe(rupa)
    // Its address alone, or the word written without a capital, names no one.
    expect(pagePortraitPersonInPart(slide1, 'Artists | Jazzapedia', '/artists/biswas')).toBeUndefined()
    expect(pagePortraitPersonInPart(slide1, 'rupa jazz', '')).toBeUndefined()
    // "Sen" is Mita Sen's too: it names neither.
    expect(pagePortraitPersonInPart(slide1, 'The Sen family archive')).toBeUndefined()
    expect(pagePortraitPersonInPart(slide1, 'Rupa and Mita Sen on stage')).toBeUndefined()
    expect(pagePortraitPersonInPart(slide1, 'Disco Jazz, the 1982 album')).toBeUndefined()
    expect(pagePortraitPersonInPart({ ...slide1, identityEntities: [rupa, 'Mita Sen'] }, 'Rupa - Jazzapedia')).toBeUndefined()
  })

  it.each([
    ['another family name after hers', 'Rupa Biswas Roy, singer', ''],
    ['another family name after a given name', 'Rupa Ganguly portrait', ''],
    ['a joining word', 'Rupa de Souza poses', ''],
    ['a "Jr"', 'Rupa Jr. on stage', ''],
    ['an address running it on', 'Rupa - photos', '/people/rupa-ganguly'],
    ['an address running her short name on', 'Rupa | photos', '/people/rupa-biswas-roy.jpg'],
  ])('never counts a namesake\'s page: %s', (_, page, address) => {
    expect(pagePortraitPersonInPart(slide1, page, address)).toBeUndefined()
  })

  it('never by an everyday word of a name ("May", "Will")', () => {
    const may: CarouselSubjectRequirement = { ...slide1, identityEntities: ['Theresa May'], protectedEntities: ['Theresa May'], storyEntities: ['Theresa May'], entityKinds: { [carouselEntityKey('Theresa May')]: 'person' } }
    expect(pagePortraitPersonInPart(may, 'May 2024: the archive')).toBeUndefined()
    expect(pagePortraitPersonInPart(may, 'Theresa, then prime minister')).toBe('Theresa May')
  })

  it('records why the right-person check refused a photo, for the review', () => {
    const score: CarouselSlideImageScore = { slidePosition: 1, candidateId: 'vogue', semanticRelevance: 0.8, entityMatch: 1, sameEvent: false, totalScore: 0.7, rationale: '', reasonCodes: [] }
    const result = assignWithPhotoDesk({
      slides: [{ position: 1, headline: 'Rupa Biswas Sen recorded Disco Jazz in 1982' }],
      candidates: [{ ...candidate('vogue'), pageText: 'Rupa\'s \'Aaj Shanibar\' bombed 44 years ago | Vogue India' }],
      eligible: [score],
      analyses: [analysis('vogue', { entities: [rupa], depictsIdentifiablePeople: true, prominentPeople: 1 })],
      measurements: new Map(),
      windowFor: () => WINDOW,
      requirements: [slide1],
      minScore: 0.5,
      scores: [score],
    })
    const record = result.records.get(1) as Extract<PhotoDeskRecord, { outcome: 'no_photo_passed' }>
    expect(record.rejected[0]).toMatchObject({ candidate_id: 'vogue', person_check: 'page_text_does_not_name_person' })
    expect(record.rejected[0].failed).toContain('right_person')
  })
})
