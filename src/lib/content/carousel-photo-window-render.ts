import sharp from 'sharp'

import {
  createReferencePrewarm,
  type PreparedReference,
  type ReferenceLoadCache,
  type ReferencePrewarm,
} from '@/lib/ai/generate-graphic-image'
import { describeStyleReference } from '@/lib/ai/describe-style-reference'
import { maskReferenceFaces } from '@/lib/ai/mask-reference-faces'
import { downloadStoredImageAsBase64 } from '@/lib/storage/stored-picture-fetch'
import {
  noContentPictureRule,
  type CarouselPhotoPromptRules,
  type CarouselReferenceTypeSizes,
} from '@/lib/content/carousel-ai-reference-prompt'
import type { NoPhotoPictureRegister } from '@/lib/content/carousel-qa-snapshot'
import { PHOTO_DESK_NO_PHOTO_ARTWORK } from '@/lib/content/carousel-photo-desk'
import { personLikenessClosingNote } from '@/lib/content/no-photo-picture-subject'
import {
  applyPhotoTreatment,
  measurePhotoTreatment,
  type CarouselPhotoTreatment,
} from '@/lib/content/carousel-photo-treatment'
import {
  carouselSetHasPhotoSpot,
  isUsablePhotoSpace,
  largestPhotoSpot,
  PHOTO_SPOT_MIN_AREA,
  PHOTO_SPOT_MIN_CONFIDENCE,
  photoSpotOverlayRoles,
  referencePhotoSpots,
  withoutNestedPhotoSpots,
  type CarouselPhotoSpot,
} from '@/lib/content/carousel-photo-spots'
import { stackedPhotoPanels } from '@/lib/content/carousel-stacked-panels'
import type { ReferenceSlideAnalysis } from '@/lib/content/eval/carousel-reference-analysis'
import type { CarouselReferenceLayout, CarouselStyleProfile } from '@/lib/content/carousel-style-profile'
import { bodyPanelPadding } from '@/lib/content/compile-carousel-reference-layout'
import { buildRawCarouselReferenceManifests, isDeckReference, type CarouselReferenceManifest } from '@/lib/content/carousel-reference-manifest'
import {
  buildPhotoSpotBlock,
  buildPhotoWindowBlock,
  choosePhotoWindowKey,
  compositePhotoWindows,
  detectPhotoWindows,
  hardCompositeLayer,
  hardCompositePhoto,
  otherPhotoWindowKey,
  PHOTO_DESK_ARTWORK_CLOSING_NOTE,
  PHOTO_DESK_ARTWORK_RULE,
  PHOTO_DESK_PHOTOGRAPHIC_CLOSING_NOTE,
  PHOTO_DESK_PHOTOGRAPHIC_RULE,
  PHOTOGRAPHIC_REPAINT_CLOSING_NOTE,
  PHOTOGRAPHIC_REPAINT_RULE,
  PHOTO_SPOT_CLOSING_NOTE,
  PHOTO_SPOT_OUTPUT_RULE,
  PHOTO_WINDOW_KEYS,
  PHOTO_WINDOW_OUTPUT_RULE,
  PHOTO_WINDOWS_OUTPUT_RULE,
  PHOTOREAL_REPAINT_CLOSING_NOTE,
  PHOTOREAL_REPAINT_RULE,
  SIMPLIFIED_REPAINT_CLOSING_NOTE,
  SIMPLIFIED_REPAINT_RULE,
  fitPhotoToWindow,
  photoWindowGate,
  prekeyReference,
  providerWindowBox,
  photoUnderTint,
  readReferencePhotoSpot,
  slideWindowBox,
  type PhotoWindowDetection,
  type PhotoWindowGateReason,
  type PhotoWindowKey,
  type PixelBox,
} from '@/lib/content/carousel-photo-window'
import type { CarouselOcrWorker } from '@/lib/content/eval/carousel-reference-analysis'
import { readPhotoSpotShape, type PhotoSpotShape } from '@/lib/content/carousel-photo-spot-shape'
import { fullBleedCompositePhoto, isFullBleedSpot, spotScrimsPx } from '@/lib/content/carousel-photo-full-bleed'
import { dataImagePayload } from '@/lib/content/data-image-payload'
import type { CarouselImageAnalysis } from '@/lib/content/carousel-image-matcher'
import type { CarouselRenderInput, CarouselRenderSlide } from '@/lib/content/carousel-render-contract'
import type { NormalizedBox } from '@/lib/content/carousel-photo-window-geometry'

/**
 * ENG-891 — the painted renderer's side of the photo window: which slides get a window, the
 * pre-keyed STYLE reference and key colour for each, the prompt rules, and the check → composite →
 * fallback steps. `render-ai-reference-carousel.ts` owns the painting and the time budget.
 *
 * Per slide, wherever the photo desk ran (Andre, 29 Sep):
 *  - `window` — the slide has an approved real photo and its STYLE reference a photo spot: the
 *    painter paints the designed slide with a flat key window, and the photo goes in untouched;
 *  - `template` — an approved real photo with no photo spot or picture box to window it into: the
 *    template places it untouched (review, 1 Oct: never silently dropped);
 *  - `artwork` — no photo passed the desk: the set's picture, painted as artwork.
 *
 * A slide whose reference has no photo spot windows the photo into its layout's picture box (ENG-846's
 * box, or the measured one) instead. ENG-986 — no real photo is ever redrawn in the set's medium.
 */

export type PhotoSlideMode = 'window' | 'template' | 'artwork' | 'standard'

export interface PhotoSlidePlan {
  mode: PhotoSlideMode
  reason: string
  /**
   * Window slides: the reference's photo spots used as windows (largest first). ENG-1893 — every
   * spot big enough to show a photo, each a window for a real photo (the slide's own further photos,
   * else its main one again); a full-bleed first spot stays the only window.
   */
  spots?: CarouselPhotoSpot[]
  /** Window slides: the reference shows photographs that are no window here (a strip): plain panels. */
  extraSpots?: boolean
  stylePosition?: number
  styleUrl?: string
  /**
   * Recorded (`photo_window.keep_real`): the operator asked for real photos ("real photos", "no
   * illustrations") or supplied it, or (ENG-986) the desk passed it. No photo is ever repainted.
   */
  keepReal?: boolean
}

/** The layout of the reference at set position `position` (the one a manifest routes a slide to). */
function routedReferenceLayout(profile: CarouselStyleProfile | undefined, position: number | undefined) {
  if (!profile || position === undefined) return undefined
  return profile.referenceSequence.find((entry) => entry.position === position)?.layout
}

/**
 * ENG-891 — structured mode paints from a detected layout contract, with no photo window: a photo
 * that must stay real (the operator's ask or own photo) is placed by the template, never handed to
 * the painter as CONTENT to be repainted (review, 1 Oct). Other slides paint as they always did.
 */
export function planStructuredPhotoSlides(params: { input: CarouselRenderInput; photoAsk?: boolean }): PhotoSlidePlan[] {
  return params.input.slides.map((slide) => {
    // ENG-2326 — a product the painter paints from its photo is never a template page; one placed as a photo is.
    const product = slide.asset.brandProduct?.use
    const keepReal = hasApprovedPhoto(slide) && product !== 'reference' && (params.photoAsk === true || isOperatorPhoto(slide) || product === 'photo')
    return keepReal
      ? { mode: 'template' as const, reason: 'structured_mode_has_no_photo_window', keepReal: true }
      : { mode: 'standard' as const, reason: 'structured_mode' }
  })
}

/** Reason codes each outcome puts on the slide record. */
export const PHOTO_WINDOW_CODES = {
  window: 'photo_window',
  repainted: 'photo_window_repainted',
  hardComposite: 'photo_window_hard_composite',
  inTemplate: 'photo_placed_in_template',
  gateFailed: 'photo_window_gate_failed',
  cutoutSet: 'photo_window_cutout_set',
  /**
   * ENG-891 (staging run 51373c39) — the shipped window stops well short of the photo spot it was asked
   * for (the painter set the copy large and shortened the window to fit it): a review note.
   */
  short: 'photo_window_short',
  /**
   * ENG-916 — the window reference could not be prepared (even after one retry), so the slide was
   * painted with the photo's area left plain and the untouched photo pasted over it: a review note.
   */
  spotComposite: 'photo_spot_composite',
  /**
   * ENG-984 — a full-bleed spot's window failed: the untouched photo was laid under the paint's copy
   * and logo, with a copy gradient where the words needed one. A review note.
   */
  fullBleed: 'photo_full_bleed_composite',
  /**
   * ENG-1938 — outside our real photos, the painter drew a photo-like person of its own (staging
   * 00f3ea94: a made-up man and woman under a short window). The paint is refused; the template places
   * the real photo instead.
   */
  paintedPeople: 'photo_window_painted_people',
  /**
   * ENG-2239 — the painter left a clean photo window somewhere other than where the style set put it; the real photo
   * went into the window it left instead of the slide falling back to the template. A review note.
   */
  moved: 'photo_window_moved',
} as const

/** ENG-1938 — why a window slide went to the template: a made-up person outside the windows. */
export const PAINTED_PEOPLE_FALLBACK_REASON = 'painted_people_outside_window'

/**
 * ENG-1938 — the composite with every photo WE placed painted over in flat grey, so a picture probe
 * reads only what the painter drew. No placed box: the slide as it is.
 */
export async function maskPlacedPhotos(finish: Pick<PhotoWindowFinish, 'png' | 'record'>): Promise<Buffer> {
  const boxes = (Array.isArray(finish.record.placed_boxes) ? finish.record.placed_boxes as Array<PixelBox | null> : [])
    .filter((box): box is PixelBox => box != null)
  if (boxes.length === 0) return finish.png
  const meta = await sharp(finish.png).metadata()
  const width = meta.width ?? 0
  const height = meta.height ?? 0
  const layers = boxes.flatMap((box) => {
    const left = Math.max(0, Math.floor(box.x0))
    const top = Math.max(0, Math.floor(box.y0))
    const boxWidth = Math.min(width, Math.ceil(box.x1)) - left
    const boxHeight = Math.min(height, Math.ceil(box.y1)) - top
    if (boxWidth < 1 || boxHeight < 1) return []
    return [{ input: { create: { width: boxWidth, height: boxHeight, channels: 3 as const, background: { r: 128, g: 128, b: 128 } } }, left, top }]
  })
  return layers.length ? sharp(finish.png).composite(layers).png().toBuffer() : finish.png
}

/**
 * ENG-1938 — what the probe of the masked slide says of people the painter drew: `true` a photo-like
 * picture of people, `false` none, `'figure_check'` a photo-like picture whose people the probe did not
 * say (the figure check decides), `null` unread. PURE.
 */
export function paintedPeopleRead(probe: { status: string; mediaType?: string; photoreal?: boolean; people?: boolean; area?: number }): boolean | 'figure_check' | null {
  if (probe.status === 'unavailable') return null
  if (probe.status !== 'found') return false
  const photoLike = probe.mediaType === 'editorial_photo' || probe.photoreal === true
  if (!photoLike) return false
  if (probe.people === true) return true
  return probe.people === false ? false : 'figure_check'
}

const CUTOUT_TREATMENT = /\bcut[\s-]?outs?\b|\bcollage\b/i
/** A word that negates the rest of its clause: "no cut-outs or collage", "not a collage", "without cutouts". */
const NEGATION = /\b(?:no|not|non|never|without|nor|avoid(?:s|ing)?|free of|rather than|instead of)\b/i

/** ENG-891 — where a pre-keyed window's STYLE reference is said to come from (never fetched). */
export const PREKEYED_WINDOW_URL_PREFIX = 'https://photo-window.invalid/'

/**
 * Is STYLE's picture treatment built from cut-outs (Aurum)? Read clause by clause (split on , ; . and
 * "but"), and a clause that negates before it names cut-outs or collage does not count: "photographic,
 * no cut-outs or collage" is a photographic set (review, 1 Oct). The description is the only place the
 * profile says it: the structured analysis has no treatment field.
 */
export function isCutoutTreatment(treatment: string | undefined): boolean {
  if (!treatment) return false
  return treatment.split(/[,;.]|\bbut\b/i).some((clause) => {
    const match = clause.match(CUTOUT_TREATMENT)
    if (!match || match.index === undefined) return false
    return !NEGATION.test(clause.slice(0, match.index))
  })
}

