import sharp from 'sharp'
import { describe, expect, it, vi } from 'vitest'

const { downloads, storage } = vi.hoisted(() => ({ downloads: vi.fn(), storage: { download: vi.fn(), from: vi.fn() } }))
vi.mock('@/lib/supabase/service', () => ({
  createServiceClient: async () => ({ storage: { from: storage.from } }),
}))
vi.mock('@/lib/net/safe-fetch', async (original) => ({
  ...(await original<typeof import('@/lib/net/safe-fetch')>()),
  downloadImageAsBase64: (...args: unknown[]) => downloads(...args),
}))

import {
  anchorWithoutPlacedPhoto,
  checkPhotoWindow,
  compositeApprovedPhoto,
  isCutoutTreatment,
  isRetryablePhotoWindowReason,
  isShareAlikePhoto,
  parseStyleSummary,
  photoArtworkPromptRules,
  photographicRepaintPromptRules,
  photorealRepaintPromptRules,
  photoSpotFades,
  photoSpotPromptRules,
  photoWindowPromptRules,
  photoWindowReach,
  preparePhotoWindow,
  photoWindowReasonCodes,
  photoWindowTreatment,
  photoWindowUnpreparedReason,
  planPhotoSlides,
  planStructuredPhotoSlides,
  photoSpotCopyLimits,
  decodeReferenceForReading,
  extraWindowPhotos,
  photosPerWindow,
  compositePhotoIntoSpot,
  hardCompositeApprovedPhoto,
  readRoutedPhotoSpots,
  spotBoxClearOfCopy,
  withPixelReadPhotoSpots,
} from '@/lib/content/carousel-photo-window-render'
import { isUsablePhotoSpace, photoWindowSizes, referencePhotoSpots } from '@/lib/content/carousel-photo-spots'
import {
  fitPhotoToWindow,
  PHOTO_DESK_ARTWORK_RULE,
  PHOTO_DESK_PHOTOGRAPHIC_CLOSING_NOTE,
  PHOTO_DESK_PHOTOGRAPHIC_RULE,
  PHOTOGRAPHIC_REPAINT_CLOSING_NOTE,
  PHOTOGRAPHIC_REPAINT_RULE,
  PHOTOREAL_REPAINT_RULE,
  SIMPLIFIED_REPAINT_RULE,
  PHOTO_WINDOW_KEYS,
  providerWindowBox,
  readReferencePhotoSpot,
  slideWindowBox,
} from '@/lib/content/carousel-photo-window'
import { DEFAULT_CAROUSEL_STYLE_PROFILE, type CarouselStyleProfile } from '@/lib/content/carousel-style-profile'
import type { CarouselRenderInput, CarouselRenderSlide } from '@/lib/content/carousel-render-contract'
import type { CarouselReferenceManifest } from '@/lib/content/carousel-reference-manifest'

const spot = { box: { x: 0, y: 0, width: 1, height: 0.6 }, overlayRoles: [] }
function profile(spotsByPosition: Record<number, typeof spot[]>): CarouselStyleProfile {
  return {
    ...DEFAULT_CAROUSEL_STYLE_PROFILE,
    referenceSequence: Object.entries(spotsByPosition).map(([position, spots]) => ({
      position: Number(position),
      archetypeId: DEFAULT_CAROUSEL_STYLE_PROFILE.slideArchetypes[0].id,
      slideClass: position === '1' ? 'cover' as const : 'content' as const,
      layout: { photoSpots: spots, source: 'reconciled_component_analysis' as const, confidence: 0.9, warnings: [] },
    })),
  }
}
const photoSlide = (position: number): CarouselRenderSlide => ({
  position, kind: 'news', headline: 'h',
  resolvedImageUrl: 'data:image/png;base64,iVBORw0KGgo=',
  asset: {
    assetType: 'real_photo', reasonCode: 'web_search_relevant_image', candidateId: `c${position}`,
    // A photo the desk approved.
    photoDesk: { outcome: 'placed', candidate_id: `c${position}`, source_url: `https://news/${position}`, scores: { total: 0.9, semantic: 0.9, entity: 0.2, same_event: true }, checks: {}, checks_passed: [] },
  },
})
const manifest = (slidePosition: number, stylePosition: number): CarouselReferenceManifest =>
  ({ version: 1, slidePosition, entries: [{ role: 'style', url: `https://set/${stylePosition}.png`, position: stylePosition }] })
const input = (styleProfile: CarouselStyleProfile, slides: CarouselRenderSlide[]) =>
  ({ runId: 'r', contentOutputId: 'o', width: 1080, height: 1350, theme: {}, styleProfile, slides } as unknown as CarouselRenderInput)

const operatorSlide = (position: number): CarouselRenderSlide => ({
  ...photoSlide(position),
  asset: { assetType: 'real_photo', reasonCode: 'operator_upload_selected', candidateId: `operator-photo-${position}`, reasonCodes: ['operator_supplied_photo'] },
})
const withMediaBox = (styleProfile: CarouselStyleProfile, position: number): CarouselStyleProfile => ({
  ...styleProfile,
  referenceSequence: styleProfile.referenceSequence.map((entry) => entry.position === position && entry.layout
    ? { ...entry, layout: { ...entry.layout, mediaBox: { x: 0.05, y: 0.1, width: 0.9, height: 0.45 }, mediaBoxSource: 'photo_ask' as const } }
    : entry),
})

