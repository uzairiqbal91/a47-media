import {
  referenceOverlayTreatments,
  type ReferenceSlideAnalysis,
  type ReferenceBackgroundTreatment,
} from '@/lib/content/eval/carousel-reference-analysis'
import {
  resolveCarouselReferenceEntry,
  type CarouselReferenceLayout,
  type CarouselStyleProfile,
} from '@/lib/content/carousel-style-profile'
import { buildRawCarouselReferenceManifests } from '@/lib/content/carousel-reference-manifest'
import {
  CAROUSEL_RENDER_WIDTH,
  LEGACY_CAROUSEL_RENDER_HEIGHT,
  type CarouselRenderInput,
} from '@/lib/content/carousel-render-contract'
import { EDGE, type NormalizedBox } from '@/lib/content/carousel-photo-window-geometry'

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

/** ENG-1893 — how many real photos the spots take: one each, or one per panel of a stacked spot. */
export function photosForSpots(spots: readonly Pick<CarouselPhotoSpot, 'panels'>[]): number {
  return spots.reduce((count, spot) => count + (spot.panels?.length ?? 1), 0)
}
type Box = NormalizedBox

function intersection(a: Box, b: Box): number {
  const ix = Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x))
  const iy = Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y))
  return ix * iy
}

/**
 * A gradient belongs to a spot's edge when it overlaps the quarter of the spot along that edge (review,
 * round 2: a gradient that stops a little short of the edge — 0.40–0.58 in a 0.1–0.6 spot — is still
 * that edge's fade).
 */
const EDGE_BAND = 0.25

type Side = 'top' | 'bottom'
type Fades = { fade?: Side; scrims?: NonNullable<CarouselPhotoSpot['scrims']> }

/**
 * How a reference's gradients meet its photo spot, read from where each gradient SITS, not the
 * vision's direction label (staging, 29 Sep: Design 3's dark gradients from 0.45 to the slide's foot
 * were labelled `bottom_to_top`). Two different things (review, round 2):
 *  - `fade` — the photo fades INTO a panel beside it: only on a side where the spot meets the rest of
 *    the slide, never toward the slide's own edge (there is nothing to fade into). The gradient
 *    overlapping most of that edge's quarter wins, so a masthead scrim never beats the real fade.
 *  - `scrims` — per slide edge the spot touches (review, round 3), a dark gradient laid OVER the photo toward the slide's own edge, where copy sits on the
 *    photo (a headline over a full-bleed photo's foot, a masthead at its top). It never runs out past
 *    the spot's other side (that is a whole-photo overlay, or the panel fade). Drawn in code, as the
 *    painter is told to paint no gradient over the window.
 * One threshold says whether a spot touches the slide's edge: `EDGE`, as the painter's canvas and the
 * pixel reading use it. A treatment with no box counts by its label, after every boxed one.
 */