/** Palette hexes and the treatment line out of a STYLE description summary (`formatStyleReferenceDescription`). */
export function parseStyleSummary(summary: string | undefined): { palette: string[]; treatment?: string } {
  if (!summary) return { palette: [] }
  const paletteLine = summary.match(/^- Palette: (.+)$/m)?.[1] ?? ''
  const palette = paletteLine.match(/#[0-9a-f]{6}\b/gi) ?? []
  const treatment = summary.match(/^- Treatment: (.+)$/m)?.[1]?.trim()
  return { palette, ...(treatment ? { treatment } : {}) }
}

/** The data-URI photo a resolved real asset carries, as bytes. */
/** Does the slide carry an approved real photo? Checked without decoding it. */
export function hasApprovedPhoto(slide: Pick<CarouselRenderSlide, 'resolvedImageUrl' | 'asset'>): boolean {
  return slide.asset.assetType === 'real_photo' && dataImagePayload(slide.resolvedImageUrl?.trim() ?? '') !== null
}

export function approvedPhotoBytes(slide: Pick<CarouselRenderSlide, 'resolvedImageUrl' | 'asset'>): Buffer | null {
  if (slide.asset.assetType !== 'real_photo') return null
  const payload = dataImagePayload(slide.resolvedImageUrl?.trim() ?? '')
  return payload ? Buffer.from(payload, 'base64') : null
}

/**
 * ENG-1893 — the photo for each of `windows` windows: the main photo, then each further one, then
 * round again (three panels, two photos: main, second, main — never one photo twice side by side
 * when another can stand between). PURE.
 */
export function photosPerWindow<T>(photos: readonly T[], windows: number): T[] {
  if (photos.length === 0) return []
  return Array.from({ length: Math.max(1, windows) }, (_, index) => photos[index % photos.length])
}

type PlacedPhoto = { photo: Buffer; photoText?: NormalizedBox[] }

/**
 * ENG-1893 (staging 4d11f9e9) — the photos a stacked spot's panels show, cut into its panels and
 * stacked into ONE picture the size of `size` (the window the painter leaves for the whole stack).
 * Each photo is cover-cropped to its own panel, centred on what draws the eye; the panels meet edge
 * to edge as in the reference. The picture is then placed like any one photo. Its photos' text boxes
 * are not carried over: each photo was already cropped to its panel here. PURE but for the decode.
 */
export async function stackedPanelPicture(
  /**
   * Each photo, or each photo with its text and people (`photoTextOf`: its lettering and the heads and
   * shoulders of the people in it), which its panel's crop keeps whole (staging aa35a041, 5 Nov: a
   * saliency crop kept Kenn Ricci's suit and cut his head off).
   */
  photos: ReadonlyArray<Buffer | PlacedPhoto>,
  spot: Pick<CarouselPhotoSpot, 'box' | 'panels'>,
  size: { width: number; height: number },
): Promise<Buffer> {
  const panels = spot.panels ?? []
  const width = Math.max(1, Math.round(size.width))
  const height = Math.max(1, Math.round(size.height))
  const edge = (value: number, start: number, extent: number, px: number) => Math.round(((value - start) / extent) * px)
  // Review — the panels meet edge to edge: a rounding gap (a black hairline) or a divider the split
  // left out (the stack is one key window, so no divider is painted) is shared between the two panels
  // either side of it. The first runs from the stack's top, the last to its foot.
  const byTop = panels.map((panel, index) => ({ panel, index })).sort((a, b) => a.panel.y - b.panel.y)
  const rows = new Map(byTop.map(({ panel, index }, order) => {
    const prev = byTop[order - 1]?.panel
    const next = byTop[order + 1]?.panel
    const top = prev ? (prev.y + prev.height + panel.y) / 2 : spot.box.y
    const bottom = next ? (panel.y + panel.height + next.y) / 2 : spot.box.y + spot.box.height
    return [index, { top: edge(top, spot.box.y, spot.box.height, height), bottom: edge(bottom, spot.box.y, spot.box.height, height) }]
  }))
  const layers = await Promise.all(panels.map(async (panel, index) => {
    const left = Math.max(0, edge(panel.x, spot.box.x, spot.box.width, width))
    const top = Math.max(0, rows.get(index)!.top)
    const right = Math.min(width, edge(panel.x + panel.width, spot.box.x, spot.box.width, width))
    const bottom = Math.min(height, rows.get(index)!.bottom)
    const entry = photos[index % Math.max(1, photos.length)]
    if (!entry || right - left < 1 || bottom - top < 1) return null
    const { photo, photoText } = Buffer.isBuffer(entry) ? { photo: entry, photoText: undefined } : entry
    // The single-photo crop (`fitPhotoToWindow`): its text and people kept whole, upscaled at most 2x.
    const fitted = await fitPhotoToWindow(photo, right - left, bottom - top, photoText?.length ? { protect: photoText } : {})
    const input = await sharp(fitted.raw, { raw: { width: fitted.width, height: fitted.height, channels: 3 } }).png().toBuffer()
    return { input, left, top }
  }))
  return sharp({ create: { width, height, channels: 3, background: { r: 0, g: 0, b: 0 } } })
    .composite(layers.filter((layer): layer is { input: Buffer; left: number; top: number } => layer !== null))
    .png()
    .toBuffer()
}

/**
 * ENG-1893 — one photo per window: the photos go round as `photosPerWindow` deals them, one per
 * window or one per panel of a stacked window, and a stacked window's photos become its one picture
 * (`stackedPanelPicture`, at that window's size). Spots with no panels are dealt exactly as before.
 */
export async function photosForWindows(
  photos: readonly PlacedPhoto[],
  spots: readonly Pick<CarouselPhotoSpot, 'box' | 'panels'>[],
  windowBoxes: readonly PixelBox[],
): Promise<PlacedPhoto[]> {
  const windows = Math.max(1, windowBoxes.length)
  const perWindow = Array.from({ length: windows }, (_, index) => spots[index]?.panels?.length ?? 1)
  if (perWindow.every((count) => count === 1)) return photosPerWindow(photos, windows)
  const dealt = dealPhotosToWindows(photos, perWindow)
  return Promise.all(perWindow.map(async (count, index) => {
    const own = dealt[index]
    const spot = spots[index]
    const box = windowBoxes[index]
    if (count === 1 || !spot?.panels || !box) return own[0]
    return { photo: await stackedPanelPicture(own, { ...spot, panels: mergedPanels(spot.panels, own.length) }, { width: box.x1 - box.x0, height: box.y1 - box.y0 }) }
  }))
}

/**
 * ENG-1893 (production 5e161ad3, 7 Nov: 2 photos for a 3-panel stack, so the third panel repeated the
 * first frame) — the photos each window shows, dealt as `photosPerWindow` deals them across every panel,
 * but a stacked window never shows one photo twice: a window short of photos keeps each once, and its
 * stack is drawn with that many, larger panels (`mergedPanels`). Andre, 5 Nov: never the same frame twice
 * on one slide. PURE.
 */
export function dealPhotosToWindows<T>(photos: readonly T[], perWindow: readonly number[]): T[][] {
  const dealt = photosPerWindow(photos, perWindow.reduce((sum, count) => sum + count, 0))
  let next = 0
  return perWindow.map((count) => {
    const own = dealt.slice(next, next + count)
    next += count
    return count > 1 ? [...new Set(own)] : own
  })
}

/**
 * ENG-1893 — a stack of `panels` drawn with `count` photos: neighbouring panels (top to bottom) are
 * joined into `count` taller ones that still cover the whole stack. Unchanged when there are enough.
 */
export function mergedPanels<B extends NormalizedBox>(panels: readonly B[], count: number): B[] {
  if (count <= 0 || count >= panels.length) return [...panels]
  const byTop = [...panels].sort((a, b) => a.y - b.y)
  return Array.from({ length: count }, (_, group) => {
    const from = Math.floor((group * byTop.length) / count)
    const to = Math.floor(((group + 1) * byTop.length) / count)
    const part = byTop.slice(from, to)
    const x = Math.min(...part.map((panel) => panel.x))
    const y = Math.min(...part.map((panel) => panel.y))
    const right = Math.max(...part.map((panel) => panel.x + panel.width))
    const bottom = Math.max(...part.map((panel) => panel.y + panel.height))
    return { ...part[0], x, y, width: right - x, height: bottom - y }
  })
}

/** ENG-1893 — one further photo for one window of a several-panel slide. */
export interface WindowPhoto {
  photo: Buffer
  candidateId: string
  sourceUrl: string
  credit?: string
  web?: true
}

/**
 * ENG-1893 — the slide's further photos for its windows 2..n (`asset.extraPhotos`, their pixels in
 * `extraResolvedImageUrls`), at most `windows - 1`. Only the ones whose pixels are here: a photo
 * whose bytes are missing is left out, and the main photo repeats in its window.
 */
export function extraWindowPhotos(
  slide: Pick<CarouselRenderSlide, 'asset' | 'extraResolvedImageUrls'>,
  windows: number,
): WindowPhoto[] {
  if (slide.asset.assetType !== 'real_photo' || windows < 2) return []
  const extras = slide.asset.extraPhotos ?? []
  return extras.flatMap((extra, index) => {
    const payload = dataImagePayload(slide.extraResolvedImageUrls?.[index]?.trim() ?? '')
    return payload
      ? [{ photo: Buffer.from(payload, 'base64'), candidateId: extra.candidateId, sourceUrl: extra.sourceUrl, ...(extra.credit ? { credit: extra.credit } : {}), ...(extra.web ? { web: true as const } : {}) }]
      : []
  }).slice(0, windows - 1)
}

function styleEntry(manifest: CarouselReferenceManifest) {
  return manifest.entries.find((entry) => entry.role === 'style' && !isDeckReference(entry))
}

/**
 * A photo under a ShareAlike licence (CC BY-SA, from Wikimedia Commons): it may be PLACED untouched
 * (window, hard composite, template) but never redrawn — a redrawing is an adaptation ShareAlike
 * would make us license as CC BY-SA (review, 1 Oct). Read from the credit the desk wrote.
 */
export function isShareAlikePhoto(slide: Pick<CarouselRenderSlide, 'asset'>): boolean {
  const credit = `${slide.asset.credit ?? ''} ${slide.asset.photoDesk && 'outlet' in slide.asset.photoDesk ? String(slide.asset.photoDesk.outlet ?? '') : ''}`
  return /\bBY[\s-]SA\b|share[\s-]?alike/i.test(credit)
}

const isGradientRole = (role: string) => /gradient|fade|scrim|vignette/i.test(role)

/**
 * The fades the compositor draws over a window: the reference's fade into its panel, per side — the
 * analysis's and the one the pixels measured (review, round 3: a mid-slide spot can fade at its top
 * AND its foot; the pixel reading adds or confirms the side it read, never replaces the other) — else,
 * for a spot with no fade and no scrim, a darkening one from the bottom where STYLE lays a gradient over
 * its photo (the painter was told to paint none). A spot with a scrim has its gradient drawn as that
 * scrim (review, round 2), never twice.
 */
export function photoSpotFades(spot: CarouselPhotoSpot): Array<'top' | 'bottom'> {
  const sides = Array.from(new Set([spot.fade, spot.pixelReading?.fade].filter((side): side is 'top' | 'bottom' => Boolean(side))))
  if (sides.length) return sides
  return !spot.scrims?.length && spot.overlayRoles.some(isGradientRole) ? ['bottom'] : []
}

/** The operator's own photo (`resolveOperatorAsset` in render-html-carousel): never redrawn, never dropped. */
function isOperatorPhoto(slide: Pick<CarouselRenderSlide, 'asset'>): boolean {
  return slide.asset.reasonCode === 'operator_upload_selected'
    || slide.asset.reasonCodes?.includes('operator_supplied_photo') === true
    || slide.asset.candidateId?.startsWith('operator-photo-') === true
}

/**
 * Decide each slide's mode. ENG-986 (Andre, 2 Oct) — a real photo is never redrawn: a photo the
 * desk passed, the operator's ask or own photo, a named person's — all go in the routed reference's
 * photo spot (a window), else the layout's picture box, else the template, as real pixels. Cut-out
 * sets included: they used to redraw a desk photo in their medium, faceless people and all, so the
 * photo the desk had passed never reached the slide (3 slides of the 2 Oct staging baseline).
 * Only a cited photo the desk never checked (`relaxGate…`) keeps its old path: a window, else the
 * slide's CONTENT reference.
 */
export function planPhotoSlides(params: {
  input: CarouselRenderInput
  manifests: CarouselReferenceManifest[]
  analyses: Array<Pick<CarouselImageAnalysis, 'candidateId' | 'depictsIdentifiablePeople'>>
  requirements: Array<{ position: number; kind: string }>
  /** The operator asked for real photos (`real_photos*`, or "no illustrations"). */
  photoAsk?: boolean
}): PhotoSlidePlan[] {
  const profile = params.input.styleProfile
  return params.input.slides.map((slide, index) => {
    const manifest = params.manifests[index]
    const style = manifest ? styleEntry(manifest) : undefined
    // ENG-984 fix-up — a spot too small to show the photo (Design 5's 1080x108 strip) is never its
    // window: the next place in Andre's order takes it (the picture box, else the template).
    const referenceSpots = referencePhotoSpots(profile, style?.position)
    // ENG-2239 — a spot inside a larger one is that one's, never a second window (it can never be found on its own).
    const spots = withoutNestedPhotoSpots(referenceSpots.filter((spot) => isUsablePhotoSpace(spot.box, params.input)))
    const spotTooSmall = referenceSpots.length > 0 && spots.length === 0
    const hasPhoto = hasApprovedPhoto(slide)
    if (!hasPhoto) {
      return slide.asset.reasonCodes?.includes(PHOTO_DESK_NO_PHOTO_ARTWORK)
        ? { mode: 'artwork' as const, reason: 'no_photo_passed_the_desk' }
        : { mode: 'standard' as const, reason: 'no_picture_on_this_slide' }
    }
    // ENG-2326 — the brand's own product: painted from its photo (`reference`, never a window or a template page), or
    // the photo itself placed as any real photo is (`photo`), its real pixels kept.
    if (slide.asset.brandProduct?.use === 'reference') return { mode: 'standard' as const, reason: 'brand_product_photo' }
    const asked = params.photoAsk === true || isOperatorPhoto(slide) || slide.asset.brandProduct?.use === 'photo'
    const deskApproved = slide.asset.photoDesk?.outcome === 'placed'
    const namedPerson = params.requirements.find((requirement) => requirement.position === slide.position)?.kind === 'named_person'
    const showsPeople = params.analyses.find((analysis) => analysis.candidateId === slide.asset.candidateId)?.depictsIdentifiablePeople !== false
    // A cited photo the desk never checked is the painter's CONTENT where there is no window, except
    // a named person's photo with people in it or a ShareAlike one: the template keeps those real.
    const namedPersonWithPeople = namedPerson && showsPeople
    const shareAlike = isShareAlikePhoto(slide)
    const keepReal = asked || deskApproved
    const flags = keepReal ? { keepReal: true } : {}
    // ENG-1893 — every usable spot is a window for a real photo (Andre, 4 Nov: each panel a real still;
    // too few, the main photo again, never a painted panel). A full-bleed first spot keeps its own path
    // (`fullBleedCompositeApprovedPhoto` places one photo under the copy): it stays the only window.
    const windowsOf = (windowSpots: CarouselPhotoSpot[]) => (windowSpots.length > 1 && isFullBleedSpot(windowSpots[0].box) ? windowSpots.slice(0, 1) : windowSpots)
    const window = (windowSpots: CarouselPhotoSpot[], reason: string) => ({
      mode: 'window' as const,
      reason,
      spots: windowsOf(windowSpots),
      // Review, round 1 — a strip left out is still a photograph STYLE shows: the painter keeps it plain.
      // ENG-1977 — any spot of the reference that is not one of this slide's windows.
      extraSpots: referenceSpots.some((candidate) => !windowsOf(windowSpots).includes(candidate)),
      stylePosition: style!.position,
      styleUrl: style!.url,
      ...flags,
    })
    if (spots.length > 0 && style?.url) return window(spots, 'reference_has_photo_spot')
    // Review, round 1 — a photo that went in the strip as real pixels before is never handed to the
    // painter now: it takes the picture box or the template like a kept photo.
    if (keepReal || spotTooSmall) {
      // ENG-846 — a text layout's picture box in its free band takes the window. The box is read off
      // the SAME reference the key is painted on (the manifest's routed STYLE), never another entry
      // the profile would resolve for the slide (review, 1 Oct).
      const box = style ? routedReferenceLayout(profile, style.position)?.mediaBox : undefined
      const boxTooSmall = box !== undefined && !isUsablePhotoSpace(box, params.input)
      if (box && !boxTooSmall && style?.url) {
        return window([{ box, overlayRoles: [] }], spotTooSmall ? 'photo_spot_too_small_picture_box' : asked ? 'photo_ask_picture_box' : 'picture_box')
      }
      // ENG-1977 (production 22c79ae2, 8 Nov) — every photo spot too small and no picture box to take
      // the photo: the template drew a bare page in code (its own picture box was too small too, so the
      // photo went as well) — neither the photo nor the copied look. The photo goes in the reference's
      // largest spot instead, small but real, and the slide is painted in the copied look.
      const largest = spotTooSmall ? largestPhotoSpot(referenceSpots) : undefined
      if (largest && style?.url) return window([largest], 'photo_spot_small_window')
      return { mode: 'template' as const, reason: spotTooSmall || boxTooSmall ? 'photo_space_too_small' : 'real_photo_has_no_window', ...flags }
    }
    if (namedPersonWithPeople) return { mode: 'template' as const, reason: 'named_person_never_redrawn', ...flags }
    if (shareAlike) return { mode: 'template' as const, reason: 'share_alike_never_redrawn', ...flags }
    return { mode: 'standard' as const, reason: 'photo_not_from_the_desk', ...flags }
  })
}

export interface DescribedStyleReference {
  url: string
  image?: { base64: string; mimeType: string }
  summary?: string
  palette: string[]
  treatment?: string
  facesMasked?: number
  facesDetected?: number
  /** The description (palette, treatment) came back too late: the key is chosen from the pixels. */
  descriptionLate?: boolean
  /** The face scan failed: no image is kept, and the slide paints as a slide with no window. */
  faceScanFailed?: true
}

/**
 * The STYLE references of the slides that could take a window, described (palette, treatment) and
 * face-masked — taken from the render's prewarm when it already prepared them, else prepared here.
 * Never throws: an unreadable reference comes back with no image and no palette.
 */
export async function describePhotoSpotReferences(params: {
  urls: string[]
  prewarm?: ReferencePrewarm
  timeoutMs: number
}): Promise<Map<string, DescribedStyleReference>> {
  const out = new Map<string, DescribedStyleReference>()
  const unique = Array.from(new Set(params.urls.filter(Boolean)))
  const startedAt = Date.now()
  const left = () => Math.max(0, params.timeoutMs - (Date.now() - startedAt))
  await Promise.all(unique.map(async (url) => {
    // The image (face-masked) and its description are timed apart: a late description or palette
    // costs only the key's palette (the pixels stand in, `pixelPalette`), never the image — which
    // sent every photo on a slow deck to the template (review, 1 Oct).
    const prepare = async (): Promise<DescribedStyleReference> => {
      const warmed = params.prewarm?.take(url, 'style', true)
      if (warmed) {
        // The prewarm prepares image and description together: half the budget, then our own.
        const prepared = await withTimeout(warmed, Math.round(params.timeoutMs / 2))
        // Unmasked bytes (the face scan failed) never go to the painter pre-keyed (review, 1 Oct).
        if (prepared?.trace.faceScanFailed) return { url, palette: [], faceScanFailed: true }
        if (prepared?.image) {
          const parsed = parseStyleSummary(prepared.styleSummary)
          return { url, image: prepared.image, ...(prepared.styleSummary ? { summary: prepared.styleSummary } : {}), ...parsed, facesMasked: prepared.trace.facesMasked, facesDetected: prepared.trace.facesDetected }
        }
      }
      // ENG-588 — a deck anchor or other `A47` picture is read with the service client.
      const downloaded = await withTimeout(downloadStoredImageAsBase64(url), left())
      if (!downloaded) return { url, palette: [] }
      const bytes = Buffer.from(downloaded.base64, 'base64')
      const [described, masked] = await Promise.all([
        withTimeout(describeStyleReference(bytes, downloaded.mime), left()),
        // The mask is local work: it gets its own floor, so a slow download never starves it.
        withTimeout(maskReferenceFaces(bytes, downloaded.mime), Math.max(left(), REFERENCE_MASK_MIN_MS)),
      ])
      // An unmasked reference never goes to the painter (a real face in STYLE is copied): no mask,
      // or a mask whose face scan failed (its bytes are the unmasked ones), and there is no image.
      if (!masked) return { url, palette: [] }
      if (masked.detectionFailed) return { url, palette: [], faceScanFailed: true }
      return {
        url,
        image: { base64: Buffer.from(masked.bytes).toString('base64'), mimeType: masked.mimeType },
        ...(described?.summary ? { summary: described.summary } : {}),
        palette: described?.palette ?? [],
        ...(described?.treatment ? { treatment: described.treatment } : {}),
        facesMasked: masked.facesMasked,
        facesDetected: masked.facesDetected,
        ...(described ? {} : { descriptionLate: true }),
      }
    }
    out.set(url, await prepare().catch((): DescribedStyleReference => ({ url, palette: [] })))
  }))
  return out
}

/** The face mask is local and quick: it always gets at least this long. */
const REFERENCE_MASK_MIN_MS = 5_000

/** The first of these to resolve with bytes; null once every one has settled without any. Never rejects. */
function firstBytes<T>(pending: Array<Promise<T | null>>): Promise<T | null> {
  return new Promise((resolve) => {
    let left = pending.length
    if (left === 0) resolve(null)
    for (const promise of pending) {
      promise
        .then((value) => { if (value) resolve(value) })
        .catch(() => {})
        .finally(() => { if (--left === 0) resolve(null) })
    }
  })
}

/** `promise`, or null once `ms` has passed (or when it rejects). */
async function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      promise.catch(() => null),
      new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), ms) }),
    ])
  } finally {
    clearTimeout(timer)
  }
}

