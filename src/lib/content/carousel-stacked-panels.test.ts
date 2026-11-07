import sharp from 'sharp'
import { describe, expect, it } from 'vitest'

import { stackedPhotoPanels } from '@/lib/content/carousel-stacked-panels'
import { dealPhotosToWindows, decodeReferenceForReading, fullBleedCompositeApprovedPhoto, mergedPanels, photosForWindows, planPhotoSlides, stackedPanelPicture, withPixelReadPhotoSpots } from '@/lib/content/carousel-photo-window-render'
import { photosForSpots, photoWindowSizes, referencePhotoSpots } from '@/lib/content/carousel-photo-spots'
import { DEFAULT_CAROUSEL_STYLE_PROFILE, type CarouselStyleProfile } from '@/lib/content/carousel-style-profile'
import type { CarouselRenderInput, CarouselRenderSlide } from '@/lib/content/carousel-render-contract'

const W = 1080
const H = 1350

/** A seeded PRNG, so every synthetic photo is the same on every run. */
function rng(seed: number) {
  let state = seed >>> 0
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0
    return state / 2 ** 32
  }
}

type Band = { from: number; to: number; base: [number, number, number]; seed: number }

/**
 * A photo-like band: a base colour with a slow gradient, blobs of other tones and per-pixel noise.
 * `flat` paints a single colour (a panel); `divider` a thin white line.
 */
function image(bands: Array<Band | { from: number; to: number; flat: [number, number, number] }>): { data: Buffer; width: number; height: number; channels: number } {
  const data = Buffer.alloc(W * H * 3, 0)
  for (const band of bands) {
    const y0 = Math.round(band.from * H), y1 = Math.round(band.to * H)
    if ('flat' in band) {
      for (let y = y0; y < y1; y++) for (let x = 0; x < W; x++) data.set(band.flat, (y * W + x) * 3)
      continue
    }
    const random = rng(band.seed)
    const blobs = Array.from({ length: 14 }, () => ({ x: random() * W, y: y0 + random() * (y1 - y0), r: 40 + random() * 160, tone: (random() - 0.5) * 120 }))
    for (let y = y0; y < y1; y++) {
      for (let x = 0; x < W; x++) {
        let shift = ((x / W) - 0.5) * 30 + ((y - y0) / Math.max(1, y1 - y0) - 0.5) * 20
        for (const blob of blobs) if ((x - blob.x) ** 2 + (y - blob.y) ** 2 < blob.r ** 2) shift += blob.tone
        const noise = (random() - 0.5) * 50
        const px = band.base.map((v) => Math.max(0, Math.min(255, Math.round(v + shift + noise))))
        data.set(px, (y * W + x) * 3)
      }
    }
  }
  return { data, width: W, height: H, channels: 3 }
}

const fullWidth = (y: number, height: number) => ({ x: 0, y, width: 1, height })