function fadesFor(spot: Box, treatments: ReferenceBackgroundTreatment[]): Fades {
  const spotTop = spot.y
  const spotBottom = spot.y + spot.height
  const touches = (side: Side) => (side === 'bottom' ? spotBottom >= 1 - EDGE : spotTop <= EDGE)
  const band = (side: Side): Box => side === 'bottom'
    ? { x: spot.x, width: spot.width, y: spotBottom - EDGE_BAND * spot.height, height: EDGE_BAND * spot.height }
    : { x: spot.x, width: spot.width, y: spotTop, height: EDGE_BAND * spot.height }
  const labelOf = (treatment: ReferenceBackgroundTreatment): Side | undefined => treatment.direction
    ? (treatment.direction === 'bottom_to_top' ? 'top' : 'bottom')
    : undefined
  const gradients = treatments.filter((treatment) => treatment.type === 'linear_fade')
  let fade: { side: Side; overlap: number } | undefined
  // Review, round 3 — the best scrim per slide edge: a masthead's at the top AND a headline's at the foot.
  const scrims: Partial<Record<Side, { overlap: number; treatment: ReferenceBackgroundTreatment; extent: number }>> = {}
  for (const treatment of gradients) {
    const box = treatment.box
    if (!box) continue
    for (const side of ['bottom', 'top'] as const) {
      const overlap = intersection(box, band(side))
      if (overlap <= 0) continue
      if (!touches(side)) {
        if (!fade || overlap > fade.overlap) fade = { side, overlap }
        continue
      }
      // A scrim runs from inside the spot to its slide edge, never out past the other side.
      const other = side === 'bottom' ? box.y <= spotTop + EDGE : box.y + box.height >= spotBottom - EDGE
      const bothEdgesTouch = touches('top') && touches('bottom')
      if (other && !bothEdgesTouch) continue
      if (bothEdgesTouch && other && labelOf(treatment) !== side) continue
      const inner = side === 'bottom' ? Math.max(box.y, spotTop) : Math.min(box.y + box.height, spotBottom)
      const extent = Math.min(1, Math.abs((side === 'bottom' ? spotBottom : spotTop) - inner) / spot.height)
      const best = scrims[side]
      if (extent > 0 && (!best || overlap > best.overlap)) scrims[side] = { overlap, treatment, extent }
    }
  }
  const boxless = gradients.find((treatment) => !treatment.box && labelOf(treatment) && !touches(labelOf(treatment)!))
  const fadeSide = fade?.side ?? (boxless ? labelOf(boxless) : undefined)
  const scrimList = (['top', 'bottom'] as const).flatMap((side) => {
    const scrim = scrims[side]
    return scrim
      ? [{
          side,
          extent: Math.round(scrim.extent * 1000) / 1000,
          opacity: Math.min(1, Math.max(0.2, scrim.treatment.opacity ?? 0.6)),
          ...(scrim.treatment.color ? { color: scrim.treatment.color } : {}),
        }]
      : []
  })
  return {
    ...(fadeSide ? { fade: fadeSide } : {}),
    ...(scrimList.length ? { scrims: scrimList } : {}),
  }
}

/** What a reference sets over a photo spot: every other component at least half inside it. */
export function photoSpotOverlayRoles(box: Box, components: ReferenceSlideAnalysis['components'], except?: unknown): string[] {
  return Array.from(new Set(components
    .filter((component) => component !== except
      && component.role !== 'media'
      && intersection(component.box, box) >= OVERLAY_SHARE * component.box.width * component.box.height)
    .map((component) => component.role))).slice(0, 8)
}

/**
 * The photo spots of one analysed reference slide, largest first. `panel` is the slide's solid panel
 * as the compiled layout reconciled it (`compileLayout` moves it up to the body copy): a spot that
 * runs into it is cut at its top, as `mediaBox` is, so the key never covers the body panel and the
 * photo never lands under the body copy (review, 1 Oct).
 *
 * The fade is read from the analysis's gradient COMPONENTS as well as its treatments: the analysis
 * drops a gradient treatment whose box matches its pixel-measured panel (Design 3 slide 4: a gradient
 * from 0.55 to the foot, a "panel" from 0.585), so that slide's photo got no fade and ended on a hard
 * edge (staging run 3b546bef, slide 4).
 */
export function photoSpotsFromAnalysis(
  slide: Pick<ReferenceSlideAnalysis, 'components' | 'overlayTreatments' | 'backgroundTreatment'>,
  panel?: { type?: string; box?: Box },
): CarouselPhotoSpot[] {
  const panelTop = panel?.type === 'solid_panel' && panel.box ? panel.box.y : undefined
  const treatments = [
    ...(slide.overlayTreatments ?? []),
    ...(slide.backgroundTreatment ? [slide.backgroundTreatment] : []),
    ...referenceOverlayTreatments(slide.components),
  ]
  return slide.components
    .filter((component) => component.role === 'media'
      && component.evidence.confidence >= PHOTO_SPOT_MIN_CONFIDENCE
      && component.box.width * component.box.height >= PHOTO_SPOT_MIN_AREA)
    .sort((a, b) => b.box.width * b.box.height - a.box.width * a.box.height)
    .slice(0, MAX_PHOTO_SPOTS)
    .map((media) => {
      const overlayRoles = photoSpotOverlayRoles(media.box, slide.components, media)
      const box = panelTop !== undefined && media.box.y < panelTop && media.box.y + media.box.height > panelTop
        ? { ...media.box, height: panelTop - media.box.y }
        : media.box
      const { fade, scrims } = fadesFor(box, treatments)
      return { box, overlayRoles, ...(fade ? { fade } : {}), ...(scrims ? { scrims } : {}) }
    })
    // A spot the panel left as a sliver is no photo spot.
    .filter((spot) => spot.box.width * spot.box.height >= PHOTO_SPOT_MIN_AREA)
}