describe('ENG-891 — each slide\'s photo mode', () => {
  it('window where the routed reference shows a photo; a desk photo elsewhere keeps its pixels (ENG-986); artwork and text cards as asked', () => {
    const slides = [
      photoSlide(1),
      photoSlide(2),
      { position: 3, kind: 'news', headline: 'h', asset: { assetType: 'typographic_fallback', reasonCode: 'no_semantic_image_match', reasonCodes: ['photo_desk_no_photo_artwork'] } } as CarouselRenderSlide,
      { position: 4, kind: 'news', headline: 'h', asset: { assetType: 'typographic_fallback', reasonCode: 'layout_has_no_picture' } } as CarouselRenderSlide,
    ]
    // Two separate spots (ENG-2239: one spot twice is a single window, never two).
    const lower = { box: { x: 0, y: 0.62, width: 1, height: 0.3 }, overlayRoles: [] }
    const plans = planPhotoSlides({
      input: input(profile({ 1: [spot, lower], 2: [] }), slides),
      manifests: [manifest(1, 1), manifest(2, 2), manifest(3, 1), manifest(4, 2)],
      analyses: [],
      requirements: [],
    })
    expect(plans.map((plan) => [plan.mode, plan.reason])).toEqual([
      ['window', 'reference_has_photo_spot'],
      // ENG-986 — a desk photo is never redrawn: no spot and no picture box → the template, real pixels.
      ['template', 'real_photo_has_no_window'],
      ['artwork', 'no_photo_passed_the_desk'],
      ['standard', 'no_picture_on_this_slide'],
    ])
    // ENG-1893 — every usable spot is a window for a real photo: none is left a painted panel.
    expect(plans[0]).toMatchObject({ spots: [spot, lower], extraSpots: false, stylePosition: 1, styleUrl: 'https://set/1.png' })
    expect(plans[0]).toMatchObject({ keepReal: true })
  })

  it('ENG-986 — a DESK photo is never redrawn: a cut-out set windows it; with no spot it takes the picture box, else the template', () => {
    const slides = [photoSlide(1), photoSlide(2)]
    // Staging 2 Oct (OpenAI, Ronaldo): a cut-out set used to redraw the desk's photo with faceless people.
    const cutout = planPhotoSlides({ input: input(profile({ 1: [spot] }), slides), manifests: [manifest(1, 1), manifest(2, 1)], analyses: [], requirements: [] })
    expect(cutout.map((plan) => [plan.mode, plan.reason, plan.keepReal])).toEqual([
      ['window', 'reference_has_photo_spot', true],
      ['window', 'reference_has_photo_spot', true],
    ])
    // No spot: slide 1's layout has a picture box (the window goes there); slide 2's has none.
    const noSpots = planPhotoSlides({ input: input(withMediaBox(profile({ 1: [], 2: [] }), 1), slides), manifests: [manifest(1, 1), manifest(2, 2)], analyses: [], requirements: [] })
    expect(noSpots.map((plan) => [plan.mode, plan.reason, plan.keepReal])).toEqual([
      ['window', 'picture_box', true],
      ['template', 'real_photo_has_no_window', true],
    ])
    const named = planPhotoSlides({
      input: input(profile({ 1: [] }), slides),
      manifests: [manifest(1, 1), manifest(2, 1)],
      analyses: [{ candidateId: 'c1', depictsIdentifiablePeople: true }, { candidateId: 'c2', depictsIdentifiablePeople: false }],
      requirements: [{ position: 1, kind: 'named_person' }, { position: 2, kind: 'named_person' }],
    })
    // Review, 1 Oct (#14): never dropped for artwork — the approved photo stays real.
    expect(named.map((plan) => [plan.mode, plan.reason])).toEqual([['template', 'real_photo_has_no_window'], ['template', 'real_photo_has_no_window']])
    // A cited photo the desk never checked: a named person's with people in it is kept real too.
    const cited = { ...photoSlide(1), asset: { ...photoSlide(1).asset, photoDesk: undefined } }
    const citedNamed = planPhotoSlides({ input: input(profile({ 1: [] }), [cited]), manifests: [manifest(1, 1)], analyses: [{ candidateId: 'c1', depictsIdentifiablePeople: true }], requirements: [{ position: 1, kind: 'named_person' }] })
    expect(citedNamed.map((plan) => [plan.mode, plan.reason, plan.keepReal])).toEqual([['template', 'named_person_never_redrawn', undefined]])
  })

  it('a real-photos ask or the operator\'s own photo is never redrawn: a photo spot, else the layout\'s picture box, else the template', () => {
    const slides = [photoSlide(1), photoSlide(2)]
    const noSpots = profile({ 1: [], 2: [] })
    // The ask: slide 1's layout has ENG-846's picture box (the window goes there); slide 2's has none.
    const asked = planPhotoSlides({ input: input(withMediaBox(noSpots, 1), slides), manifests: [manifest(1, 1), manifest(2, 2)], analyses: [], requirements: [], photoAsk: true })
    expect(asked.map((plan) => [plan.mode, plan.reason, plan.keepReal])).toEqual([
      ['window', 'photo_ask_picture_box', true],
      ['template', 'real_photo_has_no_window', true],
    ])
    expect(asked[0].spots).toEqual([{ box: { x: 0.05, y: 0.1, width: 0.9, height: 0.45 }, overlayRoles: [] }])
    // A cut-out set on a photo ask: the photo still goes in the reference's window, untouched.
    const cutoutAsk = planPhotoSlides({ input: input(profile({ 1: [spot] }), [photoSlide(1)]), manifests: [manifest(1, 1)], analyses: [], requirements: [], photoAsk: true })
    expect(cutoutAsk.map((plan) => [plan.mode, plan.reason])).toEqual([['window', 'reference_has_photo_spot']])
    // The operator's own photo on a deck with no ask, and a named person on it: never redrawn, never dropped.
    const operator = planPhotoSlides({
      input: input(noSpots, [operatorSlide(1)]),
      manifests: [manifest(1, 1)],
      analyses: [{ candidateId: 'operator-photo-1', depictsIdentifiablePeople: true }],
      requirements: [{ position: 1, kind: 'named_person' }],
    })
    expect(operator.map((plan) => [plan.mode, plan.reason, plan.keepReal])).toEqual([['template', 'real_photo_has_no_window', true]])
  })

  it('on a cut-out set a named person\'s photo still goes in the reference\'s window, untouched (review, 1 Oct)', () => {
    const plans = planPhotoSlides({
      input: input(profile({ 1: [spot] }), [photoSlide(1), photoSlide(2)]),
      manifests: [manifest(1, 1), manifest(2, 1)],
      analyses: [{ candidateId: 'c1', depictsIdentifiablePeople: true }, { candidateId: 'c2', depictsIdentifiablePeople: false }],
      requirements: [{ position: 1, kind: 'named_person' }],
    })
    expect(plans.map((plan) => [plan.mode, plan.reason])).toEqual([['window', 'reference_has_photo_spot'], ['window', 'reference_has_photo_spot']])
  })

  it('a non-desk slide\'s cited photo is windowed or kept as CONTENT, as before (review, 1 Oct)', () => {
    const cited = (position: number): CarouselRenderSlide => ({ ...photoSlide(position), asset: { assetType: 'real_photo', reasonCode: 'verified_source_relevant_image', candidateId: `verified-source-image-${position}` } })
    const plans = planPhotoSlides({ input: input(profile({ 1: [spot], 2: [] }), [cited(1), cited(2)]), manifests: [manifest(1, 1), manifest(2, 2)], analyses: [], requirements: [] })
    expect(plans.map((plan) => [plan.mode, plan.reason])).toEqual([['window', 'reference_has_photo_spot'], ['standard', 'photo_not_from_the_desk']])
    expect(plans[0]).not.toHaveProperty('keepReal')
    // On a cut-out set too: the window, never a redrawing.
    const cutout = planPhotoSlides({ input: input(profile({ 1: [spot] }), [cited(1)]), manifests: [manifest(1, 1)], analyses: [], requirements: [] })
    expect(cutout[0]).toMatchObject({ mode: 'window' })
  })

  it('a gradient STYLE lays over its photo is not "painted as usual" over the window: the compositor draws it', () => {
    const graded = { ...spot, overlayRoles: ['headline', 'gradient'] }
    expect(photoSpotFades(graded)).toEqual(['bottom'])
    expect(photoSpotFades({ ...graded, fade: 'top' })).toEqual(['top'])
    expect(photoSpotFades(spot)).toEqual([])
    const rules = photoWindowPromptRules({ spots: [graded], key: 'magenta', prekeyed: true, slide: { width: 1080, height: 1350 }, cropPx: 0 })
    expect(rules.picture).toContain('the headline STYLE sets over its photograph')
    expect(rules.picture).not.toMatch(/the [a-z, ]*gradient[a-z, ]* STYLE sets over its photograph/)
  })

  it('ENG-891 (staging run 51373c39) — a usable window under 85% of the rows asked for is short, at the edge that fell short', async () => {
    const W = 1080, H = 1350
    const paint = async (rows: (y: number) => [number, number, number]) => {
      const raw = Buffer.alloc(W * H * 3)
      for (let y = 0; y < H; y++) { const c = rows(y); for (let x = 0; x < W; x++) raw.set(c, (y * W + x) * 3) }
      return sharp(raw, { raw: { width: W, height: H, channels: 3 } }).png().toBuffer()
    }
    const KEY: [number, number, number] = [243, 3, 235], WHITE: [number, number, number] = [245, 245, 245], PANEL: [number, number, number] = [18, 18, 22]
    const spots = [{ box: { x: 0, y: 0, width: 1, height: 0.678 }, overlayRoles: [] }]
    // Staging slide 2: 610 of the 870 rows asked for, IoU 0.70 — through the gate, and short at the foot.
    // Keyed to 602, the headline from 622: the run-on takes it to 610.
    const short = await checkPhotoWindow({ png: await paint((y) => (y < 602 ? KEY : y >= 622 && y < 742 ? WHITE : PANEL)), spots, key: 'magenta', prekeyed: true, cropPx: 45, offsetPx: 90 })
    expect(short.requested[0]).toMatchObject({ y0: 0, y1: 870 })
    expect(short.gate.usable).toBe(true)
    expect(photoWindowReach(short)).toEqual({ measuredPx: 610, targetPx: 870, coverage: 0.701, heightRatio: 0.701, short: true, measuredY0: 0, measuredY1: 610, edge: 'bottom' })
    const full = await checkPhotoWindow({ png: await paint((y) => (y < 840 ? KEY : y >= 860 && y < 980 ? WHITE : PANEL)), spots, key: 'magenta', prekeyed: true, cropPx: 45, offsetPx: 90 })
    expect(photoWindowReach(full)).toMatchObject({ short: false })
    expect(photoWindowReach(full)).not.toHaveProperty('edge')
    // Review, round 1 — short at the TOP: a masthead painted from 150 to 280, the window from 300 to the
    // requested foot; the run-on climbs to 292 (12 rows under the masthead).
    const late = await checkPhotoWindow({ png: await paint((y) => (y >= 150 && y < 280 ? WHITE : y >= 300 && y < 870 ? KEY : PANEL)), spots, key: 'magenta', prekeyed: true, cropPx: 45, offsetPx: 90 })
    expect(late.gate.usable).toBe(true)
    const reach = photoWindowReach(late)!
    expect(reach).toMatchObject({ measuredY0: 292, measuredY1: 870, short: true, edge: 'top' })
    // The repaint says the window STARTED late, never that it "stopped" early.
    const rules = photoWindowPromptRules({ spots, key: 'magenta', prekeyed: true, slide: { width: 1080, height: 1350 }, cropPx: 45, short: { paintedY0: reach.measuredY0 + 90, paintedY1: reach.measuredY1 + 90, edge: reach.edge! } })
    expect(rules.picture).toContain('- WINDOW HEIGHT — YOUR LAST PAINT LEFT THE WINDOW SHORT: it started at y 382 px; this slide\'s window runs from y 0 to y 960 px.')
    expect(rules.picture).not.toContain('it stopped at')
  })

  it('ENG-891 review, round 1 — the height repaint line says only what is true of the slide', () => {
    const slide = { width: 1080, height: 1350 }
    const bottom = { paintedY0: 0, paintedY1: 700, edge: 'bottom' as const }
    // No TYPE SIZE line, and STYLE sets no headline over the photo: neither is mentioned.
    const plain = photoWindowPromptRules({ spots: [spot], key: 'magenta', prekeyed: true, slide, cropPx: 45, short: bottom })
    expect(plain.window).toBe(true)
    expect(plain.picture).toContain('- WINDOW HEIGHT — YOUR LAST PAINT LEFT THE WINDOW SHORT: it stopped at y 700 px; this slide\'s window runs from y 0 to y 855 px. Paint it that full height. Fit the copy in the space STYLE gives it outside the window: set the type smaller, never the window shorter.')
    expect(plain.picture).not.toContain('TYPE SIZE')
    expect(plain.picture).not.toContain('window\'s foot')
    // Sizes measured, the headline not over the photo.
    const sized = photoWindowPromptRules({ spots: [spot], key: 'magenta', prekeyed: true, slide, cropPx: 45, typeSizes: { headline: { sizePx: 52, lines: 1 } }, short: bottom })
    expect(sized.picture).toContain('Fit the copy in the space STYLE gives it outside the window, at the sizes in the TYPE SIZE line: set the type smaller')
    // Sizes measured and the headline over the photo's foot.
    const over = photoWindowPromptRules({ spots: [spot], key: 'magenta', prekeyed: true, slide, cropPx: 45, typeSizes: { headline: { sizePx: 52, lines: 1, overPicture: 'foot' } }, short: { paintedY0: 100, paintedY1: 700, edge: 'both' } })
    expect(over.picture).toContain('it ran only from y 100 to y 700 px')
    expect(over.picture).toContain('Fit the headline over the window\'s foot and the body below it, as STYLE sets them, at the sizes in the TYPE SIZE line: set the type smaller, never the window shorter.')
    // Review, round 2 — a headline elsewhere on the photo: neutral, no "foot".
    const within = photoWindowPromptRules({ spots: [spot], key: 'magenta', prekeyed: true, slide, cropPx: 45, typeSizes: { headline: { sizePx: 52, overPicture: 'within' } }, short: bottom })
    expect(within.picture).toContain('Fit the headline over the window where STYLE sets it, and the rest of the copy where STYLE places it, at the sizes in the TYPE SIZE line')
    expect(within.picture).not.toContain('foot')
    // No short window: no line at all.
    expect(photoWindowPromptRules({ spots: [spot], key: 'magenta', prekeyed: true, slide, cropPx: 45 }).picture).not.toContain('WINDOW HEIGHT')
  })

  it('a reference whose face scan failed is never pre-keyed for the painter (review, 1 Oct)', async () => {
    const plan = planPhotoSlides({ input: input(profile({ 1: [spot] }), [photoSlide(1)]), manifests: [manifest(1, 1)], analyses: [], requirements: [] })[0]
    const image = { base64: (await sharp({ create: { width: 54, height: 67, channels: 3, background: '#224466' } }).png().toBuffer()).toString('base64'), mimeType: 'image/png' }
    const failed = await preparePhotoWindow({ slidePosition: 1, manifest: manifest(1, 1), plan, reference: { url: 'https://set/1.png', image, palette: [], faceScanFailed: true } })
    expect(failed).toBeNull()
    const ok = await preparePhotoWindow({ slidePosition: 1, manifest: manifest(1, 1), plan, reference: { url: 'https://set/1.png', image, palette: [] } })
    expect(ok?.prepared.trace).not.toHaveProperty('faceScanFailed')
  })

  it('staging 29 Sep — the artwork rules say again, after the STYLE description, that the picture is made', () => {
    const rules = photoArtworkPromptRules()
    expect(rules.picture).toContain('PAINTED ARTWORK, NOT A PHOTOGRAPH')
    expect(rules.picture).toContain('belong to the reference\'s own photo, which this slide does not have')
    // Review, round 3 — "any picture": the last word never asserts a picture STYLE may not have.
    expect(rules.closingNote).toContain('ANY PICTURE ON THIS SLIDE IS ARTWORK, NOT A PHOTOGRAPH')
    // Review, round 1: nothing reads as "drop STYLE's typography".
    expect(rules.closingNote).toContain('Keep everything else from STYLE — palette, typography, light and composition — only the treatment is not photographic.')
    expect(photoArtworkPromptRules({ figureBan: true }).closingNote).toBe(rules.closingNote)
  })

  it('ENG-1358 — in the photographic register the desk\'s no-photo slide is a photo-style picture of a thing', () => {
    const rules = photoArtworkPromptRules({ register: 'photographic' })
    expect(rules.picture).toContain(PHOTO_DESK_PHOTOGRAPHIC_RULE)
    // ENG-2233 — the real thing the slide names; never people or invented writing.
    expect(rules.picture).toContain('NO PEOPLE AT ALL')
    expect(rules.picture).toContain('NO INVENTED WRITING')
    expect(rules.picture).toContain('the named product, vehicle, object, building, place, interior or scene')
    expect(rules.picture).not.toContain('no buildings, streets, skylines, landmarks or recognisable places')
    expect(rules.picture).not.toContain(PHOTO_DESK_ARTWORK_RULE)
    expect(rules.picture).not.toContain('NEVER A FAKE PHOTO')
    expect(rules.closingNote).toBe(PHOTO_DESK_PHOTOGRAPHIC_CLOSING_NOTE)
    // The illustration register is untouched.
    expect(photoArtworkPromptRules({ register: 'illustration' })).toEqual(photoArtworkPromptRules())
  })

  it('ENG-1358 / ENG-2233 — the photographic repaint paints the same subject with nobody in it; the flat icon after it is today\'s illustrated one', () => {
    const photographed = photographicRepaintPromptRules()
    expect(photographed.picture).toContain(PHOTO_DESK_PHOTOGRAPHIC_RULE)
    expect(photographed.picture).toContain(PHOTOGRAPHIC_REPAINT_RULE)
    expect(photographed.picture).not.toContain(PHOTOREAL_REPAINT_RULE)
    expect(photographed.closingNote).toBe(PHOTOGRAPHIC_REPAINT_CLOSING_NOTE)
    // ENG-2233 — the same subject again, with nobody and no invented writing (no longer one symbolic object).
    expect(PHOTOGRAPHIC_REPAINT_RULE).toContain('NO PEOPLE AT ALL')
    expect(PHOTOGRAPHIC_REPAINT_RULE).toContain('NO INVENTED WRITING')
    expect(PHOTOGRAPHIC_REPAINT_RULE).toContain('Paint the same subject again')
    const icon = photorealRepaintPromptRules({ simplified: true })
    expect(icon.picture).toContain(PHOTO_DESK_ARTWORK_RULE)
    expect(icon.picture).toContain(SIMPLIFIED_REPAINT_RULE)
  })

  it('a CC BY-SA photo is never redrawn: placed in a window where there is one, else by the template (review, 1 Oct)', () => {
    const bySa = (position: number): CarouselRenderSlide => ({ ...photoSlide(position), asset: { ...photoSlide(position).asset, credit: 'Photo: A / Wikimedia Commons, CC BY-SA 4.0' } })
    const noSpot = planPhotoSlides({ input: input(profile({ 1: [] }), [bySa(1)]), manifests: [manifest(1, 1)], analyses: [], requirements: [] })
    expect(noSpot.map((plan) => [plan.mode, plan.reason])).toEqual([['template', 'real_photo_has_no_window']])
    // A cited ShareAlike photo the desk never checked: the template too, not the painter's CONTENT.
    const cited = { ...bySa(1), asset: { ...bySa(1).asset, photoDesk: undefined } }
    const citedPlan = planPhotoSlides({ input: input(profile({ 1: [] }), [cited]), manifests: [manifest(1, 1)], analyses: [], requirements: [] })
    expect(citedPlan.map((plan) => [plan.mode, plan.reason])).toEqual([['template', 'share_alike_never_redrawn']])
    const cutout = planPhotoSlides({ input: input(profile({ 1: [spot] }), [bySa(1)]), manifests: [manifest(1, 1)], analyses: [], requirements: [] })
    expect(cutout.map((plan) => plan.mode)).toEqual(['window'])
    expect(isShareAlikePhoto(photoSlide(1))).toBe(false)
  })

  it('the picture-box window is read off the SAME reference the key is painted on (review, 1 Oct)', () => {
    const routed = withMediaBox(profile({ 1: [], 2: [] }), 2)
    // Slide 1 is routed to reference 2 by its manifest: reference 2's box, never reference 1's.
    const plans = planPhotoSlides({ input: input(routed, [photoSlide(1)]), manifests: [manifest(1, 2)], analyses: [], requirements: [], photoAsk: true })
    expect(plans[0]).toMatchObject({ mode: 'window', reason: 'photo_ask_picture_box', stylePosition: 2 })
    const unrouted = withMediaBox(profile({ 1: [], 2: [] }), 1)
    const none = planPhotoSlides({ input: input(unrouted, [photoSlide(1)]), manifests: [manifest(1, 2)], analyses: [], requirements: [], photoAsk: true })
    expect(none[0]).toMatchObject({ mode: 'template', reason: 'real_photo_has_no_window' })
  })

  it('ENG-984 fix-up — a photo space too small to show the photo is never used: the picture box, else the template (Design 5, slide 2)', () => {
    // Design 5's second reference as staging stores it: the body panel cut its photo spot to the top
    // 8% (1080x108); its picture box is a 352x713 column on the right.
    const strip = { box: { x: 0, y: 0, width: 1, height: 0.0797 }, overlayRoles: [] }
    const column = { x: 0.665, y: 0.226, width: 0.326, height: 0.528 }
    const withBox = (styleProfile: CarouselStyleProfile, box: typeof column): CarouselStyleProfile => ({
      ...styleProfile,
      referenceSequence: styleProfile.referenceSequence.map((entry) => entry.layout ? { ...entry, layout: { ...entry.layout, mediaBox: box } } : entry),
    })
    const design5 = withBox(profile({ 1: [strip] }), column)
    const slides = [operatorSlide(1), photoSlide(2)]
    const plans = planPhotoSlides({ input: input(design5, slides), manifests: [manifest(1, 1), manifest(2, 1)], analyses: [], requirements: [] })
    expect(plans.map((plan) => [plan.mode, plan.reason, plan.keepReal])).toEqual([
      ['window', 'photo_spot_too_small_picture_box', true],
      ['window', 'photo_spot_too_small_picture_box', true],
    ])
    expect(plans[0].spots).toEqual([{ box: column, overlayRoles: [] }])
    // The strip is still a photograph STYLE shows: the painter is told to keep it a plain panel.
    expect(plans[0].extraSpots).toBe(true)
    // A cited photo the desk never checked went in the strip as real pixels: it is never redrawn now.
    const cited = { ...photoSlide(1), asset: { ...photoSlide(1).asset, photoDesk: undefined } }
    expect(planPhotoSlides({ input: input(design5, [cited]), manifests: [manifest(1, 1)], analyses: [], requirements: [] })[0])
      .toMatchObject({ mode: 'window', reason: 'photo_spot_too_small_picture_box' })
    // The desk sizes the same place: the column, and the slide still needs a real photo.
    expect(photoWindowSizes({ input: input(design5, slides), styleCount: 1 }).get(1)).toEqual({ width: 352, height: 713, photoSpot: true, spotCount: 0 })

    // No picture box, or one that is a strip too (Aurum's 272x46): ENG-1977 — the photo goes in the strip
    // itself, real pixels in the copied look, never the bare template page.
    for (const styleProfile of [profile({ 1: [strip] }), withBox(profile({ 1: [strip] }), { x: 0.1, y: 0.8, width: 0.252, height: 0.034 })]) {
      const small = planPhotoSlides({ input: input(styleProfile, [operatorSlide(1)]), manifests: [manifest(1, 1)], analyses: [], requirements: [] })
      expect(small.map((plan) => [plan.mode, plan.reason, plan.keepReal])).toEqual([['window', 'photo_spot_small_window', true]])
      expect(small[0]).toMatchObject({ spots: [strip], extraSpots: false, styleUrl: 'https://set/1.png' })
      // The desk's size check keeps the strip's size, as before: there is no better window to size for.
      expect(photoWindowSizes({ input: input(styleProfile, [operatorSlide(1)]), styleCount: 1 }).get(1)).toEqual({ width: 1080, height: 108, photoSpot: true, spotCount: 0 })
    }
    // A picture box that is a strip with no photo spot at all: the template too, never a 46 px window.
    const stripBox = withBox(profile({ 1: [] }), { x: 0.1, y: 0.8, width: 0.252, height: 0.034 })
    expect(planPhotoSlides({ input: input(stripBox, [operatorSlide(1)]), manifests: [manifest(1, 1)], analyses: [], requirements: [] })[0])
      .toMatchObject({ mode: 'template', reason: 'photo_space_too_small' })

    // A larger usable spot on the same reference wins over the strip; the strip is never a window, only kept plain.
    const both = planPhotoSlides({ input: input(profile({ 1: [spot, strip] }), [photoSlide(1)]), manifests: [manifest(1, 1)], analyses: [], requirements: [] })
    expect(both[0]).toMatchObject({ mode: 'window', reason: 'reference_has_photo_spot', spots: [spot], extraSpots: true })
    // The smallest real spaces measured stay windows: Saqib's 413x309 inset, A47's 242x235 picture box.
    const inset = { box: { x: 0.3, y: 0.3, width: 413 / 1080, height: 309 / 1350 }, overlayRoles: [] }
    expect(planPhotoSlides({ input: input(profile({ 1: [inset] }), [photoSlide(1)]), manifests: [manifest(1, 1)], analyses: [], requirements: [] })[0].mode).toBe('window')
    const smallBox = withBox(profile({ 1: [] }), { x: 0.5, y: 0.5, width: 242 / 1080, height: 235 / 1350 })
    expect(planPhotoSlides({ input: input(smallBox, [operatorSlide(1)]), manifests: [manifest(1, 1)], analyses: [], requirements: [] })[0])
      .toMatchObject({ mode: 'window', reason: 'photo_ask_picture_box' })
  })

  it('ENG-1977 — a 3:4 cover with four small arch photo spots windows the real photo in every arch (production 22c79ae2)', () => {
    // The copied "@trans.paperitem" look as production stores it: four 0.194 x 0.219 arches side by side,
    // 210x315 on the 1080x1440 slide, the picture box the first arch. Under the old 216 px line (15% of
    // 1440) every arch was "too small" and the cover went to the bare template.
    const arch = (x: number) => ({ box: { x, y: 0.563, width: 0.194, height: 0.219 }, overlayRoles: [], shape: 'arch' as const })
    const arches = [arch(0.096), arch(0.3), arch(0.505), arch(0.709)]
    const paper: CarouselStyleProfile = {
      ...profile({ 1: arches }),
      referenceSequence: profile({ 1: arches }).referenceSequence.map((entry) => ({ ...entry, layout: { ...entry.layout!, mediaBox: arches[0].box } })),
    }
    const tall = (slides: CarouselRenderSlide[]) => ({ ...input(paper, slides), height: 1440 }) as CarouselRenderInput
    const slides = [photoSlide(1), photoSlide(2)]
    const plans = planPhotoSlides({ input: tall(slides), manifests: [manifest(1, 1), manifest(2, 1)], analyses: [], requirements: [] })
    expect(plans.map((plan) => [plan.mode, plan.reason, plan.keepReal])).toEqual([
      ['window', 'reference_has_photo_spot', true],
      ['window', 'reference_has_photo_spot', true],
    ])
    // Every arch is a window (cut to its arch shape), none left a plain panel.
    expect(plans[0]).toMatchObject({ spots: arches, extraSpots: false, styleUrl: 'https://set/1.png' })
    expect(plans[0].spots?.map((candidate) => candidate.shape)).toEqual(['arch', 'arch', 'arch', 'arch'])
    // The desk sizes each photo for one arch and asks for a photo per arch.
    expect(photoWindowSizes({ input: tall(slides), styleCount: 1 }).get(1)).toEqual({ width: 210, height: 315, photoSpot: true, spotCount: 4 })
    // The line is the measured 202 px on either canvas: a strip stays a strip at 3:4 too.
    expect(isUsablePhotoSpace({ x: 0, y: 0, width: 0.194, height: 0.219 }, { width: 1080, height: 1440 })).toBe(true)
    expect(isUsablePhotoSpace({ x: 0, y: 0, width: 0.194, height: 0.219 }, { width: 1080, height: 1350 })).toBe(true)
    expect(isUsablePhotoSpace({ x: 0, y: 0, width: 1, height: 0.0797 }, { width: 1080, height: 1440 })).toBe(false)
    expect(isUsablePhotoSpace({ x: 0, y: 0, width: 200 / 1080, height: 0.3 }, { width: 1080, height: 1440 })).toBe(false)
  })

  it('ENG-1977 — when no photo spot can fit the photo and there is no picture box, it goes in the largest spot in the copied look, never the bare template', () => {
    // Four arches too small to show a photo (130 px wide), and the picture box is one of them.
    const arch = (x: number, width: number) => ({ box: { x, y: 0.6, width, height: 0.15 }, overlayRoles: [], shape: 'arch' as const })
    const arches = [arch(0.1, 0.12), arch(0.3, 0.12), arch(0.5, 0.125), arch(0.7, 0.12)]
    const paper: CarouselStyleProfile = {
      ...profile({ 1: arches }),
      referenceSequence: profile({ 1: arches }).referenceSequence.map((entry) => ({ ...entry, layout: { ...entry.layout!, mediaBox: arches[0].box } })),
    }
    const tall = (slides: CarouselRenderSlide[]) => ({ ...input(paper, slides), height: 1440 }) as CarouselRenderInput
    const plans = planPhotoSlides({ input: tall([photoSlide(1)]), manifests: [manifest(1, 1)], analyses: [], requirements: [] })
    expect(plans[0]).toMatchObject({ mode: 'window', reason: 'photo_spot_small_window', keepReal: true, stylePosition: 1, styleUrl: 'https://set/1.png' })
    // The largest arch takes the photo; the other arches are photographs STYLE shows: kept plain panels.
    expect(plans[0].spots).toEqual([arches[2]])
    expect(plans[0].extraSpots).toBe(true)
    // The desk checks the photo at that arch's size, one photo.
    expect(photoWindowSizes({ input: tall([photoSlide(1)]), styleCount: 1 }).get(1)).toEqual({ width: 135, height: 216, photoSpot: true, spotCount: 0 })
    // With no STYLE reference to paint the look from, the template still places it (real pixels).
    const unrouted: CarouselReferenceManifest = { version: 1, slidePosition: 1, entries: [] }
    expect(planPhotoSlides({ input: tall([photoSlide(1)]), manifests: [unrouted], analyses: [], requirements: [] })[0])
      .toMatchObject({ mode: 'template', reason: 'real_photo_has_no_window' })
  })

  it('structured mode keeps an asked-for or operator photo real (the template); other slides paint as before', () => {
    const plans = planStructuredPhotoSlides({ input: input(profile({ 1: [spot] }), [photoSlide(1), operatorSlide(2), { position: 3, kind: 'news', headline: 'h', asset: { assetType: 'typographic_fallback', reasonCode: 'layout_has_no_picture' } } as CarouselRenderSlide]), photoAsk: false })
    expect(plans.map((plan) => plan.mode)).toEqual(['standard', 'template', 'standard'])
    const asked = planStructuredPhotoSlides({ input: input(profile({ 1: [spot] }), [photoSlide(1)]), photoAsk: true })
    expect(asked[0]).toMatchObject({ mode: 'template', reason: 'structured_mode_has_no_photo_window', keepReal: true })
  })

  it('reads the key palette and the treatment from the STYLE description, and knows a cut-out set', () => {
    const summary = 'STYLE, DESCRIBED — this is what to take from the STYLE reference:\n- Palette: #F4D48A, #E89E19, #592837\n- Typography: bold sans\n- Treatment: cutout collage of figures on flat blobs'
    expect(parseStyleSummary(summary)).toEqual({ palette: ['#F4D48A', '#E89E19', '#592837'], treatment: 'cutout collage of figures on flat blobs' })
    expect(parseStyleSummary(undefined)).toEqual({ palette: [] })
    expect(isCutoutTreatment('cutout collage')).toBe(true)
    expect(isCutoutTreatment('cut-out figures')).toBe(true)
    expect(isCutoutTreatment('photographic, black and white, grain')).toBe(false)
    // A negated clause is not a cut-out set (review, 1 Oct).
    expect(isCutoutTreatment('photographic, no cut-outs or collage')).toBe(false)
    expect(isCutoutTreatment('not a collage; full-bleed photograph')).toBe(false)
    expect(isCutoutTreatment('clean photography without cutouts')).toBe(false)
    expect(isCutoutTreatment('flat colour, no gradients, cutout figures')).toBe(true)
    expect(isCutoutTreatment('photographic but collage textures')).toBe(true)
  })

  it('applies a black-and-white spot and a cool duotone, never a warm one (the Full-Bleed Hero sepia complaint)', async () => {
    const reference = async (colour: [number, number, number], gradient = true) => {
      const raw = Buffer.alloc(100 * 100 * 3)
      for (let i = 0; i < 100 * 100; i++) {
        const t = gradient ? (i % 100) / 100 : 1
        raw.set(colour.map((c) => Math.round(c * (0.3 + 0.7 * t))), i * 3)
      }
      const png = await sharp(raw, { raw: { width: 100, height: 100, channels: 3 } }).png().toBuffer()
      return { url: 'u', palette: [], image: { base64: png.toString('base64'), mimeType: 'image/png' } }
    }
    const full = { box: { x: 0, y: 0, width: 1, height: 1 }, overlayRoles: [] }
    expect(await photoWindowTreatment(await reference([200, 200, 200]), full)).toMatchObject({ applied: true, treatment: { type: 'monochrome' } })
    expect(await photoWindowTreatment(await reference([60, 110, 230]), full)).toMatchObject({ applied: true, treatment: { type: 'duotone' } })
    expect(await photoWindowTreatment(await reference([220, 140, 60]), full)).toMatchObject({ applied: false, reason: 'warm_tone_not_a_treatment' })
    expect(await photoWindowTreatment(undefined, full)).toEqual({ treatment: null, applied: false, reason: 'reference_unreadable' })
  })

  it('names each outcome with its reason codes', () => {
    expect(photoWindowReasonCodes({ mode: 'window', outcome: 'window' })).toEqual(['photo_window'])
    expect(photoWindowReasonCodes({ mode: 'window', outcome: 'hard_composite' })).toEqual(['photo_window', 'photo_window_hard_composite', 'photo_window_gate_failed'])
    // The chain's last step: the template keeps the photo real (ENG-986: never a redrawing).
    expect(photoWindowReasonCodes({ mode: 'window', outcome: 'template' })).toEqual(['photo_placed_in_template', 'photo_window_gate_failed'])
    expect(photoWindowReasonCodes({ mode: 'template', reason: 'named_person_never_redrawn' })).toEqual(['photo_placed_in_template'])
    expect(photoWindowReasonCodes(null)).toEqual([])
    // ENG-891 (staging run 51373c39) — a height repaint passed the gate first time; a window still short is a note.
    expect(photoWindowReasonCodes({ mode: 'window', outcome: 'window_height_repainted' })).toEqual(['photo_window', 'photo_window_repainted'])
    expect(photoWindowReasonCodes({ mode: 'window', outcome: 'window', window_short: { measured_px: 610, target_px: 870, share: 0.701 } })).toEqual(['photo_window', 'photo_window_short'])
  })
})

