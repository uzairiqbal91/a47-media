import sharp from 'sharp'

import {
  createReferencePrewarm,
  type PreparedReference,
  type ReferencePrewarm,
} from '@/lib/ai/generate-graphic-image'
import { describeStyleReference } from '@/lib/ai/describe-style-reference'
import { maskReferenceFaces } from '@/lib/ai/mask-reference-faces'
import { downloadImageAsBase64 } from '@/lib/net/safe-fetch'
import {
  noContentPictureRule,
  type CarouselPhotoPromptRules,
} from '@/lib/content/carousel-ai-reference-prompt'
import { PHOTO_DESK_NO_PHOTO_ARTWORK } from '@/lib/content/carousel-photo-desk'
import {
  applyPhotoTreatment,
  measurePhotoTreatment,
  type CarouselPhotoTreatment,
} from '@/lib/content/carousel-photo-treatment'
import {
  carouselSetHasPhotoSpot,
  referencePhotoSpots,
  type CarouselPhotoSpot,
} from '@/lib/content/carousel-photo-spots'
import type { CarouselStyleProfile } from '@/lib/content/carousel-style-profile'
import {
  buildPhotoWindowBlock,
  choosePhotoWindowKey,
  compositePhotoWindows,
  detectPhotoWindows,
  hardCompositePhoto,
  otherPhotoWindowKey,
  PHOTO_DESK_ARTWORK_RULE,
  PHOTO_REDRAW_CONTENT_AUTHORITY,
  PHOTO_REDRAW_OUTPUT_RULE,
  PHOTO_REDRAW_RULE,
  PHOTO_WINDOW_KEYS,
  PHOTO_WINDOW_OUTPUT_RULE,
  photoWindowGate,
  prekeyReference,
  providerWindowBox,
  slideWindowBox,
  type PhotoWindowDetection,
  type PhotoWindowGateReason,
  type PhotoWindowKey,
  type PixelBox,
} from '@/lib/content/carousel-photo-window'
import type { CarouselReferenceManifest } from '@/lib/content/carousel-reference-manifest'
import { dataImagePayload } from '@/lib/content/data-image-payload'
import type { CarouselImageAnalysis } from '@/lib/content/carousel-image-matcher'
import type { CarouselRenderInput, CarouselRenderSlide } from '@/lib/content/carousel-render-contract'

/**
 * ENG-891 — the painted renderer's side of the photo window: which slides get a window, the
 * pre-keyed STYLE reference and key colour for each, the prompt rules, and the check → composite →
 * fallback steps. `render-ai-reference-carousel.ts` owns the painting and the time budget.
 *
 * Per slide, wherever the photo desk ran (Andre, 29 Sep):
 *  - `window` — the slide has an approved real photo and its STYLE reference a photo spot: the
 *    painter paints the designed slide with a flat key window, and the photo goes in untouched;
 *  - `redraw` — a photo the DESK found, on a slide whose reference has no photo spot (or a cut-out
 *    set, Aurum), when the operator did not ask for real photos: the photo goes to the painter as
 *    CONTENT to be redrawn in the set's own medium, and is recorded and credited as an illustration;
 *  - `template` — a real photo that must stay real (the operator asked for real photos, or supplied
 *    it; or a named person's photo, which is never redrawn) with no photo spot or picture box to
 *    window it into: the template places it untouched (review, 1 Oct: never silently dropped);
 *  - `artwork` — no photo passed the desk: the set's picture, painted as artwork.
 *
 * On a photo ask (or the operator's own photo) a slide whose reference has no photo spot windows the
 * photo into its layout's picture box (ENG-846's box, or the measured one) instead.
 */

export type PhotoSlideMode = 'window' | 'redraw' | 'template' | 'artwork' | 'standard'

export interface PhotoSlidePlan {
  mode: PhotoSlideMode
  reason: string
  /** Window slides: the reference's photo spots used as windows (largest first). */
  spots?: CarouselPhotoSpot[]
  /** Window slides: the reference shows more photographs than this slide has photos for. */
  extraSpots?: boolean
  stylePosition?: number
  styleUrl?: string
  /**
   * The photo must stay real pixels: the operator asked for real photos ("real photos", "no
   * illustrations") or supplied it. A window that cannot be placed falls back to the template,
   * never to a repaint.
   */
  keepReal?: boolean
  /** A named-person slide whose photo shows people: never redrawn (a redrawing is still their likeness). */
  namedPersonWithPeople?: boolean
  /** A ShareAlike (CC BY-SA) photo: placed untouched, never redrawn. */
  shareAlike?: boolean
  /** Not a photo the desk approved (a non-desk slide's cited photo): never redrawn. */
  notDeskApproved?: boolean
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
    const keepReal = hasApprovedPhoto(slide) && (params.photoAsk === true || isOperatorPhoto(slide))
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
  redrawn: 'photo_redrawn_in_style',
  cutoutSet: 'photo_window_cutout_set',
} as const