/**
 * Give a stored profile's layouts their photo spots from the analysis it already carries. Pure and
 * idempotent (a profile with no stored analysis, or whose spots already read as the analysis gives
 * them, comes back unchanged), so the cached-profile path can call it on every read. Spots are read
 * again even where the stored profile has some, so a set compiled under an older reading gets the
 * current one with no re-scan (the fade read from gradient components, staging 29 Sep).
 */
export function attachPhotoSpots(profile: CarouselStyleProfile): CarouselStyleProfile {
  if (!profile.referenceAnalysis) return profile
  let changed = false
  const referenceSequence = profile.referenceSequence.map((entry) => {
    if (!entry.layout) return entry
    const slide = profile.referenceAnalysis!.slides.find((candidate) => candidate.position === entry.position)
    if (!slide || slide.status !== 'analysed') return entry
    const photoSpots = photoSpotsFromAnalysis(slide, entry.layout.backgroundTreatment)
    if (entry.layout.photoSpots && JSON.stringify(entry.layout.photoSpots) === JSON.stringify(photoSpots)) return entry
    changed = true
    return { ...entry, layout: { ...entry.layout, photoSpots } }
  })
  return changed ? { ...profile, referenceSequence } : profile
}

/**
 * ENG-2412 — a style round with no story photo paints every picture area as a flat block of one
 * brand colour, on purpose (`NO_PHOTO_NOTE`). The analysis can then read that block as decoration
 * (Everflask's "Overpass", 26 Nov: its two content slides), and a slide drawn from it gets no
 * picture: the painter copies the flat block. On a slide we painted, a large solid decoration
 * block with no picture box of its own IS the picture box. Pure; `paintedPositions` are the
 * set positions (1-based) whose picture is one of our painted samples.
 */
export const PAINTED_PICTURE_BOX_MIN_AREA = 0.2
/** Words a picture box never holds: a block with these on it is a card behind the copy (a quote, a call to action). */
const COPY_ROLES = new Set(['headline', 'body', 'pill', 'footer'])
export function withPaintedPictureBoxes(profile: CarouselStyleProfile, paintedPositions: ReadonlySet<number>): CarouselStyleProfile {
  if (!profile.referenceAnalysis || paintedPositions.size === 0) return profile
  const changed = new Set<number>()
  const slides = profile.referenceAnalysis.slides.map((slide) => {
    if (!paintedPositions.has(slide.position) || slide.status !== 'analysed') return slide
    if (slide.components.some((component) => component.role === 'media')) return slide
    const block = slide.components
      .filter((component) => component.role === 'decoration'
        && component.fillMode === 'solid'
        && component.evidence.confidence >= PHOTO_SPOT_MIN_CONFIDENCE
        && component.box.width * component.box.height >= PAINTED_PICTURE_BOX_MIN_AREA
        && !slide.components.some((other) => COPY_ROLES.has(other.role) && intersection(other.box, component.box) >= OVERLAY_SHARE * other.box.width * other.box.height))
      .sort((a, b) => b.box.width * b.box.height - a.box.width * a.box.height)[0]
    if (!block) return slide
    changed.add(slide.position)
    return { ...slide, components: slide.components.map((component) => (component === block ? { ...component, role: 'media' as const } : component)) }
  })
  if (changed.size === 0) return profile
  const referenceSequence = profile.referenceSequence.map((entry) => {
    const slide = slides.find((candidate) => candidate.position === entry.position)
    if (!entry.layout || !slide || !changed.has(entry.position)) return entry
    const media = slide.components.find((component) => component.role === 'media')!
    return {
      ...entry,
      layout: { ...entry.layout, mediaBox: entry.layout.mediaBox ?? media.box, photoSpots: photoSpotsFromAnalysis(slide, entry.layout.backgroundTreatment) },
    }
  })
  return { ...profile, referenceAnalysis: { ...profile.referenceAnalysis, slides }, referenceSequence }
}