describe('ENG-1893 — a media box that stacks several photos is read as one panel per photo', () => {
  it('three stacked photos (built and decoded as a real reference is) → three panels, top to bottom', async () => {
    const raw = image([
      { from: 0, to: 0.3, base: [150, 110, 90], seed: 1 },
      { from: 0.3, to: 0.6, base: [70, 90, 130], seed: 2 },
      { from: 0.6, to: 0.9, base: [120, 140, 80], seed: 3 },
      { from: 0.9, to: 1, flat: [10, 10, 10] },
    ])
    const png = await sharp(raw.data, { raw: { width: W, height: H, channels: 3 } }).png().toBuffer()
    const decoded = (await decodeReferenceForReading(png))!
    const panels = stackedPhotoPanels(decoded, fullWidth(0, 0.886))!
    expect(panels).toHaveLength(3)
    expect(panels.map((panel) => panel.y)).toEqual([0, expect.closeTo(0.3, 1), expect.closeTo(0.6, 1)])
    for (const [index, seam] of [0.3, 0.6].entries()) expect(Math.abs(panels[index].y + panels[index].height - seam)).toBeLessThan(0.01)
    expect(panels[2].y + panels[2].height).toBeCloseTo(0.886, 3)
    expect(panels.every((panel) => panel.x === 0 && panel.width === 1)).toBe(true)
  })

  it('one continuous photo stays one spot', () => {
    expect(stackedPhotoPanels(image([{ from: 0, to: 1, base: [120, 110, 100], seed: 7 }]), fullWidth(0, 0.886))).toBeNull()
  })

  it('two stacked photos → two panels', () => {
    const panels = stackedPhotoPanels(image([
      { from: 0, to: 0.45, base: [170, 120, 80], seed: 4 },
      { from: 0.45, to: 0.9, base: [60, 80, 140], seed: 5 },
    ]), fullWidth(0, 0.9))!
    expect(panels).toHaveLength(2)
    expect(Math.abs(panels[0].height - 0.45)).toBeLessThan(0.01)
  })

  it('photos split by a thin white divider line → the panels leave the line out', () => {
    const panels = stackedPhotoPanels(image([
      { from: 0, to: 0.44, base: [120, 115, 110], seed: 8 },
      { from: 0.44, to: 0.452, flat: [255, 255, 255] },
      { from: 0.452, to: 0.9, base: [118, 112, 108], seed: 9 },
    ]), fullWidth(0, 0.9))!
    expect(panels).toHaveLength(2)
    expect(panels[0].y + panels[0].height).toBeLessThanOrEqual(0.442)
    expect(panels[1].y).toBeGreaterThanOrEqual(0.45)
  })

  it('a band smaller than a usable photo space is merged into its neighbour (no strip spot)', () => {
    // 0.08 of the slide is under the 0.15 minimum: the box stays one spot, never a strip.
    expect(stackedPhotoPanels(image([
      { from: 0, to: 0.08, base: [160, 100, 90], seed: 10 },
      { from: 0.08, to: 0.6, base: [60, 90, 140], seed: 11 },
    ]), fullWidth(0, 0.6))).toBeNull()
    // Three bands where the middle one is a strip: two panels, the strip joined to one of them.
    const panels = stackedPhotoPanels(image([
      { from: 0, to: 0.4, base: [160, 100, 90], seed: 12 },
      { from: 0.4, to: 0.48, base: [60, 90, 140], seed: 13 },
      { from: 0.48, to: 0.9, base: [110, 150, 70], seed: 14 },
    ]), fullWidth(0, 0.9))!
    expect(panels).toHaveLength(2)
    expect(panels.every((panel) => panel.height >= 0.15)).toBe(true)
  })

  it('a photo over a flat panel is a photo and a panel, not two photos', () => {
    expect(stackedPhotoPanels(image([
      { from: 0, to: 0.55, base: [130, 110, 100], seed: 15 },
      { from: 0.55, to: 1, flat: [20, 30, 60] },
    ]), fullWidth(0, 0.95))).toBeNull()
  })

  it('a box that is not full width, or too short for two panels, is never read', () => {
    const raw = image([
      { from: 0, to: 0.3, base: [150, 110, 90], seed: 1 },
      { from: 0.3, to: 0.6, base: [70, 90, 130], seed: 2 },
    ])
    expect(stackedPhotoPanels(raw, { x: 0.1, y: 0, width: 0.6, height: 0.6 })).toBeNull()
    expect(stackedPhotoPanels(raw, fullWidth(0.2, 0.25))).toBeNull()
  })
})