/** Colours covering ≥ 1% of the whole reference (photo included): the key choice when no description came back. */
async function pixelPalette(image: Buffer): Promise<string[]> {
  const W = 72, H = 90
  const { data } = await sharp(image).resize(W, H, { fit: 'fill' }).removeAlpha().raw().toBuffer({ resolveWithObject: true })
  const counts = new Map<string, { n: number; r: number; g: number; b: number }>()
  for (let i = 0; i < W * H; i++) {
    const r = data[i * 3], g = data[i * 3 + 1], b = data[i * 3 + 2]
    const key = `${r >> 4},${g >> 4},${b >> 4}`
    const entry = counts.get(key) ?? { n: 0, r: 0, g: 0, b: 0 }
    entry.n++; entry.r += r; entry.g += g; entry.b += b
    counts.set(key, entry)
  }
  const hex = (v: number) => Math.round(v).toString(16).padStart(2, '0')
  return [...counts.values()].filter((entry) => entry.n / (W * H) >= 0.01)
    .map((entry) => `#${hex(entry.r / entry.n)}${hex(entry.g / entry.n)}${hex(entry.b / entry.n)}`)
}

export interface PreparedPhotoWindow {
  key: PhotoWindowKey
  keySource: 'style_description' | 'reference_pixels'
  keyDistances: Record<PhotoWindowKey, number | null>
  /** The pre-keyed STYLE reference's URL (served by `photoWindowPrewarm`, never fetched). */
  prekeyedUrl: string
  prepared: PreparedReference
  /** The manifest the window paint uses: the pre-keyed STYLE, no CONTENT, the logo as before. */
  manifest: CarouselReferenceManifest
}

/** A decoded reference: raw pixels, as `readReferencePhotoSpot` reads them. */
type DecodedReference = { data: Buffer; width: number; height: number; channels: number }
/**
 * Copy counts against a spot's run-on when it reaches into this share of the spot along that edge, or
 * lies beyond it (review, round 2: body copy starting 1–2% INSIDE the analysed spot set no limit).
 */
const COPY_EDGE_BAND = 0.25

/**
 * Review, rounds 1 and 2 — how far the layout lets a spot's photo run on, on each side: below a photo
 * at the top, the top of any body copy that reaches into the spot's lower quarter or lies below it,
 * less its panel padding (the reconciled body panel's top, `compileLayout`), or that reconciled panel's
 * own top; above a photo at the foot, the same the other way. The layout's slots and the analysis's
 * own body boxes both count. Copy over the photo's middle (text set on the photo) is not a limit.
 */