/** The photo spots of the reference at set position `position` (1-based, as manifests record it). */
export function referencePhotoSpots(profile: CarouselStyleProfile | undefined, position: number | undefined): CarouselPhotoSpot[] {
  if (!profile || position === undefined) return []
  return profile.referenceSequence.find((entry) => entry.position === position)?.layout?.photoSpots ?? []
}

/**
 * ENG-984 fix-up (staging, 2 Oct: Design 5's slide 2) — the smallest photo space a real photo is put
 * in: its SHORTER side, in slide pixels, at least this share of the slide's height (202 px on
 * 1080x1350). Design 5's second reference shows a photo over its top half, but the body panel cuts the
 * spot to the top 8% (1080x108), and the operator's photo went into that strip, barely visible.
 * Measured over 30 days of painted decks (prod, every workspace) and the staging A47 mirror: every
 * photo space under the line is a strip — 1080x108/109 (Design 5, slides 2 and 6), 272x46 (Aurum's
 * picture box) — and every real one clears it: the smallest are 242x235 (A47's picture box), 284x1350
 * (a column) and 413x309 (Saqib's inset photo), so none of those changes.
 */
export const PHOTO_SPACE_MIN_SIDE_SHARE = 0.15

/**
 * The line was measured on 4:5 slides, as 15% of 1350 px: 202 px. While the default was 3:4
 * (1080x1440) the same share of that taller slide was 216 px, so a copied look's four 210x315
 * arches on its cover all fell under it: no window, and the cover went to a bare template. The
 * slides only got taller, never wider, and a photo space is no smaller for that: the line stays
 * the measured 202 px, scaled with the slide's WIDTH. A new 4:5 slide and a stored 3:4 slide both
 * keep it.
 */
const PHOTO_SPACE_MIN_SIDE_OF_WIDTH = PHOTO_SPACE_MIN_SIDE_SHARE * LEGACY_CAROUSEL_RENDER_HEIGHT / CAROUSEL_RENDER_WIDTH

/** Is this photo space big enough to show a photo (`PHOTO_SPACE_MIN_SIDE_SHARE`, ENG-1977)? */
export function isUsablePhotoSpace(box: NormalizedBox, slide: { width: number; height: number }): boolean {
  return Math.min(box.width * slide.width, box.height * slide.height) >= PHOTO_SPACE_MIN_SIDE_OF_WIDTH * slide.width
}

/** ENG-2239 — a spot with at least this share of its area inside a larger spot is part of that one, not a window of its own. */
export const NESTED_PHOTO_SPOT_SHARE = 0.8

/**
 * ENG-2239 (staging, 21 Nov: Design 8) — a reference's photo spots, without those lying inside a larger one. Design 8's
 * template asked for a photo over the top 62% of the slide AND a second spot inside it; the painter painted the large
 * window cleanly (IoU 0.96), but a window inside a window of the same key can never be found on its own, so the slide
 * always failed the gate and fell back to the template. The inner spot is covered by the outer window. Order kept. PURE.
 */
export function withoutNestedPhotoSpots<T extends Pick<CarouselPhotoSpot, 'box'>>(spots: readonly T[]): T[] {
  const area = (box: NormalizedBox) => Math.max(0, box.width) * Math.max(0, box.height)
  const inside = (inner: NormalizedBox, outer: NormalizedBox) => {
    const width = Math.min(inner.x + inner.width, outer.x + outer.width) - Math.max(inner.x, outer.x)
    const height = Math.min(inner.y + inner.height, outer.y + outer.height) - Math.max(inner.y, outer.y)
    return width > 0 && height > 0 ? (width * height) / Math.max(1e-9, area(inner)) : 0
  }
  // Inside a larger spot, or a repeat of an earlier spot of the same size: either way not a window of its own.
  return spots.filter((spot, index) => !spots.some((other, otherIndex) => otherIndex !== index
    && (area(other.box) > area(spot.box) || (area(other.box) === area(spot.box) && otherIndex < index))
    && inside(spot.box, other.box) >= NESTED_PHOTO_SPOT_SHARE))
}