describe('ENG-1893 — the render\'s pixel reading turns a stacked example\'s one spot into one spot per photo', () => {
  const box = (x: number, y: number, width: number, height: number) => ({ x, y, width, height })
  const component = (role: 'media' | 'body', b: ReturnType<typeof box>) =>
    ({ role, box: b, evidence: { source: 'vision_classification' as const, confidence: 0.95 } })
  /**
   * The staging 982f1842 shape: the analysis read ONE media box over the three photos (0–0.886) and a
   * caption over each; the compiler cut the spot at a reconciled "panel" (0.268), as stored.
   */
  function stackedSet(spotHeight: number): CarouselStyleProfile {
    return {
      ...DEFAULT_CAROUSEL_STYLE_PROFILE,
      referenceCount: 1,
      referenceAnalysis: {
        version: 1, accountId: 'set', analysedAt: '2026-11-05T00:00:00.000Z',
        slides: [{ version: 1, position: 1, status: 'analysed', slideType: 'full_bleed_overlay', warnings: [], components: [
          component('media', box(0, 0, 1, 0.886)),
          component('body', box(0.08, 0.2, 0.84, 0.05)),
          component('body', box(0.08, 0.5, 0.84, 0.05)),
          component('body', box(0.08, 0.8, 0.84, 0.05)),
        ] }],
      },
      referenceSequence: [{
        position: 1,
        archetypeId: DEFAULT_CAROUSEL_STYLE_PROFILE.slideArchetypes[0].id,
        slideClass: 'cover',
        layout: { photoSpots: [{ box: box(0, 0, 1, spotHeight), overlayRoles: [] }], source: 'reconciled_component_analysis', confidence: 0.9, warnings: [] },
      }],
    } as unknown as CarouselStyleProfile
  }
  const slide: CarouselRenderSlide = {
    position: 1, kind: 'cover', headline: 'h',
    resolvedImageUrl: 'data:image/png;base64,iVBORw0KGgo=',
    asset: {
      assetType: 'real_photo', reasonCode: 'verified_source_relevant_image', candidateId: 'video-still-1',
      photoDesk: { outcome: 'placed', candidate_id: 'video-still-1', source_url: 'https://youtu.be/x?t=1', scores: { total: 0.9, semantic: 0.9, entity: 0.2, same_event: false }, checks: {}, checks_passed: [] },
    },
  }
  const input = (styleProfile: CarouselStyleProfile) =>
    ({ runId: 'r', contentOutputId: 'o', width: 1080, height: 1350, theme: {}, styleProfile, slides: [slide] } as unknown as CarouselRenderInput)
  const stack = image([
    { from: 0, to: 0.3, base: [150, 110, 90], seed: 1 },
    { from: 0.3, to: 0.6, base: [70, 90, 130], seed: 2 },
    { from: 0.6, to: 0.886, base: [120, 140, 80], seed: 3 },
    { from: 0.886, to: 1, flat: [10, 10, 10] },
  ])

  it('ENG-1938 — a stack the analysis cut short of the foot is read on to it (staging 3ebc3a5f: the third photo, under its caption, was copied by the painter)', () => {
    // Three photos to the foot; the analysis read the media box and the spot as 0–0.563.
    const toFoot = image([
      { from: 0, to: 0.35, base: [150, 110, 90], seed: 4 },
      { from: 0.35, to: 0.68, base: [70, 90, 130], seed: 5 },
      { from: 0.68, to: 1, base: [120, 140, 80], seed: 6 },
    ])
    const cut: CarouselStyleProfile = {
      ...stackedSet(0.563),
      referenceAnalysis: { ...stackedSet(0.563).referenceAnalysis!, slides: [{ ...stackedSet(0.563).referenceAnalysis!.slides[0], components: [component('media', box(0, 0, 1, 0.563))] }] },
    } as CarouselStyleProfile
    const [spot] = referencePhotoSpots(withPixelReadPhotoSpots(cut, new Map([[1, toFoot]]), { splitStackedPanels: true }).profile, 1)
    expect(spot.panels).toHaveLength(3)
    expect(spot.box.y + spot.box.height).toBeCloseTo(1, 2)
    expect(spot.pixelReading).toMatchObject({ stackedPanels: 3, analysedBox: box(0, 0, 1, 1) })
    // A flat copy panel below the photos keeps the first reading (staging 982f1842's shape, below).
    const [kept] = referencePhotoSpots(withPixelReadPhotoSpots(stackedSet(0.268), new Map([[1, stack]]), { splitStackedPanels: true }).profile, 1)
    expect(kept.box.y + kept.box.height).toBeCloseTo(0.886, 2)
  })

  it('one spot over the stack with its 3 panels; the desk sizes 3 photos at the main panel, the painter keys ONE window', () => {
    const profile = stackedSet(0.268)
    expect(photoWindowSizes({ input: input(profile), styleCount: 1 }).get(1)?.spotCount).toBe(1)
    const { profile: read, changes } = withPixelReadPhotoSpots(profile, new Map([[1, stack]]), { splitStackedPanels: true })
    const spots = referencePhotoSpots(read, 1)
    // Staging 4d11f9e9: three touching key windows were painted as one block. One window now.
    expect(spots).toHaveLength(1)
    const [spot] = spots
    expect(spot.panels).toHaveLength(3)
    expect(spot.box.x).toBe(0); expect(spot.box.width).toBe(1); expect(spot.box.y).toBeCloseTo(0, 3); expect(spot.box.y + spot.box.height).toBeCloseTo(0.886, 2)
    expect(spot.pixelReading).toMatchObject({ stackedPanels: 3, analysedBox: box(0, 0, 1, 0.886) })
    expect(spot.fade).toBeUndefined()
    // The panels tile the spot top to bottom, edge to edge.
    expect(spot.panels![0].y).toBeCloseTo(0, 2)
    for (let i = 1; i < 3; i++) expect(spot.panels![i].y).toBeCloseTo(spot.panels![i - 1].y + spot.panels![i - 1].height, 3)
    expect(changes).toEqual([expect.objectContaining({ position: 1, stacked_panels: spot.panels })])
    // The desk takes one photo per panel, each checked at its panel's size.
    const sizes = photoWindowSizes({ input: input(read), styleCount: 1 }).get(1)
    expect(sizes).toMatchObject({ photoSpot: true, spotCount: 3, width: 1080, height: Math.round(spot.panels![0].height * 1350) })
    const [plan] = planPhotoSlides({
      input: input(read),
      manifests: [{ version: 1, slidePosition: 1, entries: [{ role: 'style', url: 'https://set/1.png', position: 1 }] }],
      analyses: [],
      requirements: [],
    })
    expect(plan).toMatchObject({ mode: 'window' })
    expect(plan.mode === 'window' ? plan.spots : []).toHaveLength(1)
    expect(photosForSpots(plan.mode === 'window' ? plan.spots ?? [] : [])).toBe(3)
    // Read once: a split spot is not read again.
    expect(withPixelReadPhotoSpots(read, new Map([[1, stack]]), { splitStackedPanels: true }).changes).toEqual([])
  })

  it('the stack\'s photos become ONE picture: each photo cover-cut into its own panel, edge to edge', async () => {
    const solid = (r: number, g: number, b: number) => sharp({ create: { width: 640, height: 360, channels: 3, background: { r, g, b } } }).png().toBuffer()
    const [red, green, blue] = await Promise.all([solid(220, 20, 20), solid(20, 200, 40), solid(30, 40, 220)])
    const spot = { box: box(0, 0, 1, 0.9), panels: [box(0, 0, 1, 0.3), box(0, 0.3, 1, 0.3), box(0, 0.6, 1, 0.3)] }
    const picture = await stackedPanelPicture([red, green, blue], spot, { width: 1080, height: 1215 })
    const { data, info } = await sharp(picture).removeAlpha().raw().toBuffer({ resolveWithObject: true })
    expect([info.width, info.height]).toEqual([1080, 1215])
    const at = (y: number) => Array.from(data.subarray((y * info.width + 540) * 3, (y * info.width + 540) * 3 + 3))
    expect(at(200)).toEqual([220, 20, 20])
    expect(at(607)).toEqual([20, 200, 40])
    expect(at(1100)).toEqual([30, 40, 220])
    // Two photos for three panels: the main one again in the third, never twice side by side.
    const two = await stackedPanelPicture([red, green], spot, { width: 1080, height: 1215 })
    const twoData = (await sharp(two).removeAlpha().raw().toBuffer())
    expect(Array.from(twoData.subarray((1100 * 1080 + 540) * 3, (1100 * 1080 + 540) * 3 + 3))).toEqual([220, 20, 20])
  })

  it('each panel crop keeps the photo\'s people and text whole (staging aa35a041: the saliency crop cut Kenn Ricci\'s head off)', async () => {
    // A 640x360 frame: a "head" band at the top, a busy, saliency-grabbing "suit" lower down.
    const raw = Buffer.alloc(640 * 360 * 3)
    const random = rng(7)
    for (let y = 0; y < 360; y++) for (let x = 0; x < 640; x++) {
      const px = y < 60 ? [230, 190, 160] : y > 200 ? [Math.round(random() * 255), Math.round(random() * 255), Math.round(random() * 255)] : [120, 120, 120]
      raw.set(px, (y * 640 + x) * 3)
    }
    const frame = await sharp(raw, { raw: { width: 640, height: 360, channels: 3 } }).png().toBuffer()
    const spot = { box: box(0, 0, 1, 0.4), panels: [box(0, 0, 1, 0.2), box(0, 0.2, 1, 0.2)] }
    // A very wide panel (1080x150 per panel): most of the frame's height has to go.
    const kept = await stackedPanelPicture([{ photo: frame, photoText: [box(0, 0, 1, 0.16)] }, { photo: frame }], spot, { width: 1080, height: 300 })
    const { data } = await sharp(kept).removeAlpha().raw().toBuffer({ resolveWithObject: true })
    // The first panel's top rows show the head band.
    expect(Array.from(data.subarray((5 * 1080 + 540) * 3, (5 * 1080 + 540) * 3 + 3))).toEqual([230, 190, 160])
  })

  it('the full-bleed paste keeps the people too (staging bde2bc7a: its stack cut Kenn Ricci\'s head off at the mouth)', async () => {
    // A flat grey head (no skin tone for the saliency crop to favour) above a busy suit.
    const raw = Buffer.alloc(640 * 360 * 3)
    const random = rng(11)
    for (let y = 0; y < 360; y++) for (let x = 0; x < 640; x++) {
      const px = y < 60 ? [150, 150, 150] : y > 200 ? [Math.round(random() * 255), Math.round(random() * 255), Math.round(random() * 255)] : [120, 120, 120]
      raw.set(px, (y * 640 + x) * 3)
    }
    const frame = await sharp(raw, { raw: { width: 640, height: 360, channels: 3 } }).png().toBuffer()
    // The key colour over the requested spot, the paint's own navy below it.
    const paint = Buffer.alloc(1080 * 1350 * 3)
    for (let y = 0; y < 1350; y++) for (let x = 0; x < 1080; x++) paint.set(y < 1137 ? [250, 2, 248] : [14, 28, 60], (y * 1080 + x) * 3)
    const painted = await sharp(paint, { raw: { width: 1080, height: 1350, channels: 3 } }).png().toBuffer()
    const requested = { x0: 0, y0: 0, x1: 1080, y1: 1137 }
    // Three wide panels down the slide: the top one is 1080x270, so most of the frame's height goes.
    const spot = { box: box(0, 0, 1, 0.842), panels: [box(0, 0, 1, 0.2), box(0, 0.2, 1, 0.3), box(0, 0.5, 1, 0.342)] }
    const finish = await fullBleedCompositeApprovedPhoto({
      png: painted,
      check: { key: 'magenta', prekeyed: false, requested: [requested], det: {} as never, gate: { usable: false, reasons: [] } },
      photo: frame,
      photoText: [box(0, 0, 1, 0.16)],
      morePhotos: [{ photo: frame, photoText: [box(0, 0, 1, 0.16)] }, { photo: frame, photoText: [box(0, 0, 1, 0.16)] }],
      spots: [spot as never],
      textBoxes: [],
      treatment: { treatment: null, applied: false },
    })
    if ('refused' in finish) throw new Error(finish.refused)
    const { data } = await sharp(finish.png).removeAlpha().raw().toBuffer({ resolveWithObject: true })
    expect(Array.from(data.subarray((5 * 1080 + 540) * 3, (5 * 1080 + 540) * 3 + 3))).toEqual([150, 150, 150])
  })

  it('review — panels meet edge to edge: no black hairline from rounding, no black band where a divider was left out', async () => {
    const solid = (r: number, g: number, b: number) => sharp({ create: { width: 640, height: 360, channels: 3, background: { r, g, b } } }).png().toBuffer()
    const [red, green, blue] = await Promise.all([solid(220, 20, 20), solid(20, 200, 40), solid(30, 40, 220)])
    // A 0.001 rounding gap, then a 0.03 divider gap, as the split reports them.
    const spot = { box: box(0.0, 0.2, 1, 0.8), panels: [box(0, 0.2, 1, 0.333), box(0, 0.534, 1, 0.233), box(0, 0.797, 1, 0.203)] }
    const picture = await stackedPanelPicture([red, green, blue], spot, { width: 1080, height: 1080 })
    const { data, info } = await sharp(picture).removeAlpha().raw().toBuffer({ resolveWithObject: true })
    for (let y = 0; y < info.height; y++) {
      const q = (y * info.width + 540) * 3
      expect(data[q] + data[q + 1] + data[q + 2], `row ${y} is black`).toBeGreaterThan(60)
    }
  })

  it('photosForWindows deals one photo per panel to a stacked window, and leaves plain windows as before', async () => {
    const solid = (shade: number) => sharp({ create: { width: 320, height: 180, channels: 3, background: { r: shade, g: shade, b: shade } } }).png().toBuffer()
    const photos = await Promise.all([10, 120, 240].map(async (shade) => ({ photo: await solid(shade) })))
    const plain = await photosForWindows(photos, [{ box: box(0, 0, 1, 0.5) }, { box: box(0, 0.5, 1, 0.5) }], [{ x0: 0, y0: 0, x1: 1080, y1: 675 }, { x0: 0, y0: 675, x1: 1080, y1: 1350 }])
    expect(plain.map((entry) => entry.photo)).toEqual([photos[0].photo, photos[1].photo])
    const stacked = await photosForWindows(photos, [{ box: box(0, 0, 1, 0.9), panels: [box(0, 0, 1, 0.3), box(0, 0.3, 1, 0.3), box(0, 0.6, 1, 0.3)] }], [{ x0: 0, y0: 0, x1: 1080, y1: 1215 }])
    expect(stacked).toHaveLength(1)
    const meta = await sharp(stacked[0].photo).metadata()
    expect([meta.width, meta.height]).toEqual([1080, 1215])
  })

  it('ENG-1893 (production 5e161ad3) — 2 photos for a 3-panel stack: two taller panels, never the first frame again in the third', async () => {
    const solid = (r: number, g: number, b: number) => sharp({ create: { width: 640, height: 360, channels: 3, background: { r, g, b } } }).png().toBuffer()
    const [red, green] = await Promise.all([solid(220, 20, 20), solid(20, 200, 40)])
    const spot = { box: box(0, 0, 1, 0.9), panels: [box(0, 0, 1, 0.3), box(0, 0.3, 1, 0.3), box(0, 0.6, 1, 0.3)] }
    const [stacked] = await photosForWindows([{ photo: red }, { photo: green }], [spot], [{ x0: 0, y0: 0, x1: 1080, y1: 1215 }])
    const { data, info } = await sharp(stacked.photo).removeAlpha().raw().toBuffer({ resolveWithObject: true })
    expect([info.width, info.height]).toEqual([1080, 1215])
    const at = (y: number) => Array.from(data.subarray((y * info.width + 540) * 3, (y * info.width + 540) * 3 + 3))
    expect(at(150)).toEqual([220, 20, 20])
    // The bottom of the stack is the second photo, not the first again.
    expect(at(1150)).toEqual([20, 200, 40])
    // The record of what each panel shows lists each photo once.
    expect(dealPhotosToWindows(['main', 'still-4'], [3])).toEqual([['main', 'still-4']])
    expect(dealPhotosToWindows(['main', 'a', 'b'], [3])).toEqual([['main', 'a', 'b']])
    expect(dealPhotosToWindows(['main'], [1, 1])).toEqual([['main'], ['main']])
    const near = (got: Array<{ x: number; y: number; width: number; height: number }>, want: Array<{ x: number; y: number; width: number; height: number }>) => {
      expect(got).toHaveLength(want.length)
      got.forEach((panel, index) => (['x', 'y', 'width', 'height'] as const).forEach((key) => expect(panel[key]).toBeCloseTo(want[index][key], 6)))
    }
    near(mergedPanels(spot.panels, 2), [box(0, 0, 1, 0.3), box(0, 0.3, 1, 0.6)])
    near(mergedPanels(spot.panels, 1), [box(0, 0, 1, 0.9)])
  })

  it("a brand's own set is never split, even when its photo stacks (only a look copied from chat is)", () => {
    const profile = stackedSet(0.268)
    const spots = referencePhotoSpots(withPixelReadPhotoSpots(profile, new Map([[1, stack]])).profile, 1)
    expect(spots).toHaveLength(1)
    expect(spots[0].pixelReading?.stackedPanels).toBeUndefined()
  })

  it('one continuous photo keeps its one spot', () => {
    const profile = stackedSet(0.886)
    const { profile: read } = withPixelReadPhotoSpots(profile, new Map([[1, image([{ from: 0, to: 0.886, base: [120, 110, 100], seed: 7 }, { from: 0.886, to: 1, flat: [10, 10, 10] }])]]), { splitStackedPanels: true })
    expect(referencePhotoSpots(read, 1)).toHaveLength(1)
    expect(referencePhotoSpots(read, 1)[0].pixelReading?.stackedPanels).toBeUndefined()
    expect(photoWindowSizes({ input: input(read), styleCount: 1 }).get(1)?.spotCount).toBe(1)
  })
})