export function photoSpotCopyLimits(
  spot: NormalizedBox,
  layout: CarouselReferenceLayout | undefined,
  components?: ReferenceSlideAnalysis['components'],
): { bottom?: number; top?: number } {
  const spotBottom = spot.y + spot.height
  // A slot the reference forbids is a placeholder box (a 2% square at the corner), not copy.
  const slots = [layout?.bodySlot, layout?.secondaryBodySlot].filter((slot): slot is NonNullable<typeof slot> => Boolean(slot) && slot!.presence !== 'forbidden')
  const copy: Array<{ box: NormalizedBox; sizePx?: number }> = [
    ...slots.map((slot) => ({ box: slot.box, sizePx: slot.typography?.sizePx })),
    ...(components ?? []).filter((component) => component.role === 'body').map((component) => ({ box: component.box })),
  ]
  const panel = layout?.backgroundTreatment
  const lowerBand = spotBottom - COPY_EDGE_BAND * spot.height
  const upperBand = spot.y + COPY_EDGE_BAND * spot.height
  const below = [
    ...copy.filter((entry) => entry.box.y >= lowerBand).map((entry) => entry.box.y - bodyPanelPadding(entry.sizePx)),
    ...(panel?.type === 'solid_panel' && panel.source === 'reconciled' && panel.box && panel.box.y >= lowerBand ? [panel.box.y] : []),
  ]
  const above = copy
    .filter((entry) => entry.box.y + entry.box.height <= upperBand)
    .map((entry) => entry.box.y + entry.box.height + bodyPanelPadding(entry.sizePx))
  return {
    ...(below.length ? { bottom: Math.max(spotBottom, Math.min(...below)) } : {}),
    ...(above.length ? { top: Math.min(spot.y, Math.max(...above)) } : {}),
  }
}

/** How far apart (slide shares) a spot's top-left and width may be from the media box it was cut from. */
const SAME_MEDIA_TOLERANCE = 0.02

/**
 * ENG-1893 (staging 982f1842, 5 Nov) — a reference's one photo spot as the separate photos it stacks
 * (`stackedPhotoPanels`), or null when the pixels show one photo. The box read is the analysis's own
 * media box the spot came from (the compiler cuts a spot at a reconciled body panel; on a stack of
 * photos with captions over them that "panel" is the next photos), and the spot itself when that
 * reading finds no stack (a real panel under the media box is no photo).
 *
 * Staging 4d11f9e9 (5 Nov) — ONE spot over the whole stack, its photos in `panels`: three touching
 * spots were painted as one key block, so the window check found one of three and the slide went to
 * the template. The painter, the check and every paste see one window; the photos are cut into the
 * panels and stacked into one picture first (`stackedPanelPicture`). The stack keeps what the
 * reference sets over it and the spot's scrims at its top and foot (rescaled), and no fade. Panels go
 * top to bottom when they are of a size, else the largest first, so the main photo takes the top
 * panel of an even stack.
 */
export function stackedPhotoSpots(
  image: DecodedReference,
  spot: CarouselPhotoSpot,
  components: ReferenceSlideAnalysis['components'] | undefined,
): CarouselPhotoSpot[] | null {
  const near = (a: number, b: number) => Math.abs(a - b) <= SAME_MEDIA_TOLERANCE
  const media = (components ?? [])
    .filter((component) => component.role === 'media'
      && component.evidence.confidence >= PHOTO_SPOT_MIN_CONFIDENCE
      && component.box.width * component.box.height >= PHOTO_SPOT_MIN_AREA
      && near(component.box.x, spot.box.x) && near(component.box.y, spot.box.y) && near(component.box.width, spot.box.width)
      && component.box.height > spot.box.height + 0.005)
    .sort((a, b) => b.box.height - a.box.height)[0]
  const first = (media ? stackedPhotoPanels(image, media.box) : null) ?? stackedPhotoPanels(image, spot.box)
  if (!first) return null
  // ENG-1938 (staging 3ebc3a5f, 5 Nov: the example's third photo sat under its caption, the analysis
  // cut the stack at 0.563, and the painter copied that photo — two people from someone else's post —
  // below our stills) — a stack that stops short of the slide's foot is read on to it. The longer
  // reading wins when it starts with the same photo and finds MORE photos: a flat copy panel below is
  // either no stack or a strip merged into the last photo (the same count), and the first reading stands.
  const readFrom = media?.box ?? spot.box
  const toFoot = readFrom.y + readFrom.height < 0.98
    ? stackedPhotoPanels(image, { x: readFrom.x, y: readFrom.y, width: readFrom.width, height: 1 - readFrom.y })
    : null
  const footOf = (panels: NormalizedBox[]) => panels[panels.length - 1].y + panels[panels.length - 1].height
  const runsOn = toFoot !== null
    && toFoot.length > first.length
    && Math.abs(toFoot[0].y - first[0].y) <= SAME_MEDIA_TOLERANCE
    && footOf(toFoot) > footOf(first) + SAME_MEDIA_TOLERANCE
  const read = runsOn ? toFoot! : first
  const analysedBox = runsOn
    ? { x: readFrom.x, y: readFrom.y, width: readFrom.width, height: 1 - readFrom.y }
    : read[0].y >= spot.box.y - 1e-6 && read[read.length - 1].y + read[read.length - 1].height <= spot.box.y + spot.box.height + 1e-6
      ? spot.box
      : media!.box
  const tallest = Math.max(...read.map((panel) => panel.height))
  const panels = read.every((panel) => panel.height >= 0.9 * tallest)
    ? read
    : [...read].sort((a, b) => b.height - a.height || a.y - b.y)
  const top = read[0]
  const bottom = read[read.length - 1]
  const box = { x: Math.min(...read.map((panel) => panel.x)), y: top.y, width: Math.max(...read.map((panel) => panel.x + panel.width)) - Math.min(...read.map((panel) => panel.x)), height: bottom.y + bottom.height - top.y }
  // The reference's scrims sit at the stack's own top and foot: rescaled from the spot to the stack.
  const scrims = (spot.scrims ?? [])
    .filter((scrim) => (scrim.side === 'top' ? Math.abs(box.y - spot.box.y) < 1e-6 : Math.abs(box.y + box.height - (spot.box.y + spot.box.height)) < 1e-6))
    .map((scrim) => ({ ...scrim, extent: Math.round(Math.min(1, scrim.extent * spot.box.height / box.height) * 1000) / 1000 }))
  return [{
    box,
    panels,
    overlayRoles: components ? photoSpotOverlayRoles(box, components) : spot.overlayRoles,
    ...(scrims.length ? { scrims } : {}),
    pixelReading: { analysedBox, runOn: 0, stackedPanels: read.length },
  }]
}

/**
 * Staging, 29 Sep — the profile's photo spots as the routed references' PIXELS show them
 * (`readReferencePhotoSpot`): run on through the photo's dark tail to where the flat panel begins,
 * never past the layout's copy (`photoSpotCopyLimits`), with the fade the pixels measured (it wins
 * over the analysis's), and what the reference sets over the longer spot read again from its analysis.
 * Review, round 1 (finding 2) — read ONCE per render, before the photo desk sizes its windows, and
 * written onto the in-memory profile: the desk measures and the painter fills the same spot. Each
 * changed spot carries `pixelReading` (what the analysis gave). A position with no image, or a spot
 * already read, is left as it is.
 */
export function withPixelReadPhotoSpots(
  profile: CarouselStyleProfile,
  images: Map<number, DecodedReference>,
  /**
   * ENG-1893 — split a reference that stacks photos full-width into one spot per photo. Off unless the
   * piece copies an example from chat (a one-off look): a brand's own set with one tall photo and a
   * sharp horizon must never be cut into panels (9 prod sets in 4 workspaces have such a spot).
   */
  options: { splitStackedPanels?: boolean } = {},
): { profile: CarouselStyleProfile; changes: Array<Record<string, unknown>> } {
  const round = (value: number) => Math.round(value * 1000) / 1000
  const changes: Array<Record<string, unknown>> = []
  const referenceSequence = profile.referenceSequence.map((entry) => {
    const image = images.get(entry.position)
    const layout = entry.layout
    if (!image || !layout?.photoSpots?.length) return entry
    const components = profile.referenceAnalysis?.slides.find((slide) => slide.position === entry.position && slide.status === 'analysed')?.components
    // ENG-1893 — one spot that stacks several photos becomes one spot whose panels are its photos, before any other reading.
    if (layout.photoSpots.length === 1 && !layout.photoSpots[0].pixelReading) {
      const stacked = options.splitStackedPanels ? stackedPhotoSpots(image, layout.photoSpots[0], components) : null
      if (stacked) {
        changes.push({ position: entry.position, spot: 0, stacked_panels: stacked[0].panels ?? [] })
        return { ...entry, layout: { ...layout, photoSpots: stacked } }
      }
    }
    let changed = false
    const photoSpots = layout.photoSpots.map((spot, index) => {
      if (spot.pixelReading) return spot
      const reading = readReferencePhotoSpot(image, spot.box, { limits: photoSpotCopyLimits(spot.box, layout, components) })
      // ENG-1358 — the photo runs on under the copy, darkened, to the slide's edge: the whole slide is
      // its spot (full-bleed, ENG-984), the tint drawn as a scrim, and no fade into a panel.
      // Only the reference's one photo spot (review): a whole-slide spot would cover any other.
      const underTint = layout.photoSpots!.length === 1 ? photoUnderTint(image, spot.box, reading) : null
      if (underTint) {
        changed = true
        changes.push({ position: entry.position, spot: index, under_tint: { from: spot.box, scrim: underTint.scrim } })
        const overlayRoles = components
          ? Array.from(new Set([...spot.overlayRoles, ...photoSpotOverlayRoles(underTint.box, components)])).slice(0, 8)
          : spot.overlayRoles
        const { fade: _fade, ...rest } = spot
        return {
          ...rest,
          box: underTint.box,
          overlayRoles,
          scrims: [...(spot.scrims ?? []).filter((scrim) => scrim.side !== underTint.scrim.side), underTint.scrim].slice(0, 2),
          pixelReading: { analysedBox: spot.box, runOn: 0, underTint: true },
        }
      }
      const ranOn = reading.runOn > 0
      // Review, round 3 — the pixels read ONE side (the spot's inner edge): their fade adds that side
      // to the analysis's, or confirms it. It never takes away a fade the analysis gave another side.
      const addsFade = Boolean(reading.fade && reading.fade !== spot.fade)
      // ENG-1822 (Metrocon) — the shape the reference cuts its photo to: an oval, an arch, rounded corners.
      const shape = spot.shape ?? readPhotoSpotShape(image, ranOn ? reading.box : spot.box)
      const shaped = shape !== 'rect' && !spot.shape
      if (shaped) {
        changed = true
        changes.push({ position: entry.position, spot: index, shape })
      }
      if (!ranOn && !addsFade) return shaped ? { ...spot, shape } : spot
      changed = true
      changes.push({
        position: entry.position,
        spot: index,
        ...(ranOn ? { run_on: round(reading.runOn), from: round(spot.box.y + spot.box.height), to: round(reading.box.y + reading.box.height), stopped_at: reading.stoppedAt } : {}),
        ...(addsFade ? { fade: { analysis: spot.fade ?? null, pixels: reading.fade } } : {}),
      })
      const overlayRoles = ranOn && components
        ? Array.from(new Set([...spot.overlayRoles, ...photoSpotOverlayRoles(reading.box, components)])).slice(0, 8)
        : spot.overlayRoles
      // Everything else the analysis gave (its fade, its scrims) rides along.
      return {
        ...spot,
        box: ranOn ? reading.box : spot.box,
        ...(shape !== 'rect' ? { shape } : {}),
        overlayRoles,
        pixelReading: {
          analysedBox: spot.box,
          runOn: round(reading.runOn),
          ...(ranOn && reading.stoppedAt ? { stoppedAt: reading.stoppedAt } : {}),
          ...(reading.fade ? { fade: reading.fade } : {}),
        },
      }
    })
    return changed ? { ...entry, layout: { ...layout, photoSpots } } : entry
  })
  return { profile: changes.length ? { ...profile, referenceSequence } : profile, changes }
}

/** Downloading one routed reference for its pixel reading gets at most this long. */
export const PHOTO_SPOT_READING_TIMEOUT_MS = 8_000
/** A reference is read at most this wide: the reading is in shares of the slide, so detail past it buys nothing. */
export const PHOTO_SPOT_READING_WIDTH = 1080

/**
 * A reference's bytes decoded for the pixel reading (review, round 2): oriented and brought down to at
 * most `PHOTO_SPOT_READING_WIDTH` wide before any raw buffer exists (sharp shrinks a JPEG on load), so a
 * 6000x7500 upload is never ~135 MB of raw pixels. Null when unreadable.
 */
export async function decodeReferenceForReading(bytes: Buffer): Promise<DecodedReference | null> {
  // Review, round 3 — always three sRGB channels: the reading and its medians index R, G, B per pixel,
  // and a greyscale JPEG decodes to one.
  const decoded = await sharp(bytes)
    .rotate()
    .resize({ width: PHOTO_SPOT_READING_WIDTH, withoutEnlargement: true })
    .removeAlpha()
    .toColourspace('srgb')
    .raw()
    .toBuffer({ resolveWithObject: true })
    .catch(() => null)
  if (!decoded || decoded.info.channels !== 3) return null
  return { data: decoded.data, width: decoded.info.width, height: decoded.info.height, channels: 3 }
}