/**
 * Staging, 29 Sep, review round 1 — a spot is read off its reference's pixels ONCE, before the photo
 * desk sizes its windows, and written onto the render's profile: never under the body copy, the
 * pixels' fade winning, and the desk and the painter on the same spot.
 */
describe('staging 29 Sep — the photo spots read off the routed references\' pixels', () => {
  const W = 540, H = 675
  /** Design 3's shape: a textured photo darkening from 0.5 to black at 0.69, then a flat black panel. */
  function design3(options: { copyOnTail?: boolean } = {}) {
    const data = Buffer.alloc(W * H * 3)
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const f = y / H
      const t = f < 0.5 ? 0 : Math.min(1, (f - 0.5) / 0.19)
      const base = [60 + ((x * 7 + y * 3) % 170), 50 + ((x * 3 + y * 5) % 150), 40 + ((x + y * 2) % 160)]
      // Body copy set on the gradient's tail, 0.60–0.66 (white glyph strokes).
      const glyph = options.copyOnTail && f >= 0.6 && f < 0.66 && x > 60 && x < 480 && x % 9 < 4
      data.set(glyph ? [255, 255, 255] : f >= 0.69 ? [0, 0, 0] : base.map((v) => Math.round(v * (1 - t))), (y * W + x) * 3)
    }
    return { data, width: W, height: H, channels: 3 }
  }
  const component = (role: 'media' | 'headline' | 'body', box: { x: number; y: number; width: number; height: number }) =>
    ({ role, box, evidence: { source: 'vision_classification' as const, confidence: 0.95 } })
  function profileWith(params: { spot: { box: { x: number; y: number; width: number; height: number }; overlayRoles: string[]; fade?: 'top' | 'bottom' }; body: { x: number; y: number; width: number; height: number } }): CarouselStyleProfile {
    return {
      ...DEFAULT_CAROUSEL_STYLE_PROFILE,
      referenceCount: 1,
      referenceAnalysis: {
        version: 1, accountId: 'set', analysedAt: '2026-09-29T00:00:00.000Z',
        slides: [{ version: 1, position: 1, status: 'analysed', slideType: 'image_text_split', warnings: [], components: [
          component('media', params.spot.box),
          component('headline', { x: 0.2, y: 0.63, width: 0.6, height: 0.045 }),
          component('body', params.body),
        ] }],
      },
      referenceSequence: [{
        position: 1,
        archetypeId: DEFAULT_CAROUSEL_STYLE_PROFILE.slideArchetypes[0].id,
        slideClass: 'cover',
        layout: {
          photoSpots: [params.spot],
          bodySlot: { box: params.body, presence: 'required', typography: { sizePx: 31 } },
          backgroundTreatment: { type: 'solid_panel', box: { x: 0, y: params.spot.box.height, width: 1, height: 1 - params.spot.box.height }, color: '#000000', opacity: 1, confidence: 0.88, source: 'pixel_measurement' },
          source: 'reconciled_component_analysis', confidence: 0.9, warnings: [],
        },
      }],
    } as unknown as CarouselStyleProfile
  }
  const cut = { box: { x: 0, y: 0, width: 1, height: 0.585 }, overlayRoles: [] as string[] }

  it('runs a spot the analysis cut in the gradient on to the flat panel, with the pixels\' fade and the headline now over it', () => {
    const profile = profileWith({ spot: cut, body: { x: 0.05, y: 0.709, width: 0.9, height: 0.22 } })
    const { profile: read, changes } = withPixelReadPhotoSpots(profile, new Map([[1, design3()]]))
    const [spot] = referencePhotoSpots(read, 1)
    expect(spot.box.height).toBeGreaterThan(0.66)
    // Never past the body copy's top less its panel padding (0.709 − 0.022).
    expect(spot.box.height).toBeLessThanOrEqual(0.709 - 0.0218 + 1e-9)
    expect(spot).toMatchObject({ overlayRoles: ['headline'], pixelReading: { analysedBox: cut.box, fade: 'bottom' } })
    expect(photoSpotFades(spot)).toEqual(['bottom'])
    expect(changes).toHaveLength(1)
    // Read once: a spot already read is left as it is.
    expect(withPixelReadPhotoSpots(read, new Map([[1, design3()]])).changes).toEqual([])
    // A position with no image keeps the analysis's spot.
    expect(withPixelReadPhotoSpots(profile, new Map()).profile).toBe(profile)
  })

  it('finding 1 — body copy set on the gradient\'s tail: the spot stops above it, so no key over the body and no photo under it', async () => {
    const body = { x: 0.05, y: 0.6, width: 0.9, height: 0.06 }
    const profile = profileWith({ spot: { box: { x: 0, y: 0, width: 1, height: 0.55 }, overlayRoles: [] }, body })
    const reference = design3({ copyOnTail: true })
    const { profile: read } = withPixelReadPhotoSpots(profile, new Map([[1, reference]]))
    const [spot] = referencePhotoSpots(read, 1)
    expect(spot.box.y + spot.box.height).toBeLessThanOrEqual(body.y)
    expect(spot.pixelReading).toMatchObject({ stoppedAt: 'copy' })
    // Without the layout's limit the pixels alone would have run it on over the copy to the flat panel.
    expect(readReferencePhotoSpot(reference, { x: 0, y: 0, width: 1, height: 0.55 }).box.height).toBeGreaterThan(body.y + body.height)
    // The pre-keyed reference keys nothing in the body's rows.
    const plan = planPhotoSlides({ input: input(read, [photoSlide(1)]), manifests: [manifest(1, 1)], analyses: [], requirements: [] })[0]
    const png = await sharp(reference.data, { raw: { width: W, height: H, channels: 3 } }).png().toBuffer()
    const prepared = (await preparePhotoWindow({ slidePosition: 1, manifest: manifest(1, 1), plan, reference: { url: 'https://set/1.png', image: { base64: png.toString('base64'), mimeType: 'image/png' }, palette: [] } }))!
    const keyed = await sharp(Buffer.from(prepared.prepared.image!.base64, 'base64')).removeAlpha().raw().toBuffer({ resolveWithObject: true })
    const keyRgb = PHOTO_WINDOW_KEYS[prepared.key].rgb
    let keyInBody = 0
    for (let y = Math.round(body.y * keyed.info.height); y < Math.round((body.y + body.height) * keyed.info.height); y++) {
      for (let x = 0; x < keyed.info.width; x++) {
        const p = (y * keyed.info.width + x) * 3
        if (keyed.data[p] === keyRgb[0] && keyed.data[p + 1] === keyRgb[1] && keyed.data[p + 2] === keyRgb[2]) keyInBody++
      }
    }
    expect(keyInBody).toBe(0)
    // And the photo is asked for (and filled) no lower than the spot: above the body.
    const requested = providerWindowBox(plan.spots![0].box, { width: 1080, height: 1350 }, 45)
    expect(requested.y1).toBeLessThanOrEqual(Math.round(45 + body.y * 1350))
    // Finding 13 — the repaint's other key reuses the first preparation's choice, and keys the same spot.
    const other = prepared.key === 'green' ? 'magenta' as const : 'green' as const
    const repaint = (await preparePhotoWindow({ slidePosition: 1, manifest: manifest(1, 1), plan, reference: { url: 'https://set/1.png', image: { base64: png.toString('base64'), mimeType: 'image/png' }, palette: [] }, key: other, first: prepared }))!
    expect(repaint).toMatchObject({ key: other, keySource: prepared.keySource, keyDistances: prepared.keyDistances })
  })

  it('a slot the reference forbids (a 2% placeholder at the corner) is no copy and sets no limit', () => {
    const spot = { x: 0, y: 0.4, width: 1, height: 0.6 }
    const layout = { bodySlot: { box: { x: 0, y: 0, width: 0.02, height: 0.02 }, presence: 'forbidden' }, source: 'reconciled_component_analysis', confidence: 0.9, warnings: [] } as never
    expect(photoSpotCopyLimits(spot, layout)).toEqual({})
    const required = { bodySlot: { box: { x: 0.05, y: 0.1, width: 0.9, height: 0.2 }, presence: 'required', typography: { sizePx: 31 } }, source: 'reconciled_component_analysis', confidence: 0.9, warnings: [] } as never
    expect(photoSpotCopyLimits(spot, required).top).toBeCloseTo(0.3 + 0.0218, 3)
  })

  it('review round 2 — body copy starting just INSIDE the analysed spot (0.585–0.70 under a 0–0.60 spot) stops the run-on', () => {
    const body = { x: 0.05, y: 0.585, width: 0.9, height: 0.115 }
    const spot = { x: 0, y: 0, width: 1, height: 0.6 }
    expect(photoSpotCopyLimits(spot, undefined, [{ role: 'body', box: body, evidence: { source: 'vision_classification', confidence: 0.95 } }]).bottom).toBe(0.6)
    const profile = profileWith({ spot: { box: spot, overlayRoles: [] }, body })
    const [read] = referencePhotoSpots(withPixelReadPhotoSpots(profile, new Map([[1, design3()]])).profile, 1)
    // No run-on under the copy (the pixels alone would have run it on to the flat panel at 0.69).
    expect(read.box).toEqual(spot)
    expect(readReferencePhotoSpot(design3(), spot).box.height).toBeGreaterThan(0.66)
    // Copy over the photo's middle (set on the photo) is no limit on its foot.
    expect(photoSpotCopyLimits(spot, undefined, [{ role: 'body', box: { x: 0.1, y: 0.2, width: 0.8, height: 0.1 }, evidence: { source: 'vision_classification', confidence: 0.95 } }])).toEqual({})
  })

  it('review round 2 — read downscaled: a 2160 px reference reads as its full-resolution self, and the warmed copy is reused, not downloaded again', async () => {
    const big = await sharp(design3().data, { raw: { width: W, height: H, channels: 3 } }).resize(2160, 2700, { kernel: 'nearest' }).jpeg({ quality: 92 }).toBuffer()
    const decoded = (await decodeReferenceForReading(big))!
    expect(decoded.width).toBe(1080)
    const full = await sharp(big).removeAlpha().raw().toBuffer({ resolveWithObject: true })
    const fullRes = readReferencePhotoSpot({ data: full.data, width: full.info.width, height: full.info.height, channels: full.info.channels }, cut.box)
    const small = readReferencePhotoSpot(decoded, cut.box)
    expect(Math.abs(small.box.height - fullRes.box.height)).toBeLessThan(0.01)
    expect(small.fade).toBe(fullRes.fade)
    // The render's warm-up has the reference first (the download is still on its way): its bytes are read.
    downloads.mockReset()
    downloads.mockImplementation(() => new Promise(() => {}))
    const profile = profileWith({ spot: cut, body: { x: 0.05, y: 0.709, width: 0.9, height: 0.22 } })
    const prewarm = {
      warm: () => {},
      take: (url: string) => (url === 'https://set/1.png' ? Promise.resolve({ image: { base64: big.toString('base64'), mimeType: 'image/jpeg' }, trace: { index: 0, label: 'style', status: 'loaded' } }) : undefined),
      snapshot: () => ({ references: 1, startedAt: null, finishedAt: null }),
    } as unknown as Parameters<typeof readRoutedPhotoSpots>[0]['prewarm']
    const read = await readRoutedPhotoSpots({ input: input(profile, [photoSlide(1)]), styleUrls: ['https://set/1.png'], prewarm })
    expect(read.record).toMatchObject({ read: [1], from: { 1: 'prewarm' } })
    expect(referencePhotoSpots(read.profile, 1)[0].box.height).toBeGreaterThan(0.66)
  })

  it('review round 3 — the warm-up\'s bytes race a download started at once: a warm-up still describing never holds the reading up', async () => {
    const png = await sharp(design3().data, { raw: { width: W, height: H, channels: 3 } }).png().toBuffer()
    downloads.mockReset()
    downloads.mockImplementation(async (url: string) => (url === 'https://set/1.png' ? { base64: png.toString('base64'), mime: 'image/png' } : null))
    let warmedSettles: (() => void) | undefined
    const prewarm = {
      warm: () => {},
      // The warm-up settles only after its face scan AND its description: here, not before the test ends.
      take: () => new Promise((resolve) => { warmedSettles = () => resolve({ image: { base64: png.toString('base64'), mimeType: 'image/png' }, trace: { index: 0, label: 'style', status: 'loaded' } }) }),
      snapshot: () => ({ references: 1, startedAt: null, finishedAt: null }),
    } as unknown as Parameters<typeof readRoutedPhotoSpots>[0]['prewarm']
    const profile = profileWith({ spot: cut, body: { x: 0.05, y: 0.709, width: 0.9, height: 0.22 } })
    const startedAt = Date.now()
    const read = await readRoutedPhotoSpots({ input: input(profile, [photoSlide(1)]), styleUrls: ['https://set/1.png'], prewarm })
    // The old order waited 3 s on the warm-up before it downloaded anything.
    expect(Date.now() - startedAt).toBeLessThan(1_500)
    expect(downloads).toHaveBeenCalledTimes(1)
    expect(read.record).toMatchObject({ read: [1], from: { 1: 'download' } })
    expect(referencePhotoSpots(read.profile, 1)[0].box.height).toBeGreaterThan(0.66)
    warmedSettles?.()
  })

  it('review round 3 — a greyscale reference is read as three channels, the same as its colour self', async () => {
    const grey = await sharp(design3().data, { raw: { width: W, height: H, channels: 3 } }).toColourspace('b-w').jpeg({ quality: 95 }).toBuffer()
    expect((await sharp(grey).metadata()).channels).toBe(1)
    const decoded = (await decodeReferenceForReading(grey))!
    expect(decoded.channels).toBe(3)
    expect(decoded.data.length).toBe(decoded.width * decoded.height * 3)
    const reading = readReferencePhotoSpot(decoded, cut.box)
    expect(reading.box.height).toBeGreaterThan(0.66)
    expect(reading.fade).toBe('bottom')
  })

  it('review round 3 — a scrim is drawn over the ANALYSED spot\'s share, in slide pixels, not over a share of the run-on window', async () => {
    const slideW = 1080, slideH = 1350
    // The window as the pixels lengthened it: 0.30 to the foot. The analysis's spot was 0.50 to the foot.
    const lengthened = {
      box: { x: 0, y: 0.3, width: 1, height: 0.7 },
      overlayRoles: [] as string[],
      scrims: [{ side: 'bottom' as const, extent: 0.2, opacity: 0.9 }],
      pixelReading: { analysedBox: { x: 0, y: 0.5, width: 1, height: 0.5 }, runOn: 0.2 },
    }
    const raw = Buffer.alloc(slideW * slideH * 3)
    for (let y = 0; y < slideH; y++) for (let x = 0; x < slideW; x++) raw.set(y >= 405 ? [243, 3, 235] : [18, 18, 22], (y * slideW + x) * 3)
    const painted = await sharp(raw, { raw: { width: slideW, height: slideH, channels: 3 } }).png().toBuffer()
    const check = await checkPhotoWindow({ png: painted, spots: [lengthened], key: 'magenta', prekeyed: true, cropPx: 45, offsetPx: 45 })
    expect(check.det.windows[0].matteBox).toEqual({ x0: 0, y0: 405, x1: slideW, y1: slideH })
    const PHOTO = [200, 160, 120]
    const photo = await sharp({ create: { width: 1200, height: 1000, channels: 3, background: { r: PHOTO[0], g: PHOTO[1], b: PHOTO[2] } } }).png().toBuffer()
    const finish = await compositeApprovedPhoto({ png: painted, check, photo, spots: [lengthened], treatment: { treatment: null, applied: false } })
    expect(finish.record).toMatchObject({ code_scrim: [true] })
    const { data } = await sharp(finish.png).raw().toBuffer({ resolveWithObject: true })
    const at = (y: number) => { const q = (y * slideW + 540) * 3; return [data[q], data[q + 1], data[q + 2]] }
    // 0.2 of the analysed 0.5 is 135 px: untouched 160 px up (0.2 of the 945 px window would reach 189).
    expect(at(slideH - 1 - 160)).toEqual(PHOTO)
    expect(at(slideH - 1 - 100)[0]).toBeLessThan(PHOTO[0])
    expect(at(slideH - 1)[0]).toBeLessThanOrEqual(Math.round(PHOTO[0] * 0.1) + 3)
  })

  it('ENG-1358 — a full-bleed spot under a tint: the painter\'s own fade behind the copy becomes the photo; a spot that is not full-bleed keeps the un-mix', async () => {
    const slideW = 1080, slideH = 1350
    // Prod 18 Oct, A47 News slide 5: the key to 800, faded by the painter into a near-black backdrop
    // to 1200, the copy set on the fade, one letter's counter enclosed in white.
    const raw = Buffer.alloc(slideW * slideH * 3)
    for (let y = 0; y < slideH; y++) {
      const t = Math.max(0, Math.min(1, (y - 800) / 400))
      const c = [243, 3, 235].map((k, i) => Math.round(k * (1 - t) + [14, 11, 17][i] * t))
      for (let x = 0; x < slideW; x++) raw.set(c, (y * slideW + x) * 3)
    }
    const white = (x0: number, y0: number, x1: number, y1: number, hole?: [number, number, number, number]) => {
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
        if (hole && x >= hole[0] && x < hole[2] && y >= hole[1] && y < hole[3]) continue
        raw.set([243, 243, 242], (y * slideW + x) * 3)
      }
    }
    white(100, 860, 160, 920, [115, 875, 145, 905])
    white(100, 1000, 900, 1030)
    const painted = await sharp(raw, { raw: { width: slideW, height: slideH, channels: 3 } }).png().toBuffer()
    const PHOTO = [200, 160, 120]
    const photo = await sharp({ create: { width: 1200, height: 1500, channels: 3, background: { r: PHOTO[0], g: PHOTO[1], b: PHOTO[2] } } }).png().toBuffer()
    const tintAt = (data: Buffer, x: number, y: number) => { const q = (y * slideW + x) * 3; return Math.min(data[q], data[q + 2]) - data[q + 1] }
    const finishFor = async (box: { x: number; y: number; width: number; height: number }) => {
      const spot = { box, overlayRoles: [] as string[], scrims: [{ side: 'bottom' as const, extent: 0.57, opacity: 0.85 }] }
      const check = await checkPhotoWindow({ png: painted, spots: [spot], key: 'magenta', prekeyed: true, cropPx: 45, offsetPx: 45 })
      return compositeApprovedPhoto({ png: painted, check, photo, spots: [spot], treatment: { treatment: null, applied: false } })
    }
    const fullBleed = await finishFor({ x: 0, y: 0, width: 1, height: 1 })
    expect(fullBleed.record).toMatchObject({ code_scrim: [true], painter_fade_replaced: [true] })
    const replaced = (await sharp(fullBleed.png).raw().toBuffer({ resolveWithObject: true })).data
    // The counter is the photo, not purple; the copy is kept.
    expect(tintAt(replaced, 130, 890)).toBeLessThan(16)
    const q = (1015 * slideW + 500) * 3
    expect([replaced[q], replaced[q + 1], replaced[q + 2]]).toEqual([243, 243, 242])
    const inset = await finishFor({ x: 0, y: 0, width: 1, height: 0.6 })
    expect(inset.record).not.toHaveProperty('painter_fade_replaced')
    expect(tintAt((await sharp(inset.png).raw().toBuffer({ resolveWithObject: true })).data, 130, 890)).toBeGreaterThanOrEqual(16)
  })

  it('review round 3 — fades are kept per side: the pixels\' bottom fade adds to the analysis\'s top fade, never replaces it', () => {
    const profile = profileWith({ spot: { ...cut, fade: 'top' }, body: { x: 0.05, y: 0.709, width: 0.9, height: 0.22 } })
    const { profile: read, changes } = withPixelReadPhotoSpots(profile, new Map([[1, design3()]]))
    const [spot] = referencePhotoSpots(read, 1)
    expect(spot).toMatchObject({ fade: 'top', pixelReading: { fade: 'bottom' } })
    expect(photoSpotFades(spot)).toEqual(['top', 'bottom'])
    expect(changes[0]).toMatchObject({ fade: { analysis: 'top', pixels: 'bottom' } })
    // Confirming the analysis's own side changes nothing else.
    const same = referencePhotoSpots(withPixelReadPhotoSpots(profileWith({ spot: { ...cut, fade: 'bottom' }, body: { x: 0.05, y: 0.709, width: 0.9, height: 0.22 } }), new Map([[1, design3()]])).profile, 1)[0]
    expect(photoSpotFades(same)).toEqual(['bottom'])
  })

  it('finding 2 — the desk sizes its window from the spot the painter fills: a photo the desk takes is never letterboxed', async () => {
    const profile = profileWith({ spot: cut, body: { x: 0.05, y: 0.709, width: 0.9, height: 0.22 } })
    const { profile: read } = withPixelReadPhotoSpots(profile, new Map([[1, design3()]]))
    const slides = [{ ...photoSlide(1), kind: 'cover' }] as CarouselRenderSlide[]
    const desk = photoWindowSizes({ input: input(read, slides), styleCount: 1 }).get(1)!
    // The render asks for (and composites into) exactly that window.
    const plan = planPhotoSlides({ input: input(read, slides), manifests: [manifest(1, 1)], analyses: [], requirements: [] })[0]
    const slide = { width: 1080, height: 1350 }
    const filled = slideWindowBox(providerWindowBox(plan.spots![0].box, slide, 45), slide, 45)
    expect(filled.y1 - filled.y0).toBe(desk.height)
    expect(filled.x1 - filled.x0).toBe(desk.width)
    // A 1200x630 news photo at the desk's own bar (cover fit ≤ 2x at THIS window) fits it unboxed.
    const needed = Math.max(desk.width / 1200, desk.height / 630)
    expect(needed).toBeLessThanOrEqual(2)
    const photo = await sharp({ create: { width: 1200, height: 630, channels: 3, background: { r: 90, g: 120, b: 150 } } }).png().toBuffer()
    expect((await fitPhotoToWindow(photo, filled.x1 - filled.x0, filled.y1 - filled.y0)).letterbox).toBeUndefined()
  })

  it('reads only the references this piece is routed to, once, and a reference it cannot fetch keeps its analysed spot', async () => {
    const profile = profileWith({ spot: cut, body: { x: 0.05, y: 0.709, width: 0.9, height: 0.22 } })
    const png = await sharp(design3().data, { raw: { width: W, height: H, channels: 3 } }).png().toBuffer()
    downloads.mockReset()
    downloads.mockImplementation(async (url: string) => (url === 'https://set/1.png' ? { base64: png.toString('base64'), mime: 'image/png' } : null))
    const read = await readRoutedPhotoSpots({ input: input(profile, [photoSlide(1)]), styleUrls: ['https://set/1.png'] })
    expect(downloads).toHaveBeenCalledTimes(1)
    expect(read.record).toMatchObject({ read: [1], unread: [] })
    expect(referencePhotoSpots(read.profile, 1)[0].box.height).toBeGreaterThan(0.66)
    downloads.mockReset()
    downloads.mockResolvedValue(null)
    const unread = await readRoutedPhotoSpots({ input: input(profile, [photoSlide(1)]), styleUrls: ['https://set/1.png'] })
    expect(unread.record).toMatchObject({ read: [], unread: [1] })
    expect(referencePhotoSpots(unread.profile, 1)).toEqual([cut])
  })

  it('ENG-588 — a reference stored in A47 is read with the service client, never by its public link', async () => {
    const supabase = 'https://proj.supabase.co'
    const anchorUrl = `${supabase}/storage/v1/object/public/A47/CarouselVariants/run-1/v-1/references/deck-anchor.png`
    const prior = process.env.NEXT_PUBLIC_SUPABASE_URL
    process.env.NEXT_PUBLIC_SUPABASE_URL = supabase
    try {
      const profile = profileWith({ spot: cut, body: { x: 0.05, y: 0.709, width: 0.9, height: 0.22 } })
      const png = await sharp(design3().data, { raw: { width: W, height: H, channels: 3 } }).png().toBuffer()
      downloads.mockReset()
      storage.from.mockImplementation(() => ({ download: storage.download }))
      storage.download.mockResolvedValue({ data: new Blob([new Uint8Array(png)], { type: 'image/png' }), error: null })
      const read = await readRoutedPhotoSpots({ input: input(profile, [photoSlide(1)]), styleUrls: [anchorUrl] })
      expect(storage.from).toHaveBeenCalledWith('A47')
      expect(downloads).not.toHaveBeenCalled()
      expect(read.record).toMatchObject({ read: [1], unread: [] })
    } finally {
      if (prior === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL
      else process.env.NEXT_PUBLIC_SUPABASE_URL = prior
    }
  })

  it('the set\'s treatment is measured on the analysed spot, not the pixel-lengthened one', async () => {
    // A black-and-white photo over the analysed spot, a saturated dark tail below it: the tail is no treatment.
    const data = Buffer.alloc(W * H * 3)
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const f = y / H
      const grey = 60 + ((x * 7 + y * 3) % 170)
      data.set(f < 0.585 ? [grey, grey, grey] : f < 0.69 ? [120, 20, 20] : [0, 0, 0], (y * W + x) * 3)
    }
    const png = await sharp(data, { raw: { width: W, height: H, channels: 3 } }).png().toBuffer()
    const reference = { url: 'https://set/1.png', image: { base64: png.toString('base64'), mimeType: 'image/png' }, palette: [] }
    const lengthened = { box: { x: 0, y: 0, width: 1, height: 0.69 }, overlayRoles: [], pixelReading: { analysedBox: cut.box, runOn: 0.105 } }
    expect((await photoWindowTreatment(reference, lengthened)).treatment?.type).toBe('monochrome')
    // Measured over the lengthened box, the tail would have hidden the black-and-white treatment.
    expect((await photoWindowTreatment(reference, { box: lengthened.box, overlayRoles: [] })).treatment?.type).not.toBe('monochrome')
  })
})