const CUTOUT_TREATMENT = /\bcut[\s-]?outs?\b|\bcollage\b/i
/** A word that negates the rest of its clause: "no cut-outs or collage", "not a collage", "without cutouts". */
const NEGATION = /\b(?:no|not|non|never|without|nor|avoid(?:s|ing)?|free of|rather than|instead of)\b/i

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

function styleEntry(manifest: CarouselReferenceManifest) {
  return manifest.entries.find((entry) => entry.role === 'style' && !entry.deckAnchor)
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
 * The fade the compositor draws over a window: the reference's measured fade, else a darkening one
 * from the bottom where STYLE lays a gradient over its photo — the painter was told to paint none.
 */
export function photoSpotFade(spot: CarouselPhotoSpot): CarouselPhotoSpot['fade'] {
  return spot.fade ?? (spot.overlayRoles.some(isGradientRole) ? 'bottom' : undefined)
}

/** The operator's own photo (`resolveOperatorAsset` in render-html-carousel): never redrawn, never dropped. */
function isOperatorPhoto(slide: Pick<CarouselRenderSlide, 'asset'>): boolean {
  return slide.asset.reasonCode === 'operator_upload_selected'
    || slide.asset.reasonCodes?.includes('operator_supplied_photo') === true
    || slide.asset.candidateId?.startsWith('operator-photo-') === true
}

/**
 * Decide each slide's mode. `cutoutDeck` is known once the routed STYLE references are described
 * (`describePhotoSpotReferences`). Only a photo the DESK found, on a deck with no photo ask, is ever
 * redrawn; a named-person slide's photo showing people never is (a redrawing of a real person is
 * still their likeness) — it keeps its real pixels in the template.
 */
export function planPhotoSlides(params: {
  input: CarouselRenderInput
  manifests: CarouselReferenceManifest[]
  analyses: Array<Pick<CarouselImageAnalysis, 'candidateId' | 'depictsIdentifiablePeople'>>
  requirements: Array<{ position: number; kind: string }>
  cutoutDeck: boolean
  /** The operator asked for real photos (`real_photos*`, or "no illustrations"). */
  photoAsk?: boolean
}): PhotoSlidePlan[] {
  const profile = params.input.styleProfile
  const setHasSpot = carouselSetHasPhotoSpot(profile)
  return params.input.slides.map((slide, index) => {
    const manifest = params.manifests[index]
    const style = manifest ? styleEntry(manifest) : undefined
    const spots = referencePhotoSpots(profile, style?.position)
    const hasPhoto = hasApprovedPhoto(slide)
    if (!hasPhoto) {
      return slide.asset.reasonCodes?.includes(PHOTO_DESK_NO_PHOTO_ARTWORK)
        ? { mode: 'artwork' as const, reason: 'no_photo_passed_the_desk' }
        : { mode: 'standard' as const, reason: 'no_picture_on_this_slide' }
    }
    const keepReal = params.photoAsk === true || isOperatorPhoto(slide)
    const namedPerson = params.requirements.find((requirement) => requirement.position === slide.position)?.kind === 'named_person'
    const showsPeople = params.analyses.find((analysis) => analysis.candidateId === slide.asset.candidateId)?.depictsIdentifiablePeople !== false
    const namedPersonWithPeople = namedPerson && showsPeople
    const shareAlike = isShareAlikePhoto(slide)
    // A photo that may never be redrawn: the operator's ask or own photo, a named person's, a ShareAlike one.
    const neverRedrawn = keepReal || namedPersonWithPeople || shareAlike || slide.asset.photoDesk?.outcome !== 'placed'
    // Only a photo the DESK approved may be redrawn. A cited photo a non-desk slide took (`relaxGate…`)
    // never passed the desk: it goes in a window, or is the slide's CONTENT reference as before this
    // change, never a redrawing (review, 1 Oct).
    const deskApproved = slide.asset.photoDesk?.outcome === 'placed'
    const flags = {
      ...(keepReal ? { keepReal: true } : {}),
      ...(!deskApproved ? { notDeskApproved: true } : {}),
      ...(namedPersonWithPeople ? { namedPersonWithPeople: true } : {}),
      ...(shareAlike ? { shareAlike: true } : {}),
    }
    const window = (windowSpots: CarouselPhotoSpot[], reason: string) => ({
      mode: 'window' as const,
      reason,
      spots: windowSpots.slice(0, 1),
      extraSpots: windowSpots.length > 1,
      stylePosition: style!.position,
      styleUrl: style!.url,
      ...flags,
    })
    // A cut-out set redraws a DESK photo in its medium; a photo that may never be redrawn (a named
    // person's on Aurum too — review, 1 Oct) still goes in the reference's window, untouched.
    if (spots.length > 0 && style?.url && (!params.cutoutDeck || neverRedrawn)) return window(spots, 'reference_has_photo_spot')
    if (keepReal) {
      // ENG-846 — on a photo ask a text layout was given a picture box in its free band: the window
      // goes there. The box is read off the SAME reference the key is painted on (the manifest's
      // routed STYLE), never another entry the profile would resolve for the slide (review, 1 Oct).
      const box = style ? routedReferenceLayout(profile, style.position)?.mediaBox : undefined
      if (box && style?.url) return window([{ box, overlayRoles: [] }], 'photo_ask_picture_box')
      return { mode: 'template' as const, reason: 'real_photo_has_no_window', ...flags }
    }
    if (namedPersonWithPeople) return { mode: 'template' as const, reason: 'named_person_never_redrawn', ...flags }
    if (shareAlike) return { mode: 'template' as const, reason: 'share_alike_never_redrawn', ...flags }
    if (!deskApproved) return { mode: 'standard' as const, reason: 'photo_not_from_the_desk', ...flags }
    return {
      mode: 'redraw' as const,
      reason: params.cutoutDeck ? 'cutout_set' : setHasSpot ? 'reference_has_no_photo_spot' : 'set_has_no_photo_spot',
      ...flags,
    }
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
      const downloaded = await withTimeout(downloadImageAsBase64(url), left())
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

/**
 * The pre-keyed STYLE reference for one window slide: its photo spot(s) filled with the key, served
 * to the painter with the ORIGINAL reference's description (the style is the same; the window
 * block explains the key) and its face masking already applied. Null when the reference could not
 * be read.
 */
export async function preparePhotoWindow(params: {
  slidePosition: number
  manifest: CarouselReferenceManifest
  plan: PhotoSlidePlan
  reference: DescribedStyleReference | undefined
  /** Force a key (the repaint uses the other one). Absent: chosen against the description palette. */
  key?: PhotoWindowKey
}): Promise<PreparedPhotoWindow | null> {
  const { reference, plan } = params
  if (!reference?.image || reference.faceScanFailed || !plan.spots?.length || !plan.styleUrl) return null
  const referenceBytes = Buffer.from(reference.image.base64, 'base64')
  const byDescription = reference.palette.length > 0
  const choice = choosePhotoWindowKey(byDescription ? reference.palette : await pixelPalette(referenceBytes))
  const key = params.key ?? choice.key
  const keyed = await prekeyReference(referenceBytes, plan.spots.map((spot) => spot.box), key)
  const prekeyedUrl = `https://photo-window.invalid/slide-${params.slidePosition}-${key}.png`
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
    keySource: byDescription ? 'style_description' : 'reference_pixels',
    keyDistances: choice.distances,
    prekeyedUrl,
    prepared,
    manifest,
  }
}

/** The render's prewarm, plus the pre-keyed references it serves by their synthetic URLs. */
export function photoWindowPrewarm(base: ReferencePrewarm | undefined, windows: () => Iterable<PreparedPhotoWindow>): ReferencePrewarm {
  const fallback = base ?? createReferencePrewarm()
  return {
    warm: (urls, label, options) => fallback.warm(urls, label, options),
    take: (url, label, describeStyle) => {
      for (const window of windows()) {
        if (window.prekeyedUrl === url) return Promise.resolve(window.prepared)
      }
      return fallback.take(url, label, describeStyle)
    },
    snapshot: () => fallback.snapshot(),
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
}): CarouselPhotoPromptRules {
  const canvas = { width: params.slide.width, height: params.slide.height + 2 * params.cropPx }
  // A gradient STYLE lays over its photo is drawn in software after compositing (the window is one
  // flat colour): it is not among what the painter paints over the window (review, 1 Oct).
  const overlayRoles = Array.from(new Set(params.spots.flatMap((spot) => spot.overlayRoles))).filter((role) => !isGradientRole(role))
  return {
    picture: buildPhotoWindowBlock({
      boxes: params.spots.map((spot) => providerWindowBox(spot.box, params.slide, params.cropPx)),
      canvas,
      key: params.key,
      prekeyed: params.prekeyed,
      overlayRoles,
      ...(params.extraSpots ? { extraSpots: true } : {}),
    }),
    output: PHOTO_WINDOW_OUTPUT_RULE,
  }
}

export const PHOTO_REDRAW_PROMPT_RULES: CarouselPhotoPromptRules = {
  contentAuthority: PHOTO_REDRAW_CONTENT_AUTHORITY,
  picture: PHOTO_REDRAW_RULE,
  output: PHOTO_REDRAW_OUTPUT_RULE,
}

/** The artwork slide's picture rule; with the slide's figure ban (ENG-889), no people at all. */
export function photoArtworkPromptRules(options: { figureBan?: boolean } = {}): CarouselPhotoPromptRules {
  return { picture: `${noContentPictureRule({ figureBan: options.figureBan })}\n${PHOTO_DESK_ARTWORK_RULE}` }
}

export interface PhotoWindowCheck {
  key: PhotoWindowKey
  prekeyed: boolean
  requested: PixelBox[]
  det: PhotoWindowDetection
  gate: { usable: boolean; reasons: PhotoWindowGateReason[] }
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
  const det = detectPhotoWindows(data, info.width, info.height, params.key, requested)
  return { key: params.key, prekeyed: params.prekeyed, requested, det, gate: photoWindowGate(det, { prekeyed: params.prekeyed }) }
}

/**
 * The set's photo treatment for this window, from the STYLE reference's photo spot (Andre, 29 Sep:
 * "e.g. black-and-white for Archive Editorial"). A black-and-white spot and a strong cool duotone
 * are applied; a warm "duotone" is not: a sunset or a desert photo reads as one hue band, and
 * sepia-toning every photo was the Full-Bleed Hero complaint (audit n=32).
 */
export async function photoWindowTreatment(reference: DescribedStyleReference | undefined, spot: CarouselPhotoSpot): Promise<{ treatment: CarouselPhotoTreatment | null; applied: boolean; reason?: string }> {
  if (!reference?.image) return { treatment: null, applied: false, reason: 'reference_unreadable' }
  const treatment = await measurePhotoTreatment(Buffer.from(reference.image.base64, 'base64'), spot.box, { monochrome: true }).catch(() => null)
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

/** Composite the approved photo into the detected window(s) of a paint that passed the gate. */
export async function compositeApprovedPhoto(params: {
  png: Buffer
  check: PhotoWindowCheck
  photo: Buffer
  spots: CarouselPhotoSpot[]
  treatment: { treatment: CarouselPhotoTreatment | null; applied: boolean; reason?: string }
}): Promise<PhotoWindowFinish> {
  const { data } = await sharp(params.png).removeAlpha().raw().toBuffer({ resolveWithObject: true })
  const treated = params.treatment.applied && params.treatment.treatment
    ? await applyPhotoTreatment(params.photo, params.treatment.treatment).catch(() => params.photo)
    : params.photo
  const composite = await compositePhotoWindows({
    painted: data,
    det: params.check.det,
    photos: [treated],
    fades: params.spots.map(photoSpotFade),
  })
  return {
    png: composite.png,
    record: {
      photo_pixels_untouched: composite.photoPixelsUntouched,
      untouched_pct: Math.round(composite.untouchedPct * 10) / 10,
      residual_key_px: composite.residualKeyPx,
      residual_tint_px: composite.residualTintPx,
      code_fade: composite.codeFade,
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

/** The hard composite (fallback step 2) on a paint whose window failed the gate. */
export async function hardCompositeApprovedPhoto(params: {
  png: Buffer
  check: PhotoWindowCheck
  photo: Buffer
  textBoxes: Array<{ x: number; y: number; width: number; height: number }>
  treatment: { treatment: CarouselPhotoTreatment | null; applied: boolean }
  /** OCR did not run on the paint: with no word boxes the paste could cover the copy unseen. */
  ocrUnavailable?: boolean
}): Promise<PhotoWindowFinish | { refused: string }> {
  if (params.ocrUnavailable) return { refused: 'ocr_unavailable' }
  const { data, info } = await sharp(params.png).removeAlpha().raw().toBuffer({ resolveWithObject: true })
  const treated = params.treatment.applied && params.treatment.treatment
    ? await applyPhotoTreatment(params.photo, params.treatment.treatment).catch(() => params.photo)
    : params.photo
  const box = params.check.requested[0]
  if (!box) return { refused: 'empty_box' }
  const result = await hardCompositePhoto({
    painted: data,
    width: info.width,
    height: info.height,
    box,
    photo: treated,
    key: params.check.key,
    textBoxes: params.textBoxes,
  })
  if ('refused' in result) return { refused: result.refused }
  return {
    png: result.png,
    record: {
      placed_boxes: [box],
      edits: [...result.edits, ...(params.treatment.applied && params.treatment.treatment ? [`photo_treatment:${params.treatment.treatment.type}`] : [])],
    },
  }
}

/** The numbers a window check records, per attempt. */
export function photoWindowAttemptRecord(check: PhotoWindowCheck, attempt: 'first' | 'repaint'): Record<string, unknown> {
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
    })),
    stray_key_px: check.det.farStrayPx,
    key_tint_outside_pct: round(check.det.keyTintedOutsidePct),
  }
}

/** The slide's reason codes for its photo outcome (see {@link PHOTO_WINDOW_CODES}). */
export function photoWindowReasonCodes(record: Record<string, unknown> | null): string[] {
  if (!record) return []
  if (record.mode === 'redraw') return [PHOTO_WINDOW_CODES.redrawn]
  if (record.mode === 'template') return [PHOTO_WINDOW_CODES.inTemplate]
  switch (record.outcome) {
    case 'window': return [PHOTO_WINDOW_CODES.window]
    case 'window_repainted': return [PHOTO_WINDOW_CODES.window, PHOTO_WINDOW_CODES.repainted, PHOTO_WINDOW_CODES.gateFailed]
    case 'hard_composite': return [PHOTO_WINDOW_CODES.window, PHOTO_WINDOW_CODES.hardComposite, PHOTO_WINDOW_CODES.gateFailed]
    // The chain's last paint: the photo redrawn in the set's medium (a DESK photo only).
    case 'redraw': return [PHOTO_WINDOW_CODES.redrawn, PHOTO_WINDOW_CODES.gateFailed]
    // A photo that must stay real, with no window: the template placed it untouched.
    case 'template': return [PHOTO_WINDOW_CODES.inTemplate, PHOTO_WINDOW_CODES.gateFailed]
    default: return []
  }
}

/** The photo outcomes lifted onto the variant's summary for the reviewer. */
export const PHOTO_WINDOW_SUMMARY_CODES: string[] = [
  PHOTO_WINDOW_CODES.hardComposite,
  PHOTO_WINDOW_CODES.inTemplate,
  PHOTO_WINDOW_CODES.redrawn,
  PHOTO_DESK_NO_PHOTO_ARTWORK,
]

/**
 * A redrawn slide's content record: the picture is a redrawing (`ai_fallback`, illustration
 * register), NOT the photo — so it carries no "Photo:" credit for the caption — and it names the
 * photo it was redrawn from.
 */
export function redrawnContentAssetRecord(record: Record<string, unknown>): Record<string, unknown> {
  const { credit, source_url: sourceUrl, reason_codes: reasonCodes, reason_code: reasonCode, ...rest } = record
  const codes = Array.isArray(reasonCodes) ? (reasonCodes as string[]) : []
  // A web-found photo (a news page, an official site, Wikimedia Commons) is credited in the caption
  // as "Illustration based on a photo by/from …" (`photo-credits.ts`), as its licence asks.
  const webPhoto = reasonCode === 'web_search_relevant_image' || codes.includes('web_photo_placed')
  // Any redrawing names its source, web-found or cited, so the caption credits it (review, 1 Oct).
  return {
    ...rest,
    asset_type: 'ai_fallback',
    image_register: 'illustration',
    reason_code: PHOTO_WINDOW_CODES.redrawn,
    reason_codes: [...codes.filter((code) => code !== 'web_photo_placed'), PHOTO_WINDOW_CODES.redrawn],
    redraw_source: {
      ...(sourceUrl ? { source_url: sourceUrl } : {}),
      ...(credit ? { credit } : {}),
      ...(webPhoto ? { web_photo: true } : {}),
    },
  }
}

export { otherPhotoWindowKey }
