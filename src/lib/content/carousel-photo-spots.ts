import type { ReferenceSlideAnalysis, ReferenceBackgroundTreatment } from '@/lib/content/eval/carousel-reference-analysis'
import {
  resolveCarouselReferenceEntry,
  type CarouselReferenceLayout,
  type CarouselStyleProfile,
} from '@/lib/content/carousel-style-profile'
import { buildRawCarouselReferenceManifests } from '@/lib/content/carousel-reference-manifest'
import type { CarouselRenderInput } from '@/lib/content/carousel-render-contract'

/**
 * ENG-891 — a style set's PHOTO SPOTS: where a reference slide shows a photograph, the place a
 * painted slide's photo window goes. The rule is REPORT §6 (feasibility run, 29 Sep): a `media`
 * component, confidence ≥ 0.75, at least 3.5% of the slide (a smaller one is a sliver, as on
 * Design 9's slide 4). Not `mediaBox`, which takes the most confident media/figure/screenshot/
 * document box — Aurum 9 Sep's pie chart, Design 13's line art. Measured once, when the set is
 * compiled, from the analysis the profile already stores; a profile compiled before this reads it
 * from that stored analysis (`attachPhotoSpots`), with no re-scan.
 */

export const PHOTO_SPOT_MIN_CONFIDENCE = 0.75
export const PHOTO_SPOT_MIN_AREA = 0.035
const MAX_PHOTO_SPOTS = 4
/** A component sits "over" the photo when at least this share of it is inside the spot. */
const OVERLAY_SHARE = 0.5

export type CarouselPhotoSpot = NonNullable<CarouselReferenceLayout['photoSpots']>[number]
type Box = { x: number; y: number; width: number; height: number }

function intersection(a: Box, b: Box): number {
  const ix = Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x))
  const iy = Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y))
  return ix * iy
}

/** The edge a reference fades its photo on: a vertical linear fade over the spot. Left/right are not measured. */
function fadeFor(spot: Box, treatments: ReferenceBackgroundTreatment[]): 'top' | 'bottom' | undefined {
  const fade = treatments.find((treatment) =>
    treatment.type === 'linear_fade'
    && treatment.direction
    && (!treatment.box || intersection(treatment.box, spot) > 0.1 * spot.width * spot.height))
  if (!fade) return undefined
  return fade.direction === 'bottom_to_top' ? 'top' : 'bottom'
}

/**
 * The photo spots of one analysed reference slide, largest first. `panel` is the slide's solid panel
 * as the compiled layout reconciled it (`compileLayout` moves it up to the body copy): a spot that
 * runs into it is cut at its top, as `mediaBox` is, so the key never covers the body panel and the
 * photo never lands under the body copy (review, 1 Oct).
 */
export function photoSpotsFromAnalysis(
  slide: Pick<ReferenceSlideAnalysis, 'components' | 'overlayTreatments' | 'backgroundTreatment'>,
  panel?: { type?: string; box?: Box },
): CarouselPhotoSpot[] {
  const panelTop = panel?.type === 'solid_panel' && panel.box ? panel.box.y : undefined
  const treatments = [...(slide.overlayTreatments ?? []), ...(slide.backgroundTreatment ? [slide.backgroundTreatment] : [])]
  return slide.components
    .filter((component) => component.role === 'media'
      && component.evidence.confidence >= PHOTO_SPOT_MIN_CONFIDENCE
      && component.box.width * component.box.height >= PHOTO_SPOT_MIN_AREA)
    .sort((a, b) => b.box.width * b.box.height - a.box.width * a.box.height)
    .slice(0, MAX_PHOTO_SPOTS)
    .map((media) => {
      const overlayRoles = Array.from(new Set(slide.components
        .filter((component) => component !== media
          && component.role !== 'media'
          && intersection(component.box, media.box) >= OVERLAY_SHARE * component.box.width * component.box.height)
        .map((component) => component.role))).slice(0, 8)
      const fade = fadeFor(media.box, treatments)
      const box = panelTop !== undefined && media.box.y < panelTop && media.box.y + media.box.height > panelTop
        ? { ...media.box, height: panelTop - media.box.y }
        : media.box
      return { box, overlayRoles, ...(fade ? { fade } : {}) }
    })
    // A spot the panel left as a sliver is no photo spot.
    .filter((spot) => spot.box.width * spot.box.height >= PHOTO_SPOT_MIN_AREA)
}