describe('ENG-916 — why a window reference was not ready, and the photo spot kept clear of the copy', () => {
  const plan = { spots: [{ box: { x: 0, y: 0, width: 1, height: 0.6 }, overlayRoles: [] }], styleUrl: 'https://storage.example/style.png' }
  const image = { base64: 'aGk=', mimeType: 'image/png' }

  it('names each condition', () => {
    expect(photoWindowUnpreparedReason({ plan, reference: { url: plan.styleUrl, palette: [], image }, prepared: true, photo: false })).toBe('no_photo_bytes')
    expect(photoWindowUnpreparedReason({ plan: { ...plan, styleUrl: undefined }, reference: undefined, prepared: false, photo: true })).toBe('no_style_reference')
    expect(photoWindowUnpreparedReason({ plan: { ...plan, spots: [] }, reference: undefined, prepared: false, photo: true })).toBe('no_spots')
    expect(photoWindowUnpreparedReason({ plan, reference: { url: plan.styleUrl, palette: [], faceScanFailed: true }, prepared: false, photo: true })).toBe('face_scan_failed')
    expect(photoWindowUnpreparedReason({ plan, reference: { url: plan.styleUrl, palette: [] }, prepared: false, photo: true })).toBe('describe_timeout')
    expect(photoWindowUnpreparedReason({ plan, reference: undefined, prepared: false, photo: true })).toBe('describe_timeout')
    expect(photoWindowUnpreparedReason({ plan, reference: { url: plan.styleUrl, palette: [], image }, prepared: false, photo: true })).toBe('prepare_failed')
  })

  it('retries only what one more read can cure', () => {
    expect(isRetryablePhotoWindowReason('describe_timeout')).toBe(true)
    expect(isRetryablePhotoWindowReason('face_scan_failed')).toBe(true)
    expect(isRetryablePhotoWindowReason('prepare_failed')).toBe(true)
    expect(isRetryablePhotoWindowReason('no_spots')).toBe(false)
    expect(isRetryablePhotoWindowReason('no_style_reference')).toBe(false)
    expect(isRetryablePhotoWindowReason('no_photo_bytes')).toBe(false)
  })

  it('keeps the spot whole with no copy in it, trims it clear of copy, and refuses when under 40% is left', () => {
    const slide = { width: 1000, height: 1000 }
    const box = { x0: 0, x1: 1000, y0: 0, y1: 800 }
    expect(spotBoxClearOfCopy(box, [{ x: 0.1, y: 0.85, width: 0.5, height: 0.05 }], slide)).toEqual(box)
    // A headline at the spot's foot: the photo stops above it.
    expect(spotBoxClearOfCopy(box, [{ x: 0.1, y: 0.7, width: 0.5, height: 0.05 }], slide)).toEqual({ ...box, y1: 684 })
    // Words across the middle, both sides under 40% of the spot: refused.
    expect(spotBoxClearOfCopy(box, [{ x: 0.1, y: 0.3, width: 0.5, height: 0.3 }], slide)).toBeNull()
  })

  it('tells the painter to leave the spot plain, with the copy outside it, and says it again last', () => {
    const rules = photoSpotPromptRules({ spots: plan.spots, slide: { width: 1080, height: 1350 }, cropPx: 45 })
    expect(rules.picture).toContain('PHOTO SPOT — HARD CONSTRAINT')
    expect(rules.picture).toContain('x 0 to 1080 px and y 0 to 855 px of your 1080 x 1440 canvas')
    expect(rules.picture).toContain('Set all of the copy OUTSIDE it')
    expect(rules.picture).not.toMatch(/#[0-9A-F]{6}/)
    expect(rules.closingNote).toContain('PHOTO SPOT STAYS A PLAIN FLAT PANEL')
    expect(rules.window).toBeUndefined()
  })

  it('records a spot composite, and a spot refused to the template without a gate failure it never had', () => {
    expect(photoWindowReasonCodes({ mode: 'spot_composite', outcome: 'spot_composite' })).toEqual(['photo_spot_composite'])
    expect(photoWindowReasonCodes({ mode: 'spot_composite', outcome: 'template' })).toEqual(['photo_placed_in_template'])
    expect(photoWindowReasonCodes({ mode: 'window', outcome: 'template' })).toEqual(['photo_placed_in_template', 'photo_window_gate_failed'])
  })
})

describe('ENG-983 — the cover as slides 2..n see it (DECK ANCHOR)', () => {
  const W = 400, H = 400
  /** A sharp checkerboard "photo" in the top half, a flat panel with a type-like bar below. */
  const cover = () => {
    const raw = Buffer.alloc(W * H * 3)
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const p = (y * W + x) * 3
      const v = y < 200 ? ((Math.floor(x / 10) + Math.floor(y / 10)) % 2 ? 230 : 20) : (y > 300 && y < 320 && x > 40 && x < 360 ? 10 : 245)
      raw[p] = v; raw[p + 1] = v; raw[p + 2] = v
    }
    return sharp(raw, { raw: { width: W, height: H, channels: 3 } }).png().toBuffer()
  }
  const rows = async (png: Buffer) => sharp(png).removeAlpha().raw().toBuffer()
  const maxStep = (data: Buffer, y: number) => {
    let max = 0
    for (let x = 1; x < W; x++) max = Math.max(max, Math.abs(data[(y * W + x) * 3] - data[(y * W + x - 1) * 3]))
    return max
  }
  const mean = (data: Buffer, y: number) => {
    let sum = 0
    for (let x = 0; x < W; x++) sum += data[(y * W + x) * 3]
    return sum / W
  }

  it('blurs the placed photo past recognition and leaves the rest of the cover (type, panel) untouched', async () => {
    const png = await cover()
    const anchor = await anchorWithoutPlacedPhoto({ png, record: { placed_boxes: [{ x0: 0, y0: 0, x1: W, y1: 200 }] } })
    const [before, after] = await Promise.all([rows(png), rows(anchor)])
    // The photo's hard edges are gone (a 210-level step every 10 px before) …
    expect(maxStep(before, 100)).toBeGreaterThan(150)
    expect(maxStep(after, 100)).toBeLessThan(20)
    // … and its tones are kept: a picture is still there, never a hole or an empty panel.
    expect(Math.abs(mean(after, 100) - mean(before, 100))).toBeLessThan(30)
    // Below the window, byte for byte the cover.
    expect(after.subarray(210 * W * 3)).toEqual(before.subarray(210 * W * 3))
  })

  it('a cover with no placed box is its own anchor; a null box (a window not placed) is skipped', async () => {
    const png = await cover()
    expect(await anchorWithoutPlacedPhoto({ png, record: {} })).toBe(png)
    expect(await anchorWithoutPlacedPhoto({ png, record: { placed_boxes: [null] } })).toBe(png)
    const blurred = await anchorWithoutPlacedPhoto({ png, record: { placed_boxes: [null, { x0: 0, y0: 0, x1: W, y1: 200 }] } })
    expect(maxStep(await rows(blurred), 100)).toBeLessThan(20)
  })
})


