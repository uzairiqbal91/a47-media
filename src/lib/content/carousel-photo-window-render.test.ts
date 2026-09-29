import sharp from 'sharp'
import { describe, expect, it } from 'vitest'

import {
  isCutoutTreatment,
  isShareAlikePhoto,
  parseStyleSummary,
  photoSpotFade,
  photoWindowPromptRules,
  preparePhotoWindow,
  photoWindowReasonCodes,
  photoWindowTreatment,
  planPhotoSlides,
  planStructuredPhotoSlides,
  redrawnContentAssetRecord,
} from '@/lib/content/carousel-photo-window-render'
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
    // A photo the desk approved (only such a photo may be redrawn).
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
  it('window where the routed reference shows a photo; a desk photo elsewhere is redrawn; artwork and text cards as asked', () => {
    const slides = [
      photoSlide(1),
      photoSlide(2),
      { position: 3, kind: 'news', headline: 'h', asset: { assetType: 'typographic_fallback', reasonCode: 'no_semantic_image_match', reasonCodes: ['photo_desk_no_photo_artwork'] } } as CarouselRenderSlide,
      { position: 4, kind: 'news', headline: 'h', asset: { assetType: 'typographic_fallback', reasonCode: 'layout_has_no_picture' } } as CarouselRenderSlide,
    ]
    const plans = planPhotoSlides({
      input: input(profile({ 1: [spot, spot], 2: [] }), slides),
      manifests: [manifest(1, 1), manifest(2, 2), manifest(3, 1), manifest(4, 2)],
      analyses: [],
      requirements: [],
      cutoutDeck: false,
    })
    expect(plans.map((plan) => [plan.mode, plan.reason])).toEqual([
      ['window', 'reference_has_photo_spot'],
      // Review, 1 Oct: never a photoreal repaint recorded as the photo — a desk photo is redrawn, as such.
      ['redraw', 'reference_has_no_photo_spot'],
      ['artwork', 'no_photo_passed_the_desk'],
      ['standard', 'no_picture_on_this_slide'],
    ])
    // One window per slide: the largest spot; the reference's other photo is flagged for a plain panel.
    expect(plans[0]).toMatchObject({ spots: [spot], extraSpots: true, stylePosition: 1, styleUrl: 'https://set/1.png' })
    expect(plans[0]).not.toHaveProperty('keepReal')
  })

  it('a DESK photo on a set with no photo spot, or a cut-out set, is redrawn; a named person\'s photo with people keeps its pixels in the template', () => {
    const slides = [photoSlide(1), photoSlide(2)]
    const noSpots = planPhotoSlides({ input: input(profile({ 1: [], 2: [] }), slides), manifests: [manifest(1, 1), manifest(2, 2)], analyses: [], requirements: [], cutoutDeck: false })
    expect(noSpots.map((plan) => [plan.mode, plan.reason])).toEqual([['redraw', 'set_has_no_photo_spot'], ['redraw', 'set_has_no_photo_spot']])
    const cutout = planPhotoSlides({ input: input(profile({ 1: [spot] }), slides), manifests: [manifest(1, 1), manifest(2, 1)], analyses: [], requirements: [], cutoutDeck: true })
    expect(cutout.map((plan) => [plan.mode, plan.reason])).toEqual([['redraw', 'cutout_set'], ['redraw', 'cutout_set']])
    const named = planPhotoSlides({
      input: input(profile({ 1: [] }), slides),
      manifests: [manifest(1, 1), manifest(2, 1)],
      analyses: [{ candidateId: 'c1', depictsIdentifiablePeople: true }, { candidateId: 'c2', depictsIdentifiablePeople: false }],
      requirements: [{ position: 1, kind: 'named_person' }, { position: 2, kind: 'named_person' }],
      cutoutDeck: false,
    })
    // Review, 1 Oct (#14): never dropped for artwork — the approved photo stays real, with the reason.
    expect(named.map((plan) => [plan.mode, plan.reason])).toEqual([['template', 'named_person_never_redrawn'], ['redraw', 'set_has_no_photo_spot']])
    expect(named[0]).toMatchObject({ namedPersonWithPeople: true })
  })

  it('a real-photos ask or the operator\'s own photo is never redrawn: a photo spot, else the layout\'s picture box, else the template', () => {
    const slides = [photoSlide(1), photoSlide(2)]
    const noSpots = profile({ 1: [], 2: [] })
    // The ask: slide 1's layout has ENG-846's picture box (the window goes there); slide 2's has none.
    const asked = planPhotoSlides({ input: input(withMediaBox(noSpots, 1), slides), manifests: [manifest(1, 1), manifest(2, 2)], analyses: [], requirements: [], cutoutDeck: false, photoAsk: true })
    expect(asked.map((plan) => [plan.mode, plan.reason, plan.keepReal])).toEqual([
      ['window', 'photo_ask_picture_box', true],
      ['template', 'real_photo_has_no_window', true],
    ])
    expect(asked[0].spots).toEqual([{ box: { x: 0.05, y: 0.1, width: 0.9, height: 0.45 }, overlayRoles: [] }])
    // A cut-out set on a photo ask: the photo still goes in the reference's window, untouched.
    const cutoutAsk = planPhotoSlides({ input: input(profile({ 1: [spot] }), [photoSlide(1)]), manifests: [manifest(1, 1)], analyses: [], requirements: [], cutoutDeck: true, photoAsk: true })
    expect(cutoutAsk.map((plan) => [plan.mode, plan.reason])).toEqual([['window', 'reference_has_photo_spot']])
    // The operator's own photo on a deck with no ask, and a named person on it: never redrawn, never dropped.
    const operator = planPhotoSlides({
      input: input(noSpots, [operatorSlide(1)]),
      manifests: [manifest(1, 1)],
      analyses: [{ candidateId: 'operator-photo-1', depictsIdentifiablePeople: true }],
      requirements: [{ position: 1, kind: 'named_person' }],
      cutoutDeck: false,
    })
    expect(operator.map((plan) => [plan.mode, plan.reason, plan.keepReal])).toEqual([['template', 'real_photo_has_no_window', true]])
  })

  it('on a cut-out set a named person\'s photo still goes in the reference\'s window, untouched (review, 1 Oct)', () => {
    const plans = planPhotoSlides({
      input: input(profile({ 1: [spot] }), [photoSlide(1), photoSlide(2)]),
      manifests: [manifest(1, 1), manifest(2, 1)],
      analyses: [{ candidateId: 'c1', depictsIdentifiablePeople: true }, { candidateId: 'c2', depictsIdentifiablePeople: false }],
      requirements: [{ position: 1, kind: 'named_person' }],
      cutoutDeck: true,
    })
    expect(plans.map((plan) => [plan.mode, plan.reason])).toEqual([['window', 'reference_has_photo_spot'], ['redraw', 'cutout_set']])
  })

  it('only a desk-approved photo is redrawn: a non-desk slide\'s cited photo is windowed or kept as CONTENT, as before (review, 1 Oct)', () => {
    const cited = (position: number): CarouselRenderSlide => ({ ...photoSlide(position), asset: { assetType: 'real_photo', reasonCode: 'verified_source_relevant_image', candidateId: `verified-source-image-${position}` } })
    const plans = planPhotoSlides({ input: input(profile({ 1: [spot], 2: [] }), [cited(1), cited(2)]), manifests: [manifest(1, 1), manifest(2, 2)], analyses: [], requirements: [], cutoutDeck: false })
    expect(plans.map((plan) => [plan.mode, plan.reason])).toEqual([['window', 'reference_has_photo_spot'], ['standard', 'photo_not_from_the_desk']])
    expect(plans[0]).toMatchObject({ notDeskApproved: true })
    // On a cut-out set too: the window, never a redrawing.
    const cutout = planPhotoSlides({ input: input(profile({ 1: [spot] }), [cited(1)]), manifests: [manifest(1, 1)], analyses: [], requirements: [], cutoutDeck: true })
    expect(cutout[0]).toMatchObject({ mode: 'window' })
  })

  it('a gradient STYLE lays over its photo is not "painted as usual" over the window: the compositor draws it', () => {
    const graded = { ...spot, overlayRoles: ['headline', 'gradient'] }
    expect(photoSpotFade(graded)).toBe('bottom')
    expect(photoSpotFade({ ...graded, fade: 'top' })).toBe('top')
    expect(photoSpotFade(spot)).toBeUndefined()
    const rules = photoWindowPromptRules({ spots: [graded], key: 'magenta', prekeyed: true, slide: { width: 1080, height: 1350 }, cropPx: 0 })
    expect(rules.picture).toContain('the headline STYLE sets over its photograph')
    expect(rules.picture).not.toMatch(/the [a-z, ]*gradient[a-z, ]* STYLE sets over its photograph/)
  })

  it('a reference whose face scan failed is never pre-keyed for the painter (review, 1 Oct)', async () => {
    const plan = planPhotoSlides({ input: input(profile({ 1: [spot] }), [photoSlide(1)]), manifests: [manifest(1, 1)], analyses: [], requirements: [], cutoutDeck: false })[0]
    const image = { base64: (await sharp({ create: { width: 54, height: 67, channels: 3, background: '#224466' } }).png().toBuffer()).toString('base64'), mimeType: 'image/png' }
    const failed = await preparePhotoWindow({ slidePosition: 1, manifest: manifest(1, 1), plan, reference: { url: 'https://set/1.png', image, palette: [], faceScanFailed: true } })
    expect(failed).toBeNull()
    const ok = await preparePhotoWindow({ slidePosition: 1, manifest: manifest(1, 1), plan, reference: { url: 'https://set/1.png', image, palette: [] } })
    expect(ok?.prepared.trace).not.toHaveProperty('faceScanFailed')
  })

  it('a CC BY-SA photo is never redrawn: placed in a window where there is one, else by the template (review, 1 Oct)', () => {
    const bySa = (position: number): CarouselRenderSlide => ({ ...photoSlide(position), asset: { ...photoSlide(position).asset, credit: 'Photo: A / Wikimedia Commons, CC BY-SA 4.0' } })
    const noSpot = planPhotoSlides({ input: input(profile({ 1: [] }), [bySa(1)]), manifests: [manifest(1, 1)], analyses: [], requirements: [], cutoutDeck: false })
    expect(noSpot.map((plan) => [plan.mode, plan.reason, plan.shareAlike])).toEqual([['template', 'share_alike_never_redrawn', true]])
    const cutout = planPhotoSlides({ input: input(profile({ 1: [spot] }), [bySa(1)]), manifests: [manifest(1, 1)], analyses: [], requirements: [], cutoutDeck: true })
    expect(cutout.map((plan) => plan.mode)).toEqual(['window'])
    expect(isShareAlikePhoto(photoSlide(1))).toBe(false)
  })

  it('the picture-box window is read off the SAME reference the key is painted on (review, 1 Oct)', () => {
    const routed = withMediaBox(profile({ 1: [], 2: [] }), 2)
    // Slide 1 is routed to reference 2 by its manifest: reference 2's box, never reference 1's.
    const plans = planPhotoSlides({ input: input(routed, [photoSlide(1)]), manifests: [manifest(1, 2)], analyses: [], requirements: [], cutoutDeck: false, photoAsk: true })
    expect(plans[0]).toMatchObject({ mode: 'window', reason: 'photo_ask_picture_box', stylePosition: 2 })
    const unrouted = withMediaBox(profile({ 1: [], 2: [] }), 1)
    const none = planPhotoSlides({ input: input(unrouted, [photoSlide(1)]), manifests: [manifest(1, 2)], analyses: [], requirements: [], cutoutDeck: false, photoAsk: true })
    expect(none[0]).toMatchObject({ mode: 'template', reason: 'real_photo_has_no_window' })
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

  it('names each outcome with its reason codes, and a redrawing carries no photo credit', () => {
    expect(photoWindowReasonCodes({ mode: 'window', outcome: 'window' })).toEqual(['photo_window'])
    expect(photoWindowReasonCodes({ mode: 'window', outcome: 'hard_composite' })).toEqual(['photo_window', 'photo_window_hard_composite', 'photo_window_gate_failed'])
    // The chain's last paint is a redrawing (a DESK photo), or the template keeps the photo real.
    expect(photoWindowReasonCodes({ mode: 'window', outcome: 'redraw' })).toEqual(['photo_redrawn_in_style', 'photo_window_gate_failed'])
    expect(photoWindowReasonCodes({ mode: 'window', outcome: 'template' })).toEqual(['photo_placed_in_template', 'photo_window_gate_failed'])
    expect(photoWindowReasonCodes({ mode: 'template', reason: 'named_person_never_redrawn' })).toEqual(['photo_placed_in_template'])
    expect(photoWindowReasonCodes({ mode: 'redraw' })).toEqual(['photo_redrawn_in_style'])
    expect(photoWindowReasonCodes(null)).toEqual([])
    expect(redrawnContentAssetRecord({ asset_type: 'real_photo', reason_code: 'web_search_relevant_image', source_url: 'https://news/x', credit: 'Photo: news', reason_codes: ['web_photo_placed'] }))
      .toEqual({ asset_type: 'ai_fallback', image_register: 'illustration', reason_code: 'photo_redrawn_in_style', reason_codes: ['photo_redrawn_in_style'], redraw_source: { source_url: 'https://news/x', credit: 'Photo: news', web_photo: true } })
  })
})