/**
 * The routed STYLE references with a photo spot, read (`withPixelReadPhotoSpots`) — the context load
 * calls this before the photo desk sizes its windows. Routing is the raw painter's
 * (`buildRawCarouselReferenceManifests`, as `photoWindowSizes` routes). Each reference's bytes come
 * from the render's warm-up when it has them ready (review, round 2), else they are downloaded; either
 * way they are read downscaled (`decodeReferenceForReading`). A reference that cannot be had in time
 * keeps its analysed spots, for the desk and the painter alike. Never throws.
 */
export async function readRoutedPhotoSpots(params: {
  input: CarouselRenderInput
  styleUrls: string[]
  timeoutMs?: number
  /** The render's reference warm-up (`createReferencePrewarm`): its prepared bytes are reused. */
  prewarm?: ReferencePrewarm
  /** ENG-1893 — split stacked photos into panels (a look copied from an example in chat only). */
  splitStackedPanels?: boolean
}): Promise<{ profile: CarouselStyleProfile | undefined; record?: Record<string, unknown> }> {
  const profile = params.input.styleProfile
  if (!profile || !carouselSetHasPhotoSpot(profile) || params.styleUrls.length === 0) return { profile }
  const manifests = buildRawCarouselReferenceManifests({ input: params.input, styleReferences: params.styleUrls.map((url) => ({ url })) })
  const positions = Array.from(new Set(manifests.flatMap((manifest) => manifest.entries
    .filter((entry) => entry.role === 'style' && entry.position !== undefined && referencePhotoSpots(profile, entry.position).length > 0)
    .map((entry) => entry.position!))))
  const images = new Map<number, DecodedReference>()
  const sources = new Map<number, 'prewarm' | 'download'>()
  await Promise.all(positions.map(async (position) => {
    const url = params.styleUrls[position - 1]
    if (!url) return
    // Review, round 3 — the warm-up settles only after its face scan AND description: its bytes race a
    // download started at once, and whichever arrives first is read. Nothing waits on one, then the other.
    const warmed = params.prewarm?.take(url, 'style', true)
    const got = await withTimeout(firstBytes<{ base64: string; from: 'prewarm' | 'download' }>([
      ...(warmed ? [warmed.then((prepared) => (prepared?.image?.base64 ? { base64: prepared.image.base64, from: 'prewarm' as const } : null))] : []),
      downloadStoredImageAsBase64(url).then((downloaded) => (downloaded?.base64 ? { base64: downloaded.base64, from: 'download' as const } : null)),
    ]), params.timeoutMs ?? PHOTO_SPOT_READING_TIMEOUT_MS)
    const base64 = got?.base64
    if (got) sources.set(position, got.from)
    const decoded = base64 ? await decodeReferenceForReading(Buffer.from(base64, 'base64')) : null
    if (decoded) images.set(position, decoded)
  }))
  const read = withPixelReadPhotoSpots(profile, images, { splitStackedPanels: params.splitStackedPanels === true })
  return {
    profile: read.profile,
    record: {
      read: positions.filter((position) => images.has(position)),
      unread: positions.filter((position) => !images.has(position)),
      from: Object.fromEntries([...sources].map(([position, source]) => [String(position), source])),
      ...(read.changes.length ? { changes: read.changes } : {}),
    },
  }
}

/**
 * The pre-keyed STYLE reference for one window slide: its photo spot(s) filled with the key, served
 * to the painter with the ORIGINAL reference's description (the style is the same; the window
 * block explains the key) and its face masking already applied. Null when the reference could not
 * be read. The plan's spots were read off the reference's pixels once, before the desk sized them
 * (`readRoutedPhotoSpots`): both keys' preparations key the same spots, with nothing decoded again.
 */
export async function preparePhotoWindow(params: {
  slidePosition: number
  manifest: CarouselReferenceManifest
  plan: PhotoSlidePlan
  reference: DescribedStyleReference | undefined
  /** Force a key (the repaint uses the other one). Absent: chosen against the description palette. */
  key?: PhotoWindowKey
  /**
   * The slide's first preparation (the repaint's other key): its key choice is reused, so the
   * reference is not scanned again for its palette (review, round 1).
   */
  first?: Pick<PreparedPhotoWindow, 'key' | 'keySource' | 'keyDistances'>
}): Promise<PreparedPhotoWindow | null> {
  const { reference, plan } = params
  if (!reference?.image || reference.faceScanFailed || !plan.spots?.length || !plan.styleUrl) return null
  const referenceBytes = Buffer.from(reference.image.base64, 'base64')
  const byDescription = reference.palette.length > 0
  const choice = params.first
    ? { key: params.first.key, distances: params.first.keyDistances }
    : choosePhotoWindowKey(byDescription ? reference.palette : await pixelPalette(referenceBytes))
  const keySource = params.first?.keySource ?? (byDescription ? 'style_description' as const : 'reference_pixels' as const)
  const key = params.key ?? choice.key
  const keyed = await prekeyReference(referenceBytes, plan.spots.map((spot) => ({ ...spot.box, ...(spot.shape ? { shape: spot.shape } : {}) })), key)
  const prekeyedUrl = `${PREKEYED_WINDOW_URL_PREFIX}slide-${params.slidePosition}-${key}.png`
  const style = styleEntry(params.manifest)
  const prepared: PreparedReference = {
    image: { base64: keyed.toString('base64'), mimeType: 'image/png' },
    trace: {
      index: 0,
      label: 'style',
      host: 'photo-window.invalid',
      status: 'loaded',
      ...(reference.facesDetected !== undefined ? { facesDetected: reference.facesDetected } : {}),
      ...(reference.facesMasked !== undefined ? { facesMasked: reference.facesMasked } : {}),
      ...(reference.faceScanFailed ? { faceScanFailed: true as const } : {}),
      styleDescribed: Boolean(reference.summary),
    },
    ...(reference.summary ? { styleSummary: reference.summary } : {}),
  }
  const manifest: CarouselReferenceManifest = {
    ...params.manifest,
    entries: params.manifest.entries
      .filter((entry) => entry.role !== 'content')
      .map((entry) => (entry === style ? { ...entry, url: prekeyedUrl } : entry)),
  }
  return {
    key,
    keySource,
    keyDistances: choice.distances,
    prekeyedUrl,
    prepared,
    manifest,
  }
}

/**
 * ENG-916 — which condition left a window slide with no pre-keyed reference. Production (30 Sep, 4 of
 * 8 window slides) recorded only `window_reference_unreadable`, which named none of them.
 */
export type PhotoWindowUnpreparedReason =
  | 'describe_timeout'
  | 'face_scan_failed'
  | 'no_spots'
  | 'no_style_reference'
  | 'no_photo_bytes'
  | 'prepare_failed'

export function photoWindowUnpreparedReason(params: {
  plan: Pick<PhotoSlidePlan, 'spots' | 'styleUrl'>
  reference: DescribedStyleReference | undefined
  /** The window reference was prepared (the photo's bytes are what is missing). */
  prepared: boolean
  photo: boolean
}): PhotoWindowUnpreparedReason {
  if (params.prepared && !params.photo) return 'no_photo_bytes'
  if (!params.plan.styleUrl) return 'no_style_reference'
  if (!params.plan.spots?.length) return 'no_spots'
  if (params.reference?.faceScanFailed) return 'face_scan_failed'
  // `describePhotoSpotReferences` answers an unreadable reference with no image: in production the
  // references prewarm took 101 s for six, so the 25 s wait ran out.
  if (!params.reference?.image) return 'describe_timeout'
  return 'prepare_failed'
}

/**
 * ENG-916 — the conditions one more preparation can cure: a slow or failed read of the reference (the
 * slide's own attempt, as #1260's shared-drop retry). The rest are facts of the slide and never change.
 */
export function isRetryablePhotoWindowReason(reason: PhotoWindowUnpreparedReason): boolean {
  return reason === 'describe_timeout' || reason === 'face_scan_failed' || reason === 'prepare_failed'
}

/**
 * ENG-916 — the painter's rules for a slide whose photo is pasted into its spot with no key window: the
 * spot left as one plain panel, the copy set outside it, said again after the STYLE description.
 */
export function photoSpotPromptRules(params: {
  spots: CarouselPhotoSpot[]
  slide: { width: number; height: number }
  cropPx: number
}): CarouselPhotoPromptRules {
  const canvas = { width: params.slide.width, height: params.slide.height + 2 * params.cropPx }
  return {
    picture: buildPhotoSpotBlock({ boxes: params.spots.map((spot) => providerWindowBox(spot.box, params.slide, params.cropPx)), canvas }),
    output: PHOTO_SPOT_OUTPUT_RULE,
    closingNote: PHOTO_SPOT_CLOSING_NOTE,
  }
}

/** The render's prewarm, plus the pre-keyed references it serves by their synthetic URLs. */
export function photoWindowPrewarm(
  base: ReferencePrewarm | undefined,
  windows: () => Iterable<PreparedPhotoWindow>,
  /** ENG-2244 — the render's loaded references, for the prewarm made here when there is no base. */
  cache?: ReferenceLoadCache,
): ReferencePrewarm {
  const fallback = base ?? createReferencePrewarm(cache ? { cache } : {})
  return {
    warm: (urls, label, options) => fallback.warm(urls, label, options),
    take: (url, label, describeStyle) => {
      for (const window of windows()) {
        if (window.prekeyedUrl === url) return Promise.resolve(window.prepared)
      }
      return fallback.take(url, label, describeStyle)
    },
    snapshot: () => fallback.snapshot(),
    // ENG-2244 — a pre-keyed window's synthetic link is never fetched by the reduced retry.
    servesOnly: (url) => {
      for (const window of windows()) {
        if (window.prekeyedUrl === url) return true
      }
      return fallback.servesOnly?.(url) === true
    },
    // ENG-2244 — the render's loaded references, shared with the base prewarm.
    ...(fallback.cache ? { cache: fallback.cache } : {}),
  }
}

/** The window slide's prompt rules on one model's canvas (`cropPx` rows are trimmed top and bottom). */
export function photoWindowPromptRules(params: {
  spots: CarouselPhotoSpot[]
  key: PhotoWindowKey
  prekeyed: boolean
  extraSpots?: boolean
  slide: { width: number; height: number }
  cropPx: number
  /**
   * ENG-891 — the STYLE reference's measured type sizes (`referenceTypeSizes`): the prompt builder
   * states them (its TYPE SIZE line); here they only decide what the repaint line may refer to.
   */
  typeSizes?: CarouselReferenceTypeSizes
  /**
   * ENG-891 — set on the one repaint after the first paint's window came out short: where that
   * window ran, on the painter's canvas, and which edge fell short.
   */
  short?: PhotoWindowShortPaint
}): CarouselPhotoPromptRules {
  const canvas = { width: params.slide.width, height: params.slide.height + 2 * params.cropPx }
  // A gradient STYLE lays over its photo is drawn in software after compositing (the window is one
  // flat colour): it is not among what the painter paints over the window (review, 1 Oct).
  const overlayRoles = Array.from(new Set(params.spots.flatMap((spot) => spot.overlayRoles))).filter((role) => !isGradientRole(role))
  const boxes = params.spots.map((spot) => providerWindowBox(spot.box, params.slide, params.cropPx))
  const block = buildPhotoWindowBlock({
    boxes,
    // ENG-1822 — each window in the shape the reference cuts its photo to.
    shapes: params.spots.map((spot) => spot.shape ?? 'rect'),
    canvas,
    key: params.key,
    prekeyed: params.prekeyed,
    overlayRoles,
    ...(params.extraSpots ? { extraSpots: true } : {}),
  })
  const target = boxes[0]
  return {
    picture: [
      block,
      ...(params.short && target ? [photoWindowShortRule(params.short, target, params.typeSizes)] : []),
    ].join('\n'),
    output: boxes.length > 1 ? PHOTO_WINDOWS_OUTPUT_RULE : PHOTO_WINDOW_OUTPUT_RULE,
    window: true,
  }
}

/** Where a short window ran on the painter's canvas, and which of its edges fell short. */
export interface PhotoWindowShortPaint {
  paintedY0: number
  paintedY1: number
  edge: PhotoWindowShortEdge
}