describe('ENG-1893 — one real photo per panel', () => {
  const PANELS = [
    { box: { x: 0.05, y: 0.02, width: 0.9, height: 0.28 }, overlayRoles: [] },
    { box: { x: 0.05, y: 0.36, width: 0.9, height: 0.28 }, overlayRoles: [] },
    { box: { x: 0.05, y: 0.70, width: 0.9, height: 0.28 }, overlayRoles: [] },
  ]

  it('a 3-panel reference: three windows, none left a painted panel; a full-bleed first spot stays the only window', () => {
    const [plan] = planPhotoSlides({ input: input(profile({ 1: PANELS }), [photoSlide(1)]), manifests: [manifest(1, 1)], analyses: [], requirements: [] })
    expect(plan).toMatchObject({ mode: 'window', spots: PANELS, extraSpots: false })
    const fullBleed = { box: { x: 0, y: 0, width: 1, height: 1 }, overlayRoles: [] }
    const [bleed] = planPhotoSlides({ input: input(profile({ 1: [fullBleed, PANELS[1]] }), [photoSlide(1)]), manifests: [manifest(1, 1)], analyses: [], requirements: [] })
    expect(bleed).toMatchObject({ mode: 'window', spots: [fullBleed], extraSpots: true })
    // The desk is told how many panels the slide has.
    expect(photoWindowSizes({ input: input(profile({ 1: PANELS }), [photoSlide(1)]), styleCount: 1 }).get(1)).toMatchObject({ photoSpot: true, spotCount: 3 })
  })

  it('the photos per window: main, each further one, then round again; the slide\'s further photos are read from its data URIs', () => {
    expect(photosPerWindow(['a', 'b', 'c'], 3)).toEqual(['a', 'b', 'c'])
    expect(photosPerWindow(['a', 'b'], 3)).toEqual(['a', 'b', 'a'])
    expect(photosPerWindow(['a'], 3)).toEqual(['a', 'a', 'a'])
    const bytes = Buffer.from('still')
    const slide = {
      ...photoSlide(1),
      asset: { ...photoSlide(1).asset, extraPhotos: [
        { imageUrl: 'https://cdn/1.jpg', sourceUrl: 'https://youtu.be/v?t=1', candidateId: 'video-still-1' },
        { imageUrl: 'https://cdn/2.jpg', sourceUrl: 'https://youtu.be/v?t=2', candidateId: 'video-still-2' },
        { imageUrl: 'https://cdn/3.jpg', sourceUrl: 'https://youtu.be/v?t=3', candidateId: 'video-still-3' },
      ] },
      // The second one's pixels are missing: it is left out.
      extraResolvedImageUrls: [`data:image/jpeg;base64,${bytes.toString('base64')}`, '', `data:image/jpeg;base64,${bytes.toString('base64')}`],
    } as CarouselRenderSlide
    expect(extraWindowPhotos(slide, 3).map((photo) => photo.candidateId)).toEqual(['video-still-1', 'video-still-3'])
    expect(extraWindowPhotos(slide, 2).map((photo) => photo.candidateId)).toEqual(['video-still-1'])
    expect(extraWindowPhotos(slide, 1)).toEqual([])
    expect(extraWindowPhotos(slide, 3)[0].photo.equals(bytes)).toBe(true)
  })

  it('the painter is told every window is a real photograph, and to paint no figure in any', () => {
    const rules = photoWindowPromptRules({ spots: PANELS, key: 'magenta', prekeyed: true, slide: { width: 1080, height: 1350 }, cropPx: 45 })
    expect(rules.picture).toContain('one into EACH of the 3 windows')
    expect(rules.picture).toContain('do not paint a photograph, person, face, figure, scene or any picture in or behind any of them')
    expect(rules.picture).not.toContain('plain flat panel')
    expect(rules.output).toContain('The PHOTO WINDOWS are the only pictures on this slide')
    // One window keeps its wording.
    expect(photoWindowPromptRules({ spots: [PANELS[0]], key: 'magenta', prekeyed: true, slide: { width: 1080, height: 1350 }, cropPx: 45 }).output).toContain('The PHOTO WINDOW is the only picture')
  })

  const KEY = [243, 3, 235]
  const PANEL = [18, 18, 22]
  const solid = (rgb: number[]) => sharp({ create: { width: 900, height: 600, channels: 3, background: { r: rgb[0], g: rgb[1], b: rgb[2] } } }).png().toBuffer()
  const paintPanels = async (keyed: boolean) => {
    const raw = Buffer.alloc(1080 * 1350 * 3)
    for (let y = 0; y < 1350; y++) for (let x = 0; x < 1080; x++) {
      // Whole pixels, as the requested boxes are (`providerWindowBox` rounds).
      const inside = PANELS.some(({ box }) => x >= Math.round(box.x * 1080) && x < Math.round((box.x + box.width) * 1080) && y >= Math.round(box.y * 1350) && y < Math.round((box.y + box.height) * 1350))
      raw.set(keyed && inside ? KEY : PANEL, (y * 1080 + x) * 3)
    }
    return sharp(raw, { raw: { width: 1080, height: 1350, channels: 3 } }).png().toBuffer()
  }
  const centreOf = async (png: Buffer, index: number) => {
    // A composite's PNG can carry alpha: read by its own channel count.
    const { data, info } = await sharp(png).raw().toBuffer({ resolveWithObject: true })
    const { box } = PANELS[index]
    const q = (Math.round((box.y + box.height / 2) * 1350) * 1080 + 540) * info.channels
    return [data[q], data[q + 1], data[q + 2]]
  }
  const RED = [200, 40, 40], GREEN = [40, 200, 40], BLUE = [40, 40, 200]

  it('the compositor puts N photos in N windows (window, hard composite and the unkeyed spot paste alike)', async () => {
    const keyed = await paintPanels(true)
    const check = await checkPhotoWindow({ png: keyed, spots: PANELS, key: 'magenta', prekeyed: true, cropPx: 45, offsetPx: 45 })
    expect(check.gate.usable).toBe(true)
    const [red, green, blue] = await Promise.all([solid(RED), solid(GREEN), solid(BLUE)])
    const none = { treatment: null, applied: false }
    const windowed = await compositeApprovedPhoto({ png: keyed, check, photo: red, morePhotos: [{ photo: green }, { photo: blue }], spots: PANELS, treatment: none })
    expect(await Promise.all([0, 1, 2].map((index) => centreOf(windowed.png, index)))).toEqual([RED, GREEN, BLUE])
    // One photo only: it fills every window, no key or panel left in any.
    const repeated = await compositeApprovedPhoto({ png: keyed, check, photo: red, spots: PANELS, treatment: none })
    expect(await Promise.all([0, 1, 2].map((index) => centreOf(repeated.png, index)))).toEqual([RED, RED, RED])
    // The hard composite pastes every window: the key still in the later ones does not refuse the first.
    const hard = await hardCompositeApprovedPhoto({ png: keyed, check, photo: red, morePhotos: [{ photo: green }], textBoxes: [], treatment: none })
    expect('refused' in hard).toBe(false)
    if (!('refused' in hard)) {
      expect(await Promise.all([0, 1, 2].map((index) => centreOf(hard.png, index)))).toEqual([RED, GREEN, RED])
      expect(hard.record.placed_boxes).toHaveLength(3)
    }
    // The unkeyed paste (ENG-916): every spot, its own photo.
    const plain = await paintPanels(false)
    const spotted = await compositePhotoIntoSpot({ png: plain, spots: PANELS, photo: red, morePhotos: [{ photo: green }, { photo: blue }], textBoxes: [], treatment: none, cropPx: 45, offsetPx: 45 })
    expect('refused' in spotted).toBe(false)
    if (!('refused' in spotted)) expect(await Promise.all([0, 1, 2].map((index) => centreOf(spotted.png, index)))).toEqual([RED, GREEN, BLUE])
  })

  it('ENG-1893 (staging 4d11f9e9) — a stacked spot is ONE key window; its three photos come out in its three panels', async () => {
    // The panels touch, as in the example: painted as one block, the check sees one window and passes.
    const STACK = [{ box: { x: 0, y: 0.02, width: 1, height: 0.84 }, overlayRoles: [], panels: [
      { x: 0, y: 0.02, width: 1, height: 0.28 }, { x: 0, y: 0.30, width: 1, height: 0.28 }, { x: 0, y: 0.58, width: 1, height: 0.28 },
    ] }]
    const raw = Buffer.alloc(1080 * 1350 * 3)
    const { box } = STACK[0]
    for (let y = 0; y < 1350; y++) for (let x = 0; x < 1080; x++) {
      const inside = y >= Math.round(box.y * 1350) && y < Math.round((box.y + box.height) * 1350)
      raw.set(inside ? KEY : PANEL, (y * 1080 + x) * 3)
    }
    const keyed = await sharp(raw, { raw: { width: 1080, height: 1350, channels: 3 } }).png().toBuffer()
    const check = await checkPhotoWindow({ png: keyed, spots: STACK, key: 'magenta', prekeyed: true, cropPx: 45, offsetPx: 45 })
    expect(check.requested).toHaveLength(1)
    expect(check.gate.usable).toBe(true)
    const [red, green, blue] = await Promise.all([solid(RED), solid(GREEN), solid(BLUE)])
    const none = { treatment: null, applied: false }
    const panelCentre = async (png: Buffer, index: number) => {
      const { data, info } = await sharp(png).raw().toBuffer({ resolveWithObject: true })
      const panel = STACK[0].panels[index]
      const q = (Math.round((panel.y + panel.height / 2) * 1350) * 1080 + 540) * info.channels
      return [data[q], data[q + 1], data[q + 2]]
    }
    const windowed = await compositeApprovedPhoto({ png: keyed, check, photo: red, morePhotos: [{ photo: green }, { photo: blue }], spots: STACK, treatment: none })
    expect(await Promise.all([0, 1, 2].map((index) => panelCentre(windowed.png, index)))).toEqual([RED, GREEN, BLUE])
    expect(windowed.record.placed_boxes).toHaveLength(1)
    // Two stills for three panels (production 5e161ad3, 7 Nov): two taller panels — the main still on
    // top, the second filling the rest — never the main still again at the foot (Andre, 5 Nov: never
    // the same frame twice on one slide).
    const two = await compositeApprovedPhoto({ png: keyed, check, photo: red, morePhotos: [{ photo: green }], spots: STACK, treatment: none })
    expect(await Promise.all([0, 1, 2].map((index) => panelCentre(two.png, index)))).toEqual([RED, GREEN, GREEN])
    // Review — the painter left a SHORTER window (copy pushed it up): every panel still shows, in proportion.
    const shortRaw = Buffer.alloc(1080 * 1350 * 3)
    const shortFoot = Math.round((box.y + box.height * 0.8) * 1350)
    for (let y = 0; y < 1350; y++) for (let x = 0; x < 1080; x++) {
      shortRaw.set(y >= Math.round(box.y * 1350) && y < shortFoot ? KEY : PANEL, (y * 1080 + x) * 3)
    }
    const shortPaint = await sharp(shortRaw, { raw: { width: 1080, height: 1350, channels: 3 } }).png().toBuffer()
    const shortCheck = await checkPhotoWindow({ png: shortPaint, spots: STACK, key: 'magenta', prekeyed: true, cropPx: 45, offsetPx: 45 })
    const shortComposite = await compositeApprovedPhoto({ png: shortPaint, check: shortCheck, photo: red, morePhotos: [{ photo: green }, { photo: blue }], spots: STACK, treatment: none })
    const atRow = async (png: Buffer, y: number) => {
      const { data, info } = await sharp(png).raw().toBuffer({ resolveWithObject: true })
      const q = (y * 1080 + 540) * info.channels
      return [data[q], data[q + 1], data[q + 2]]
    }
    const top = Math.round(box.y * 1350)
    const third = (shortFoot - top) / 3
    expect(await Promise.all([0.5, 1.5, 2.5].map((share) => atRow(shortComposite.png, Math.round(top + share * third))))).toEqual([RED, GREEN, BLUE])
    const hard = await hardCompositeApprovedPhoto({ png: keyed, check, photo: red, morePhotos: [{ photo: green }, { photo: blue }], spots: STACK, textBoxes: [], treatment: none })
    expect('refused' in hard).toBe(false)
    if (!('refused' in hard)) expect(await Promise.all([0, 1, 2].map((index) => panelCentre(hard.png, index)))).toEqual([RED, GREEN, BLUE])
  })
})