/**
 * Give a stored profile's layouts their photo spots from the analysis it already carries. Pure and
 * idempotent (a layout that has them, or a profile with no stored analysis, comes back unchanged),
 * so the cached-profile path can call it on every read.
 */
export function attachPhotoSpots(profile: CarouselStyleProfile): CarouselStyleProfile {
  if (!profile.referenceAnalysis) return profile
  let changed = false
  const referenceSequence = profile.referenceSequence.map((entry) => {
    if (!entry.layout || entry.layout.photoSpots) return entry
    const slide = profile.referenceAnalysis!.slides.find((candidate) => candidate.position === entry.position)
    if (!slide || slide.status !== 'analysed') return entry
    changed = true
    return { ...entry, layout: { ...entry.layout, photoSpots: photoSpotsFromAnalysis(slide, entry.layout.backgroundTreatment) } }
  })
  return changed ? { ...profile, referenceSequence } : profile
}

/** The photo spots of the reference at set position `position` (1-based, as manifests record it). */
export function referencePhotoSpots(profile: CarouselStyleProfile | undefined, position: number | undefined): CarouselPhotoSpot[] {
  if (!profile || position === undefined) return []
  return profile.referenceSequence.find((entry) => entry.position === position)?.layout?.photoSpots ?? []
}

/**
 * Each slide's photo window size in slide pixels, for the photo desk's size check: the largest photo
 * spot of the reference the RAW painter routes that slide to (the same routing its manifest will
 * use), else the slide's measured picture box. Undefined for a slide with neither. `photoSpot` says
 * which: a slide whose reference shows a photograph needs a real one (Andre, 29 Sep), photo ask or not.
 */
export function photoWindowSizes(params: {
  input: CarouselRenderInput
  styleCount: number
}): Map<number, { width: number; height: number; photoSpot: boolean }> {
  const { input } = params
  const sizes = new Map<number, { width: number; height: number; photoSpot: boolean }>()
  const manifests = params.styleCount > 0
    ? buildRawCarouselReferenceManifests({
        input,
        styleReferences: Array.from({ length: params.styleCount }, (_, index) => ({ url: `https://routing.invalid/${index + 1}` })),
      })
    : []
  input.slides.forEach((slide, index) => {
    const stylePosition = manifests[index]?.entries.find((entry) => entry.role === 'style')?.position
    const spot = referencePhotoSpots(input.styleProfile, stylePosition)[0]?.box
    // The picture box of the SAME reference the painter is routed to (its key window goes there),
    // else, with no routing, the one the profile resolves for the slide.
    const routed = stylePosition === undefined
      ? undefined
      : input.styleProfile?.referenceSequence.find((entry) => entry.position === stylePosition)?.layout?.mediaBox
    const box = spot ?? routed ?? resolveCarouselReferenceEntry(input.styleProfile, slide)?.layout?.mediaBox
    if (!box) return
    sizes.set(slide.position, {
      width: Math.max(1, Math.round(box.width * input.width)),
      height: Math.max(1, Math.round(box.height * input.height)),
      photoSpot: Boolean(spot),
    })
  })
  return sizes
}

/**
 * Does the set show a photograph anywhere a story slide could route to (its cover or middle slides)?
 * False for an illustrated set, a text-card set, and a set measured before photo spots existed with
 * no stored analysis to read them from.
 */
export function carouselSetHasPhotoSpot(profile: CarouselStyleProfile | undefined): boolean {
  if (!profile) return false
  return profile.referenceSequence.some((entry) =>
    entry.slideClass !== 'closing' && (entry.layout?.photoSpots?.length ?? 0) > 0)
}