/**
 * The height repaint's line: the edge that fell short, said as it was, and only what is true of this
 * slide — the headline over the window's foot only where STYLE sets it there, the TYPE SIZE line only
 * where one was given (review, round 1, finding 3).
 */
function photoWindowShortRule(short: PhotoWindowShortPaint, target: PixelBox, sizes: CarouselReferenceTypeSizes | undefined): string {
  const ran = short.edge === 'top'
    ? `it started at y ${short.paintedY0} px`
    : short.edge === 'bottom'
      ? `it stopped at y ${short.paintedY1} px`
      : `it ran only from y ${short.paintedY0} to y ${short.paintedY1} px`
  const over = sizes?.headline?.overPicture
  const where = over === 'foot'
    ? 'the headline over the window\'s foot and the body below it, as STYLE sets them'
    : over === 'within'
      ? 'the headline over the window where STYLE sets it, and the rest of the copy where STYLE places it'
      : 'the copy in the space STYLE gives it outside the window'
  const size = sizes ? ', at the sizes in the TYPE SIZE line' : ''
  return `- WINDOW HEIGHT — YOUR LAST PAINT LEFT THE WINDOW SHORT: ${ran}; this slide's window runs from y ${target.y0} to y ${target.y1} px. Paint it that full height. Fit ${where}${size}: set the type smaller, never the window shorter.`
}

/**
 * The artwork slide's picture rule; with the slide's figure ban (ENG-889), no people at all. The same
 * on every deck, photo ask or not, and said again after the STYLE description (`closingNote`), whose
 * treatment line otherwise has the last word (staging, 29 Sep).
 *
 * ENG-1358 — `register: 'photographic'` (every deck but "illustrations only" / "no illustrations"):
 * the desk's no-photo slide is a photo-style picture of the real thing it names (ENG-2233), with no people or invented writing.
 * Absent, the illustrated artwork rules, word for word.
 */
export function photoArtworkPromptRules(options: {
  figureBan?: boolean
  register?: NoPhotoPictureRegister
  /** ENG-2231 — the real people the picture shows as a likeness: the desk's no-photo rule names them instead. */
  likenessNames?: readonly string[]
} = {}): CarouselPhotoPromptRules {
  const likeness = (options.likenessNames ?? []).filter(Boolean)
  if (likeness.length > 0) {
    // ENG-2231 — the likeness rule, said again last (the desk's own closing notes say no people).
    return {
      picture: noContentPictureRule({ register: options.register, likenessNames: likeness }),
      closingNote: personLikenessClosingNote(likeness, options.register === 'photographic' ? 'photo_real' : 'drawn', false),
    }
  }
  if (options.register === 'photographic') {
    return {
      picture: `${noContentPictureRule({ register: 'photographic' })}\n${PHOTO_DESK_PHOTOGRAPHIC_RULE}`,
      closingNote: PHOTO_DESK_PHOTOGRAPHIC_CLOSING_NOTE,
    }
  }
  return {
    picture: `${noContentPictureRule({ figureBan: options.figureBan })}\n${PHOTO_DESK_ARTWORK_RULE}`,
    closingNote: PHOTO_DESK_ARTWORK_CLOSING_NOTE,
  }
}

/**
 * ENG-1358 — the picture rules of the FIRST repaint of a photographic slide whose paint showed people,
 * signs or a real-looking place: the photographic rules, then one photographed object, last.
 */
export function photographicRepaintPromptRules(): CarouselPhotoPromptRules {
  const photographic = photoArtworkPromptRules({ register: 'photographic' })
  return { picture: `${photographic.picture}\n${PHOTOGRAPHIC_REPAINT_RULE}`, closingNote: PHOTOGRAPHIC_REPAINT_CLOSING_NOTE }
}

/**
 * ENG-985 — the picture rules of the ONE repaint of a slide whose paint read as a photograph of
 * people or real-world signs: the artwork rules, then the illustrated rule, which has the last word.
 * ENG-1358 — always the illustrated artwork rules, whatever the deck's register: on a photographic
 * slide this is the SECOND repaint's flat icon (`simplified`).
 */
export function photorealRepaintPromptRules(options: { figureBan?: boolean; simplified?: boolean } = {}): CarouselPhotoPromptRules {
  const artwork = photoArtworkPromptRules({ figureBan: options.figureBan })
  // ENG-1132 — the second repaint keeps the illustrated rule and adds the one-object rule, last.
  return options.simplified
    ? { picture: `${artwork.picture}\n${PHOTOREAL_REPAINT_RULE}\n${SIMPLIFIED_REPAINT_RULE}`, closingNote: SIMPLIFIED_REPAINT_CLOSING_NOTE }
    : { picture: `${artwork.picture}\n${PHOTOREAL_REPAINT_RULE}`, closingNote: PHOTOREAL_REPAINT_CLOSING_NOTE }
}

export interface PhotoWindowCheck {
  key: PhotoWindowKey
  prekeyed: boolean
  requested: PixelBox[]
  det: PhotoWindowDetection
  gate: { usable: boolean; reasons: PhotoWindowGateReason[] }
}

/** ENG-2239 — a moved window must still hold this share of the photo spot it was asked for... */
export const PHOTO_WINDOW_MOVED_MIN_SHARE = 0.4
/** ...and this share of the slide, so a sliver never carries the photo. */
export const PHOTO_WINDOW_MOVED_MIN_SLIDE_SHARE = 0.12

/**
 * ENG-2239 — a window that failed the gate ONLY for where it is: one requested spot, the window found, solid, with no
 * stray key or leak, and big enough to carry the photo. The painter laid the slide out differently from the style
 * set and left a clean space for the photo somewhere else (staging, 21 Nov: Design 5 put it under the copy instead of
 * over it, Design 13 shifted it). Such a window takes the photo where it is, rather than the slide falling back to the
 * template. The window holds only key pixels, so the photo cannot cover the copy. PURE.
 */
export function photoWindowMovedUsable(check: PhotoWindowCheck): boolean {
  if (check.requested.length !== 1 || check.det.windows.length !== 1) return false
  if (check.gate.reasons.length !== 1 || check.gate.reasons[0] !== 'window_misplaced') return false
  const window = check.det.windows[0]
  const box = window.matteBox ?? window.bbox
  if (!window.detected || !box) return false
  const area = (box.x1 - box.x0) * (box.y1 - box.y0)
  const req = check.requested[0]
  const requestedArea = Math.max(1, (req.x1 - req.x0) * (req.y1 - req.y0))
  return area >= PHOTO_WINDOW_MOVED_MIN_SHARE * requestedArea
    && area >= PHOTO_WINDOW_MOVED_MIN_SLIDE_SHARE * check.det.width * check.det.height
}

/** Find the window(s) on a normalized 1080x1350 painted slide and run the gate. */
export async function checkPhotoWindow(params: {
  png: Buffer
  spots: CarouselPhotoSpot[]
  key: PhotoWindowKey
  prekeyed: boolean
  cropPx: number
  offsetPx: number
}): Promise<PhotoWindowCheck> {
  const { data, info } = await sharp(params.png).removeAlpha().raw().toBuffer({ resolveWithObject: true })
  const slide = { width: info.width, height: info.height }
  const requested = params.spots.map((spot) => slideWindowBox(providerWindowBox(spot.box, slide, params.cropPx), slide, params.offsetPx))
  // ENG-1822 — an oval or arch window fills less of its box than a rectangle: the solid-fill floor is its
  // shape's, and it never runs on over panel rows.
  const shapes = params.spots.map((spot) => spot.shape)
  const det = detectPhotoWindows(data, info.width, info.height, params.key, requested, shapes)
  return { key: params.key, prekeyed: params.prekeyed, requested, det, gate: photoWindowGate(det, { prekeyed: params.prekeyed, shapes }) }
}

/**
 * ENG-891 (staging run 51373c39) — below this share of the requested height a window that passed the
 * gate is SHORT: Design 3's windows came out 610–714 px of 870–908 asked for (IoU 0.70–0.79, over the
 * gate's 0.6), the photo band cut to half the slide by oversized copy.
 */
export const PHOTO_WINDOW_SHORT_SHARE = 0.85

/** Which edge of a short window fell short of the requested box. */
export type PhotoWindowShortEdge = 'top' | 'bottom' | 'both'

export interface PhotoWindowReach {
  /** The window as detected (after the run-on), and as asked for, in slide pixels. */
  measuredPx: number
  targetPx: number
  /** Share of the requested rows the window covers (never above 1): what "short" is measured on. */
  coverage: number
  /** The window's height over the requested height (above 1 when it overshoots). */
  heightRatio: number
  short: boolean
  /** Where the detected window runs on the slide, and the edge(s) that fell short. */
  measuredY0: number
  measuredY1: number
  edge?: PhotoWindowShortEdge
}

/** How two usable windows compare (`preferPaint`): short or not, then the score (higher is better). */
export interface PhotoWindowFit {
  short: boolean
  score: number
}

/**
 * Review, round 2 — a window scored on the SAME measure "short" is judged on: the rows asked for it
 * covers, less any overshoot past the height asked for (a window running on into the copy is no better
 * fit for being tall). Review, round 3 — a fit whose score falls under the short gate counts as short
 * for this comparison: otherwise a window running 1.5× its height into the copy (coverage 1.0, score
 * 0.5) would beat a near miss (0.84) for being "not short", and ship with no flag.
 */
export function photoWindowFit(reach: PhotoWindowReach): PhotoWindowFit {
  const score = Math.round((reach.coverage - Math.max(0, reach.heightRatio - 1)) * 1000) / 1000
  return { short: reach.short || score < PHOTO_WINDOW_SHORT_SHARE, score }
}

/**
 * How far the first window reaches toward its requested box, top AND bottom edge (review, round 1,
 * finding 9: a window that starts late is as short as one that stops early). Null with no window.
 */
export function photoWindowReach(check: PhotoWindowCheck): PhotoWindowReach | null {
  const window = check.det.windows[0]
  const requested = check.requested[0]
  if (!window?.detected || !window.matteBox || !requested) return null
  const targetPx = requested.y1 - requested.y0
  if (targetPx <= 0) return null
  const { y0, y1 } = window.matteBox
  const measuredPx = y1 - y0
  const coveredPx = Math.max(0, Math.min(y1, requested.y1) - Math.max(y0, requested.y0))
  const round = (value: number) => Math.round(value * 1000) / 1000
  const coverage = round(coveredPx / targetPx)
  const short = coverage < PHOTO_WINDOW_SHORT_SHARE
  // An edge falls short when it misses the requested edge by more than 2% of the target (8 px at least).
  const slack = Math.max(8, targetPx * 0.02)
  const topShort = y0 - requested.y0 > slack
  const bottomShort = requested.y1 - y1 > slack
  const edge: PhotoWindowShortEdge | undefined = topShort && bottomShort ? 'both' : topShort ? 'top' : bottomShort ? 'bottom' : undefined
  return {
    measuredPx,
    targetPx,
    coverage,
    heightRatio: round(measuredPx / targetPx),
    short,
    measuredY0: y0,
    measuredY1: y1,
    ...(short ? { edge: edge ?? 'bottom' } : {}),
  }
}

/**
 * The set's photo treatment for this window, from the STYLE reference's photo spot (Andre, 29 Sep:
 * "e.g. black-and-white for Archive Editorial"). A black-and-white spot and a strong cool duotone
 * are applied; a warm "duotone" is not: a sunset or a desert photo reads as one hue band, and
 * sepia-toning every photo was the Full-Bleed Hero complaint (audit n=32).
 */
export async function photoWindowTreatment(reference: DescribedStyleReference | undefined, spot: CarouselPhotoSpot): Promise<{ treatment: CarouselPhotoTreatment | null; applied: boolean; reason?: string }> {
  if (!reference?.image) return { treatment: null, applied: false, reason: 'reference_unreadable' }
  // Measured on the spot the analysis gave: a pixel-lengthened one takes in the photo's dark tail,
  // which is no treatment.
  const treatment = await measurePhotoTreatment(Buffer.from(reference.image.base64, 'base64'), spot.pixelReading?.analysedBox ?? spot.box, { monochrome: true }).catch(() => null)
  if (!treatment || treatment.type === 'none') return { treatment, applied: false }
  if (treatment.type === 'monochrome') return treatment.confidence >= 0.25 ? { treatment, applied: true } : { treatment, applied: false, reason: 'monochrome_low_confidence' }
  const warm = treatment.hue >= 15 && treatment.hue <= 65
  if (warm) return { treatment, applied: false, reason: 'warm_tone_not_a_treatment' }
  return treatment.confidence >= 0.9 ? { treatment, applied: true } : { treatment, applied: false, reason: 'duotone_low_confidence' }
}