/**
 * ENG-1977 — the largest of a reference's photo spots: the one a photo goes in when none is big enough
 * to show it (`planPhotoSlides`), so the slide keeps the copied look. The desk sizes for the same one.
 */
export function largestPhotoSpot<T extends Pick<CarouselPhotoSpot, 'box'>>(spots: readonly T[]): T | undefined {
  return spots.reduce<T | undefined>((best, candidate) =>
    !best || candidate.box.width * candidate.box.height > best.box.width * best.box.height ? candidate : best, undefined)
}

/**
 * Each slide's photo window size in slide pixels, for the photo desk's size check: the first usable photo
 * spot, nested spots left out (the window the painter keys, as `planPhotoSlides`), of the reference the RAW
 * painter routes that slide to (the same routing its manifest will use), else the slide's measured picture box. Undefined for a slide with neither. `photoSpot` says
 * which: a slide whose reference shows a photograph needs a real one (Andre, 29 Sep), photo ask or not.
 * ENG-1893 — `spotCount`: how many real photos its photo spots big enough to show one take (a
 * stacked spot one per panel; 0 for a picture box). A stacked spot's window is its main panel: each
 * photo is checked at the size it will show.
 */
export function photoWindowSizes(params: {
  input: CarouselRenderInput
  styleCount: number
}): Map<number, { width: number; height: number; photoSpot: boolean; spotCount: number }> {
  const { input } = params
  const sizes = new Map<number, { width: number; height: number; photoSpot: boolean; spotCount: number }>()
  const manifests = params.styleCount > 0
    ? buildRawCarouselReferenceManifests({
        input,
        styleReferences: Array.from({ length: params.styleCount }, (_, index) => ({ url: `https://routing.invalid/${index + 1}` })),
      })
    : []
  input.slides.forEach((slide, index) => {
    const stylePosition = manifests[index]?.entries.find((entry) => entry.role === 'style')?.position
    const spots = referencePhotoSpots(input.styleProfile, stylePosition)
    // ENG-984 fix-up — a spot too small to show a photo (a strip) is not its window: the slide still
    // needs a real photo (its reference shows one), sized for the picture box it goes in instead
    // (`planPhotoSlides`), or for the strip as before when there is no box big enough either.
    // ENG-2239 review — the same windows the painter keys: a spot inside a larger one is not its own (`planPhotoSlides`).
    const usableSpots = withoutNestedPhotoSpots(spots.filter((candidate) => isUsablePhotoSpace(candidate.box, input)))
    const usable = usableSpots[0]
    const spot = usable?.panels?.[0] ?? usable?.box
    // The picture box of the SAME reference the painter is routed to (its key window goes there),
    // else, with no routing, the one the profile resolves for the slide.
    const routed = stylePosition === undefined
      ? undefined
      : input.styleProfile?.referenceSequence.find((entry) => entry.position === stylePosition)?.layout?.mediaBox
    // A strip slide's photo goes in the routed reference's box or the template (`planPhotoSlides`),
    // never another entry's box: only the routed one sizes it (review, round 1).
    const pictureBox = spots.length > 0 ? routed : routed ?? resolveCarouselReferenceEntry(input.styleProfile, slide)?.layout?.mediaBox
    const box = spot ?? (spots.length === 0 || (pictureBox && isUsablePhotoSpace(pictureBox, input)) ? pictureBox : largestPhotoSpot(spots)?.box)
    if (!box) return
    sizes.set(slide.position, {
      width: Math.max(1, Math.round(box.width * input.width)),
      height: Math.max(1, Math.round(box.height * input.height)),
      photoSpot: spots.length > 0,
      spotCount: photosForSpots(usableSpots),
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