export interface PhotoWindowFinish {
  png: Buffer
  record: Record<string, unknown>
}

/** ENG-1822 — a photo's word counts as prominent text when its letters are at least this share of the photo's height. */
export const PHOTO_TEXT_MIN_HEIGHT_SHARE = 0.035
const PHOTO_TEXT_MIN_CONFIDENCE = 60

/**
 * ENG-1822 (Aurum "47 IPOs", 2 Nov: the crop cut a listing banner's words) — the photo's ONE most
 * prominent line of text (a banner, a sign, a screen's title), normalised to the photo as it stands
 * upright, read by the render's OCR (no paid call) at 1,000 px. A line of two prominent words at least;
 * two unrelated words at opposite edges (a logo and a ticker) are never one line (review). Small
 * incidental text never steers the crop. Never throws: no OCR or a failed read is no text.
 */
export async function readPhotoText(photo: Buffer, ocr: CarouselOcrWorker | null): Promise<NormalizedBox[]> {
  if (!ocr) return []
  try {
    const upright = await sharp(photo).rotate().resize({ width: 1000, height: 1000, fit: 'inside', withoutEnlargement: true }).png().toBuffer()
    const { width = 0, height = 0 } = await sharp(upright).metadata()
    if (!width || !height) return []
    const result = await ocr.recognize(upright, {}, { blocks: true })
    let best: { box: NormalizedBox; area: number } | null = null
    for (const block of result.data.blocks ?? []) {
      for (const paragraph of block.paragraphs) {
        for (const line of paragraph.lines) {
          const words = (line.words ?? []).filter((word) => word.confidence >= PHOTO_TEXT_MIN_CONFIDENCE
            && word.text.replace(/[^\p{L}\p{N}]/gu, '').length >= 2
            && (word.bbox.y1 - word.bbox.y0) / height >= PHOTO_TEXT_MIN_HEIGHT_SHARE)
          if (words.length < 2) continue
          const x0 = Math.min(...words.map((w) => w.bbox.x0)), x1 = Math.max(...words.map((w) => w.bbox.x1))
          const y0 = Math.min(...words.map((w) => w.bbox.y0)), y1 = Math.max(...words.map((w) => w.bbox.y1))
          const area = (x1 - x0) * (y1 - y0)
          if (!best || area > best.area) best = { box: { x: x0 / width, y: y0 / height, width: (x1 - x0) / width, height: (y1 - y0) / height }, area }
        }
      }
    }
    return best ? [best.box] : []
  } catch {
    return []
  }
}

/** Composite the approved photo into the detected window(s) of a paint that passed the gate. */
export async function compositeApprovedPhoto(params: {
  png: Buffer
  check: PhotoWindowCheck
  photo: Buffer
  /** ENG-1822 — the photo's prominent text (`readPhotoText`), kept whole by the crop. */
  photoText?: NormalizedBox[]
  /**
   * ENG-1893 — the photos for windows 2..n, each with its own text. Fewer than the windows: they go
   * round again from the main photo (`photosPerWindow`; none: the main photo in every window).
   */
  morePhotos?: Array<{ photo: Buffer; photoText?: NormalizedBox[] }>
  spots: CarouselPhotoSpot[]
  treatment: { treatment: CarouselPhotoTreatment | null; applied: boolean; reason?: string }
}): Promise<PhotoWindowFinish> {
  const { data } = await sharp(params.png).removeAlpha().raw().toBuffer({ resolveWithObject: true })
  // ENG-1893 — a stacked picture is built at the window the painter LEFT (review: built at the asked
  // size and cover-cut into a shorter window, an end panel was cut away), else at the asked box.
  const windowBoxes = params.check.det.windows.map((window, index) => (window.detected && window.matteBox ? window.matteBox : params.check.requested[index]))
  const all = await photosForWindows([{ photo: params.photo, photoText: params.photoText }, ...(params.morePhotos ?? [])], params.spots, windowBoxes)
  const treated = await Promise.all(all.map(({ photo }) => (params.treatment.applied && params.treatment.treatment
    ? applyPhotoTreatment(photo, params.treatment.treatment).catch(() => photo)
    : Promise.resolve(photo))))
  const composite = await compositePhotoWindows({
    painted: data,
    det: params.check.det,
    photos: treated,
    ...(all.some((entry) => entry.photoText?.length) ? { photoText: all.map((entry) => entry.photoText) } : {}),
    fades: params.spots.map(photoSpotFades),
    // Review, round 3 — a scrim's extent is a share of the ANALYSED spot: drawn over that height in
    // the slide's pixels, never over a share of the taller window a run-on or the painter made.
    scrims: params.spots.map((spot) => (spot.scrims ?? []).map((scrim) => ({
      ...scrim,
      bandPx: Math.round(scrim.extent * (spot.pixelReading?.analysedBox ?? spot.box).height * params.check.det.height),
    }))),
    // ENG-1358 — a full-bleed spot's photo runs under the style's tint: a fade the painter drew there is its backdrop.
    underTint: params.spots.map((spot) => isFullBleedSpot(spot.box)),
  })
  return {
    png: composite.png,
    record: {
      photo_pixels_untouched: composite.photoPixelsUntouched,
      untouched_pct: Math.round(composite.untouchedPct * 10) / 10,
      residual_key_px: composite.residualKeyPx,
      residual_tint_px: composite.residualTintPx,
      code_fade: composite.codeFade,
      code_scrim: composite.codeScrim,
      ...(composite.painterFadeReplaced.some(Boolean) ? { painter_fade_replaced: composite.painterFadeReplaced } : {}),
      placed_boxes: composite.placedBoxes,
      edits: [
        ...composite.edits.flat(),
        ...(params.treatment.applied && params.treatment.treatment ? [`photo_treatment:${params.treatment.treatment.type}`] : []),
      ],
      photo_treatment: params.treatment.treatment
        ? { type: params.treatment.treatment.type, applied: params.treatment.applied, ...(params.treatment.reason ? { reason: params.treatment.reason } : {}) }
        : null,
    },
  }
}

/**
 * ENG-983 — the cover as slides 2..n see it in their DECK ANCHOR: the composite with its real photo
 * blurred past recognition in every box it was placed in. The anchor gives type, palette and layout
 * rhythm; a sharp photo in it was copied onto a slide with no photo of its own (prod 9edd3170 slide 2
 * repainted the cover's street, its billboard and the same cars, although the anchor rule says "take
 * nothing else from it"). The blur keeps the window's tones, so the anchor still shows a picture
 * there and never a key-coloured hole or an empty panel. The sharp cover is what ships.
 */
export async function anchorWithoutPlacedPhoto(finish: PhotoWindowFinish): Promise<Buffer> {
  // A window the composite could not place records a null box: nothing of the photo is there.
  const boxes = (Array.isArray(finish.record.placed_boxes) ? finish.record.placed_boxes as Array<PixelBox | null> : [])
    .filter((box): box is PixelBox => box != null)
  if (boxes.length === 0) return finish.png
  const meta = await sharp(finish.png).metadata()
  const width = meta.width ?? 0
  const height = meta.height ?? 0
  const regions = (await Promise.all(boxes.map(async (box) => {
    const left = Math.max(0, Math.floor(box.x0))
    const top = Math.max(0, Math.floor(box.y0))
    const regionWidth = Math.min(width, Math.ceil(box.x1)) - left
    const regionHeight = Math.min(height, Math.ceil(box.y1)) - top
    if (regionWidth < 2 || regionHeight < 2) return null
    // Shrunk to a few dozen pixels and blown back up: tones and light survive, no object does.
    const small = await sharp(finish.png)
      .extract({ left, top, width: regionWidth, height: regionHeight })
      .resize(Math.max(1, Math.round(regionWidth / 40)), Math.max(1, Math.round(regionHeight / 40)), { fit: 'fill' })
      .toBuffer()
    const input = await sharp(small).resize(regionWidth, regionHeight, { fit: 'fill', kernel: 'cubic' }).blur(8).png().toBuffer()
    return { input, left, top }
  }))).filter((region): region is { input: Buffer; left: number; top: number } => region !== null)
  if (regions.length === 0) return finish.png
  return sharp(finish.png).composite(regions).png().toBuffer()
}

/** The hard composite (fallback step 2) on a paint whose window failed the gate. */
export async function hardCompositeApprovedPhoto(params: {
  png: Buffer
  check: PhotoWindowCheck
  /** ENG-1822 — the spot's shape, so the paste is cut to it (absent: a rectangle). */
  shape?: PhotoSpotShape
  /** ENG-1893 — each window's shape (absent: `shape` for the first, a rectangle for the rest). */
  shapes?: Array<PhotoSpotShape | undefined>
  photoText?: NormalizedBox[]
  photo: Buffer
  /** ENG-1893 — the photos for windows 2..n (`photosPerWindow`; none: the main photo in each). */
  morePhotos?: Array<{ photo: Buffer; photoText?: NormalizedBox[] }>
  /** ENG-1893 — the windows' spots: a stacked one takes its panels' photos as one picture. */
  spots?: CarouselPhotoSpot[]
  textBoxes: Array<{ x: number; y: number; width: number; height: number }>
  treatment: { treatment: CarouselPhotoTreatment | null; applied: boolean }
  /** OCR did not run on the paint: with no word boxes the paste could cover the copy unseen. */
  ocrUnavailable?: boolean
}): Promise<PhotoWindowFinish | { refused: string }> {
  if (params.ocrUnavailable) return { refused: 'ocr_unavailable' }
  const decoded = await sharp(params.png).removeAlpha().raw().toBuffer({ resolveWithObject: true })
  const { info } = decoded
  const boxes = params.check.requested
  if (!boxes[0]) return { refused: 'empty_box' }
  const all = await photosForWindows([{ photo: params.photo, photoText: params.photoText }, ...(params.morePhotos ?? [])], params.spots ?? [], boxes)
  const treat = (photo: Buffer) => (params.treatment.applied && params.treatment.treatment
    ? applyPhotoTreatment(photo, params.treatment.treatment).catch(() => photo)
    : Promise.resolve(photo))
  // ENG-1893 — every window is pasted (a key window left unpasted would show its key), all in one
  // composite; each paste's key check leaves out the other windows. Any one refused refuses all.
  const layers: sharp.OverlayOptions[] = []
  const edits: string[] = []
  for (const [index, box] of boxes.entries()) {
    const entry = all[index]
    const shape = params.shapes?.[index] ?? (index === 0 ? params.shape : undefined)
    const result = await hardCompositeLayer({
      painted: decoded.data,
      width: info.width,
      height: info.height,
      box,
      photo: await treat(entry.photo),
      key: params.check.key,
      textBoxes: params.textBoxes,
      ...(boxes.length > 1 ? { alsoPasted: boxes.filter((_, other) => other !== index) } : {}),
      ...(shape ? { shape } : {}),
      ...(entry.photoText?.length ? { photoText: entry.photoText } : {}),
    })
    if ('refused' in result) return { refused: result.refused }
    layers.push(result.layer)
    edits.push(...result.edits)
  }
  const png = await sharp(decoded.data, { raw: { width: info.width, height: info.height, channels: 3 } }).composite(layers).png().toBuffer()
  return {
    png,
    record: {
      placed_boxes: boxes,
      edits: [...edits, ...(params.treatment.applied && params.treatment.treatment ? [`photo_treatment:${params.treatment.treatment.type}`] : [])],
    },
  }
}

/**
 * ENG-984 — a full-bleed spot whose window failed the gate (`isFullBleedSpot`): the untouched photo
 * across the whole requested spot, the paint's copy and logo lifted back on top, a copy gradient
 * where the words would not read (`fullBleedCompositePhoto`). The caller re-reads the words.
 */
export async function fullBleedCompositeApprovedPhoto(params: {
  png: Buffer
  check: PhotoWindowCheck
  photo: Buffer
  /**
   * ENG-1893 (staging bde2bc7a, 5 Nov: the full-bleed stack cut Kenn Ricci's head off at the mouth) —
   * the photo's text and people, which each panel's crop keeps whole, as the other pastes do.
   */
  photoText?: NormalizedBox[]
  /** ENG-1893 — a stacked spot's further photos, one per panel after the first. */
  morePhotos?: Array<{ photo: Buffer; photoText?: NormalizedBox[] }>
  spots: CarouselPhotoSpot[]
  textBoxes: Array<{ x: number; y: number; width: number; height: number }>
  /** The painted logo's area on the delivered slide: lifted with the copy. */
  markBoxes?: PixelBox[]
  treatment: { treatment: CarouselPhotoTreatment | null; applied: boolean }
  /** No OCR: the copy could not be found, so it could not be kept. */
  ocrUnavailable?: boolean
}): Promise<PhotoWindowFinish | { refused: string; detail?: Record<string, unknown> }> {
  if (params.ocrUnavailable) return { refused: 'ocr_unavailable' }
  const box = params.check.requested[0]
  const spot = params.spots[0]
  if (!box || !spot) return { refused: 'empty_box' }
  const { data, info } = await sharp(params.png).removeAlpha().raw().toBuffer({ resolveWithObject: true })
  // ENG-1893 — a stacked spot's photos, as the one picture the stack shows.
  const [placed] = await photosForWindows([{ photo: params.photo, photoText: params.photoText }, ...(params.morePhotos ?? [])], [spot], [box])
  const photo = placed?.photo ?? params.photo
  const treated = params.treatment.applied && params.treatment.treatment
    ? await applyPhotoTreatment(photo, params.treatment.treatment).catch(() => photo)
    : photo
  const out = await fullBleedCompositePhoto({
    painted: data,
    width: info.width,
    height: info.height,
    box,
    photo: treated,
    key: params.check.key,
    textBoxes: params.textBoxes,
    ...(params.markBoxes?.length ? { markBoxes: params.markBoxes } : {}),
    // The reference's own gradients over its photo, over the ANALYSED spot's height (as the window's).
    scrims: spotScrimsPx(spot, info.height),
  })
  if ('refused' in out) return { refused: out.refused, ...(out.detail ? { detail: out.detail } : {}) }
  const { result } = out
  return {
    png: result.png,
    record: {
      placed_boxes: [result.placedBox],
      untouched_pct: result.untouchedPct,
      full_bleed: {
        copy_regions: result.copyRegions,
        kept_marks: result.keptMarks,
        copy_scrims: result.copyScrims,
        min_contrast: result.minContrast,
        photo_scale: result.photoScale,
      },
      edits: [...result.edits, ...(params.treatment.applied && params.treatment.treatment ? [`photo_treatment:${params.treatment.treatment.type}`] : [])],
    },
  }
}

/** ENG-916 — gap kept between a pasted photo and the painted copy it was trimmed away from. */
const SPOT_COPY_MARGIN_PX = 16
/** ENG-916 — the least of its spot's height a photo trimmed clear of the copy may keep. */
const SPOT_MIN_KEPT_SHARE = 0.4

/**
 * ENG-916 — the untouched photo pasted into the slide's photo spot on a paint that was never keyed
 * (its window reference was not ready): the spot read off the reference's pixels, on this paint's
 * canvas. Where the painter set copy inside the spot anyway, the paste stops short of it — from the
 * edge that keeps the most of the spot — and is refused only when less than 40% of the spot is left.
 */
export async function compositePhotoIntoSpot(params: {
  png: Buffer
  spots: CarouselPhotoSpot[]
  photo: Buffer
  textBoxes: Array<{ x: number; y: number; width: number; height: number }>
  treatment: { treatment: CarouselPhotoTreatment | null; applied: boolean }
  cropPx: number
  offsetPx: number
  ocrUnavailable?: boolean
  photoText?: NormalizedBox[]
  /** ENG-1893 — the photos for spots 2..n (`photosPerWindow`; none: the main photo in each). */
  morePhotos?: Array<{ photo: Buffer; photoText?: NormalizedBox[] }>
}): Promise<PhotoWindowFinish | { refused: string }> {
  // No word boxes: the paste could cover the copy unseen (the hard composite's own rule).
  if (params.ocrUnavailable) return { refused: 'ocr_unavailable' }
  if (!params.spots[0]) return { refused: 'empty_box' }
  const decoded = await sharp(params.png).removeAlpha().raw().toBuffer({ resolveWithObject: true })
  const slide = { width: decoded.info.width, height: decoded.info.height }
  const requestedBoxes = params.spots.map((spot) => slideWindowBox(providerWindowBox(spot.box, slide, params.cropPx), slide, params.offsetPx))
  const pasteBoxes = requestedBoxes.map((requested) => spotBoxClearOfCopy(requested, params.textBoxes, slide))
  // ENG-1893 — a stacked picture is built at the box it is pasted in (trimmed clear of the copy, its
  // panels shortened in proportion), never cover-cut into it with a panel lost.
  const all = await photosForWindows([{ photo: params.photo, photoText: params.photoText }, ...(params.morePhotos ?? [])], params.spots, pasteBoxes.map((box, index) => box ?? requestedBoxes[index]))
  // ENG-1893 — every spot takes its photo, all in one composite. The first spot's paste decides as
  // before; a further spot the copy leaves no room in stays the plain panel the painter left.
  const layers: sharp.OverlayOptions[] = []
  const placed: Array<PixelBox | null> = []
  const edits: string[] = []
  const leftPlain: number[] = []
  let trimmed = false
  for (const index of params.spots.keys()) {
    const requested = requestedBoxes[index]
    const box = pasteBoxes[index]
    const entry = all[index]
    const treated = params.treatment.applied && params.treatment.treatment
      ? await applyPhotoTreatment(entry.photo, params.treatment.treatment).catch(() => entry.photo)
      : entry.photo
    const result = box
      ? await hardCompositeLayer({
          painted: decoded.data,
          width: slide.width,
          height: slide.height,
          box,
          photo: treated,
          // Unkeyed: the key only names the colour the panel sample ignores; nothing is checked against it.
          key: 'magenta',
          textBoxes: params.textBoxes,
          unkeyed: true,
          ...(entry.photoText?.length ? { photoText: entry.photoText } : {}),
        })
      : { refused: 'covers_copy' as const }
    if ('refused' in result) {
      if (index === 0) return { refused: result.refused }
      leftPlain.push(index)
      placed.push(null)
      continue
    }
    if (box && (box.y0 !== requested.y0 || box.y1 !== requested.y1)) trimmed = true
    layers.push(result.layer)
    placed.push(box)
    edits.push(...result.edits)
  }
  const png = await sharp(decoded.data, { raw: { width: slide.width, height: slide.height, channels: 3 } }).composite(layers).png().toBuffer()
  return {
    png,
    record: {
      placed_boxes: placed,
      requested_box: requestedBoxes[0],
      ...(requestedBoxes.length > 1 ? { requested_boxes: requestedBoxes } : {}),
      ...(leftPlain.length ? { spots_left_plain: leftPlain } : {}),
      ...(trimmed ? { trimmed_for_copy: true } : {}),
      edits: [...edits, ...(params.treatment.applied && params.treatment.treatment ? [`photo_treatment:${params.treatment.treatment.type}`] : [])],
    },
  }
}

/**
 * ENG-916 — the spot, shortened from its top or its foot so no painted word falls inside it (the
 * choice that keeps more of the spot), or null when what is left is under 40% of its height.
 */
export function spotBoxClearOfCopy(
  box: PixelBox,
  textBoxes: Array<{ x: number; y: number; width: number; height: number }>,
  slide: { width: number; height: number },
): PixelBox | null {
  const inside = textBoxes
    .map((t) => ({ x0: t.x * slide.width, y0: t.y * slide.height, x1: (t.x + t.width) * slide.width, y1: (t.y + t.height) * slide.height }))
    .filter((t) => Math.min(t.x1, box.x1) > Math.max(t.x0, box.x0) && Math.min(t.y1, box.y1) > Math.max(t.y0, box.y0))
  if (inside.length === 0) return box
  const height = box.y1 - box.y0
  // Above the highest word, or below the lowest.
  const above = { ...box, y1: Math.floor(Math.min(...inside.map((t) => t.y0)) - SPOT_COPY_MARGIN_PX) }
  const below = { ...box, y0: Math.ceil(Math.max(...inside.map((t) => t.y1)) + SPOT_COPY_MARGIN_PX) }
  const best = above.y1 - above.y0 >= below.y1 - below.y0 ? above : below
  return best.y1 - best.y0 >= SPOT_MIN_KEPT_SHARE * height ? best : null
}

/** The numbers a window check records, per attempt. */
export function photoWindowAttemptRecord(check: PhotoWindowCheck, attempt: 'first' | 'repaint' | 'height_repaint'): Record<string, unknown> {
  const round = (value: number) => Math.round(value * 1000) / 1000
  return {
    attempt,
    key: check.key,
    key_hex: PHOTO_WINDOW_KEYS[check.key].hex,
    prekeyed: check.prekeyed,
    usable: check.gate.usable,
    reasons: check.gate.reasons,
    requested_boxes: check.requested,
    windows: check.det.windows.map((window) => ({
      detected: window.detected,
      detected_box: window.matteBox,
      iou: round(window.matteIou),
      solid_fill: round(window.solidFill),
      key_measured: window.keyMeasured,
      fade_px: window.fadePx,
      absorbed_px: window.absorbedPx,
      ...(window.runOnPx ? { run_on_px: window.runOnPx } : {}),
    })),
    stray_key_px: check.det.farStrayPx,
    key_tint_outside_pct: round(check.det.keyTintedOutsidePct),
  }
}

/** The slide's reason codes for its photo outcome (see {@link PHOTO_WINDOW_CODES}). */
export function photoWindowReasonCodes(record: Record<string, unknown> | null): string[] {
  if (!record) return []
  if (record.mode === 'template') return [PHOTO_WINDOW_CODES.inTemplate]
  // ENG-1938 — the window passed; the paint was refused for a made-up person outside it.
  if (record.fallback_reason === PAINTED_PEOPLE_FALLBACK_REASON) return [PHOTO_WINDOW_CODES.inTemplate, PHOTO_WINDOW_CODES.paintedPeople]
  // ENG-891 — the window that shipped is still short of the spot: a review note beside the outcome.
  const short = record.window_short ? [PHOTO_WINDOW_CODES.short] : []
  switch (record.outcome) {
    case 'window': return [PHOTO_WINDOW_CODES.window, ...short]
    // The one repaint for height: its window passed the gate the first time.
    case 'window_height_repainted': return [PHOTO_WINDOW_CODES.window, PHOTO_WINDOW_CODES.repainted, ...short]
    case 'window_repainted': return [PHOTO_WINDOW_CODES.window, PHOTO_WINDOW_CODES.repainted, PHOTO_WINDOW_CODES.gateFailed, ...short]
    case 'hard_composite': return [PHOTO_WINDOW_CODES.window, PHOTO_WINDOW_CODES.hardComposite, PHOTO_WINDOW_CODES.gateFailed]
    // A window that passed but fell short failed no gate.
    case 'full_bleed_composite': return record.full_bleed_trigger === 'short'
      ? [PHOTO_WINDOW_CODES.window, PHOTO_WINDOW_CODES.fullBleed]
      // ENG-2208 — pasted under the window repaint's copy: the slide was repainted, as window_repainted's.
      : record.full_bleed_trigger === 'repaint_gate_failed'
        ? [PHOTO_WINDOW_CODES.window, PHOTO_WINDOW_CODES.fullBleed, PHOTO_WINDOW_CODES.repainted, PHOTO_WINDOW_CODES.gateFailed]
        : [PHOTO_WINDOW_CODES.window, PHOTO_WINDOW_CODES.fullBleed, PHOTO_WINDOW_CODES.gateFailed]
    // ENG-2239 — the window failed only for its place: the photo went into the clean window the painter left.
    case 'window_moved': return [PHOTO_WINDOW_CODES.window, PHOTO_WINDOW_CODES.moved, PHOTO_WINDOW_CODES.gateFailed]
    // ENG-916 — no window reference: painted with the spot left plain, the untouched photo pasted in.
    case 'spot_composite': return [PHOTO_WINDOW_CODES.spotComposite]
    // A photo that must stay real, with no window: the template placed it untouched. After a photo
    // spot's paste was refused no window gate ran, so none failed.
    case 'template': return record.mode === 'spot_composite'
      ? [PHOTO_WINDOW_CODES.inTemplate]
      : [PHOTO_WINDOW_CODES.inTemplate, PHOTO_WINDOW_CODES.gateFailed]
    default: return []
  }
}

/** The photo outcomes lifted onto the variant's summary for the reviewer. */
export const PHOTO_WINDOW_SUMMARY_CODES: string[] = [
  PHOTO_WINDOW_CODES.short,
  PHOTO_WINDOW_CODES.moved,
  PHOTO_WINDOW_CODES.spotComposite,
  PHOTO_WINDOW_CODES.hardComposite,
  PHOTO_WINDOW_CODES.fullBleed,
  PHOTO_WINDOW_CODES.inTemplate,
  PHOTO_WINDOW_CODES.paintedPeople,
  PHOTO_DESK_NO_PHOTO_ARTWORK,
]

export { otherPhotoWindowKey }
