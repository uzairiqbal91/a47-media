/**
 * The ONE safe-area boundary for carousel text (ENG-416).
 *
 * Every render mode and every export path resolves its text geometry here, so a headline cannot
 * mean one rectangle in the layered compositor, a second in the AI prompt, and a third in the
 * PPTX/Canva document. The contract carries three things that used to be implicit:
 *
 *  1. a canvas SAFE AREA — deterministic 5% margins, replaced by a selected style reference's own
 *     measured insets when one exists (floored at 2.5%, capped at 15%);
 *  2. PROTECTED REGIONS — the workspace logo, header/date pills and inset figures. These are
 *     ADVISORY: a selected reference decides where a logo lives, and reshaping a text box around a
 *     detected mark would fight the reference. They travel to the AI prompt and the audit so an
 *     overlap is visible, and they never move a text slot;
 *  3. per-slot COPY BUDGETS derived from real font advances, so word/character limits are budgets
 *     the copy seam can enforce before render rather than prompt-only suggestions;
 *  4. ENG-1539 — Instagram's carousel safe zone (margins, the top-right "1/N" counter, and the
 *     extra bottom clear on a video slide). Generated style sets treat it as a hard limit. A set
 *     that already exists keeps its shipped geometry; the zone is advisory there. Reels do not
 *     use this — they already have `REEL_SAFE_RECT`.
 *
 * Deliberately PURE: no I/O, no model calls. Slot presence, word ranges and reference geometry
 * still come from `carousel-style-profile`; this module only resolves them against the canvas.
 * Verification of what a renderer actually painted lives in `carousel-safe-area-audit`.
 */
import {
  measureLineWidth,
  wrapTextToWidth,
  type OverlayTextWeight,
} from '@/lib/content/text-metrics'
import {
  CAROUSEL_3_4_RENDER_HEIGHT,
  CAROUSEL_RENDER_HEIGHT,
  CAROUSEL_RENDER_WIDTH,
  LEGACY_CAROUSEL_RENDER_HEIGHT,
} from '@/lib/content/carousel-render-contract'
import {
  DEFAULT_CAROUSEL_STYLE_PROFILE,
  resolveCarouselReferenceEntry,
  resolveCarouselSlideTextSlots,
  type CarouselArchetypeRole,
  type CarouselNormalizedBox,
  type CarouselReferenceLayout,
  type CarouselStyleProfile,
} from '@/lib/content/carousel-style-profile'
import { logoPlacementBox, type LogoPlacement } from '@/lib/brand/logo-placement'

export const CAROUSEL_SAFE_AREA_CONTRACT_VERSION = 2 as const

/**
 * Deterministic default when no style reference supplies its own geometry. 5% is the tightest
 * inset that still contains every default archetype slot, so turning enforcement on does not
 * silently reflow the layouts that already shipped.
 */
export const DEFAULT_CAROUSEL_SAFE_MARGINS = {
  top: 0.05,
  right: 0.05,
  bottom: 0.05,
  left: 0.05,
} as const

/** The ONE fallback logo box. The layered compositor, the editable document and the post-render
 *  reconstruction each used to spell their own — three placements for one brand mark. */
export const DEFAULT_CAROUSEL_LOGO_BOX = { x: 0.82, y: 0.04, width: 0.14, height: 0.12 } as const

/** A reference may inset its own composition, but never past this — a mis-scanned reference must
 *  not be able to squeeze the canvas down to a stripe. */
const MAX_REFERENCE_MARGIN = 0.15

/** …nor push copy to the bleed edge. A measured reference that sits closer than this is honoured
 *  only down to here, so a scan error cannot delete the margin entirely. Generated style sets
 *  raise this further to the Instagram zone below; an existing set does not. */
const MIN_REFERENCE_MARGIN = 0.025

/**
 * ENG-1539 — Instagram carousel safe zones, measured on the 1080×1350 frame.
 *
 * The side margin is 64 px. That also covers the ~34 px a 3:4 profile-grid crop takes off each
 * side of a 4:5 slide: (1080 − 1350×3/4) / 2 = 33.75. Top is 80 px, bottom is 64 px. The top-right
 * "1/N" counter is a separate keep-out (about 160×90), not part of the margin. A video slide inside
 * the carousel uses the same frame and keeps the bottom 120 px clear for the mute and tag icons.
 *
 * The pixel numbers are Instagram's chrome on a 1080-wide slide, so they stay the same on a taller
 * (3:4, 1080×1440) slide; the fractions are taken against the slide's own canvas.
 */
export const INSTAGRAM_CAROUSEL_SAFE_ZONE_VERSION = 1 as const

export const INSTAGRAM_CAROUSEL_FRAME = { width: 1080, height: 1350 } as const

/** About 34 px. The 64 px side margin covers it. */
export const INSTAGRAM_PROFILE_GRID_SIDE_CROP_PX = 34 as const

export const INSTAGRAM_CAROUSEL_MARGINS_PX = {
  top: 80,
  right: 64,
  bottom: 64,
  left: 64,
} as const

/** Top-right "1/N" counter, measured from the top-right corner of the frame. */
export const INSTAGRAM_CAROUSEL_COUNTER_PX = { width: 160, height: 90 } as const

/** Mute button and tag icons on a video slide inside a carousel. */
export const INSTAGRAM_CAROUSEL_VIDEO_BOTTOM_CLEAR_PX = 120 as const

export type InstagramSafeZoneEnforcement = 'hard' | 'advisory'

export interface InstagramCarouselFramePx {
  width: number
  height: number
  margins: { top: number; right: number; bottom: number; left: number }
  /** Top-left of the counter keep-out, in frame pixels. */
  counter: { x: number; y: number; width: number; height: number }
}

export interface InstagramCarouselSafeZone {
  version: typeof INSTAGRAM_CAROUSEL_SAFE_ZONE_VERSION
  /** `hard` for a generated style set. `advisory` for a set that already shipped. */
  enforcement: InstagramSafeZoneEnforcement
  videoSlide: boolean
  /** The pixel rules on the slide's canvas (the render canvas unless told otherwise). These are the numbers tests lock. */
  framePx: InstagramCarouselFramePx
  /** The same rules as fractions of that canvas. */
  margins: { top: number; right: number; bottom: number; left: number }
  safeArea: CarouselNormalizedBox
  counter: CarouselNormalizedBox
}

/** Generated style sets opt into the hard zone. Every other origin stays advisory. */
export function instagramSafeZoneEnforcement(
  origin: string | null | undefined,
): InstagramSafeZoneEnforcement {
  return origin === 'generated' ? 'hard' : 'advisory'
}

/** Anything reaching this far down is no longer a header element. */
const HEADER_ZONE_BOTTOM = 0.3

/** A media box covering this much of the canvas is the BACKGROUND field, not a figure — text is
 *  meant to sit on it, so protecting it would break every full-bleed overlay layout. */
const BACKGROUND_MEDIA_AREA = 0.7

export type CarouselTextSlotName = 'headline' | 'eyebrow' | 'body' | 'footer' | 'cta'

export type CarouselProtectedRegionKind =
  | 'logo'
  | 'date_pill'
  | 'media'
  | 'portrait'
  | 'chart'
  | 'document'

export type CarouselSlotAdjustment = 'clamped_to_safe_area' | 'cleared_slide_counter'

export type CarouselCopyLanguage = 'latin' | 'cjk'

export type CarouselSlotFitAction = 'fit' | 'rewrite' | 'drop_optional' | 'unfittable'

export interface CarouselSlotTypography {
  sizePx: number
  weight: number
  lineHeight: number
  letterSpacingEm: number
}

export interface CarouselCopyBudget {
  maxLines: number
  maxWords: number
  maxCharacters: number
  minFontSizePx: number
  measuredAtFontSizePx: number
  language: CarouselCopyLanguage
}

export interface CarouselProtectedRegion {
  id: string
  kind: CarouselProtectedRegionKind
  box: CarouselNormalizedBox
  source: 'reference_layout' | 'workspace_logo_default' | 'workspace_logo_setting'
  confidence: number | null
}

export interface CarouselResolvedTextSlot {
  name: CarouselTextSlotName
  presence: 'required' | 'optional' | 'forbidden'
  /** The region a renderer or exporter must use. Never wider than `requestedBox`. */
  box: CarouselNormalizedBox
  /** What the style profile asked for, before safe-area and protected-region resolution. */
  requestedBox: CarouselNormalizedBox
  align: 'left' | 'center' | 'right'
  verticalAlign: 'top' | 'center' | 'bottom'
  typography: CarouselSlotTypography
  budget: CarouselCopyBudget
  adjustments: CarouselSlotAdjustment[]
  /** Set when this slot is a second name for another slot's geometry (close CTA reuses body). */
  aliasOf?: CarouselTextSlotName
}

export interface CarouselSafeAreaContract {
  version: typeof CAROUSEL_SAFE_AREA_CONTRACT_VERSION
  canvas: { width: number; height: number }
  source: 'reference_layout' | 'archetype'
  margins: { top: number; right: number; bottom: number; left: number }
  safeArea: CarouselNormalizedBox
  /** ENG-1539. Always present. Hard limits move text; advisory zones only report. */
  instagram: InstagramCarouselSafeZone
  /** Union of the top-anchored protected regions, or null when the header carries nothing. */
  headerZone: CarouselNormalizedBox | null
  protectedRegions: CarouselProtectedRegion[]
  slots: Record<CarouselTextSlotName, CarouselResolvedTextSlot>
}

/** Minimum legible size per slot at the 1080x1350 reference canvas; scaled for other canvases. */
const MINIMUM_READABLE_FONT_PX: Record<CarouselTextSlotName, number> = {
  headline: 32,
  body: 24,
  eyebrow: 16,
  footer: 16,
  cta: 20,
}

/**
 * The smallest multiple of a slot's declared size the layered compositor will typeset before it
 * gives up and ellipsizes. Mirrors `layoutSlot`'s shrink loop in `carousel-satori-compositor.ts`
 * — a copy budget measured above this floor claims a slot holds less than the renderer can paint.
 */
export const RENDERER_SHRINK_FLOOR = 0.7

/** Mirrors `overlayWeight` in the satori text layer without importing the React/satori module. */
const metricWeight = (weight: number): OverlayTextWeight => (weight >= 600 ? 700 : 400)

const round6 = (value: number): number => Number(value.toFixed(6))

const normalizeBox = (box: CarouselNormalizedBox): CarouselNormalizedBox => ({
  x: round6(box.x),
  y: round6(box.y),
  width: round6(box.width),
  height: round6(box.height),
})

const right = (box: CarouselNormalizedBox): number => box.x + box.width
const bottom = (box: CarouselNormalizedBox): number => box.y + box.height
const area = (box: CarouselNormalizedBox): number => Math.max(0, box.width) * Math.max(0, box.height)

export function carouselBoxesOverlap(
  left: CarouselNormalizedBox,
  other: CarouselNormalizedBox,
  tolerance = 1e-6,
): boolean {
  return (
    left.x + tolerance < right(other) &&
    other.x + tolerance < right(left) &&
    left.y + tolerance < bottom(other) &&
    other.y + tolerance < bottom(left)
  )
}

/** The audit's allowance for touching edges (`evaluateCarouselSafeAreaFit`); the logo mover uses the same. */
export const CAROUSEL_PROTECTED_OVERLAP_TOLERANCE = 0.0005

/** Distance from the canvas edge a moved logo keeps — the same 4% the default and the setting use. */
const LOGO_EDGE_INSET = 0.04

/**
 * The ONE fit of a logo into its box (review, round 1, finding 13): at its own aspect ratio
 * (`logoAspect`, width / height of the logo FILE, as the stamp composites it), as large as the box
 * allows and never past either side — a tall or stacked mark at the box's HEIGHT, a wide one at its
 * width — and aligned inside it. In pixels; the stamp and the template use it directly, the painted
 * slide's masthead slot through {@link fitLogoInNormalizedBox}.
 */
export function fitLogoInBoxPx(
  box: { left: number; top: number; width: number; height: number },
  logoAspect: number,
  align: { x: 'left' | 'center' | 'right'; y: 'top' | 'center' | 'bottom' } = { x: 'center', y: 'center' },
): { left: number; top: number; width: number; height: number } {
  if (!(logoAspect > 0) || box.width <= 0 || box.height <= 0) return box
  const byHeight = box.height * logoAspect <= box.width
  const width = byHeight ? Math.max(1, Math.round(box.height * logoAspect)) : box.width
  const height = byHeight ? box.height : Math.max(1, Math.round(box.width / logoAspect))
  const spareX = box.width - width
  const spareY = box.height - height
  return {
    left: box.left + (align.x === 'left' ? 0 : align.x === 'right' ? spareX : Math.round(spareX / 2)),
    top: box.top + (align.y === 'top' ? 0 : align.y === 'bottom' ? spareY : Math.round(spareY / 2)),
    width,
    height,
  }
}

/** {@link fitLogoInBoxPx} on a normalized box of a `canvas`-sized slide, centred (as a measured slot is stamped). */
export function fitLogoInNormalizedBox(
  box: CarouselNormalizedBox,
  logoAspect: number,
  canvas: { width: number; height: number },
): CarouselNormalizedBox {
  if (!(logoAspect > 0) || box.width <= 0 || box.height <= 0) return box
  const px = fitLogoInBoxPx({
    left: Math.round(box.x * canvas.width),
    top: Math.round(box.y * canvas.height),
    width: Math.max(1, Math.round(box.width * canvas.width)),
    height: Math.max(1, Math.round(box.height * canvas.height)),
  }, logoAspect)
  const round = (value: number) => Math.round(value * 10_000) / 10_000
  return { x: round(px.left / canvas.width), y: round(px.top / canvas.height), width: round(px.width / canvas.width), height: round(px.height / canvas.height) }
}

export interface StampedLogoBox {
  /** Normalized 0–1 box the logo is fitted inside. */
  box: CarouselNormalizedBox
  /** Where the logo sits INSIDE the box once fitted at its own aspect ratio. */
  alignX: 'left' | 'center' | 'right'
  alignY: 'top' | 'center' | 'bottom'
  source: 'workspace_logo_setting' | 'reference_layout' | 'end_card' | 'workspace_logo_default'
  /** ENG-847 — the first choice would have covered text, so the logo went to the nearest free spot. */
  movedOffText: boolean
}

/**
 * Where a stamped workspace logo goes — the ONE answer for the compositor, the painted path, the
 * safe-area audit and the Canva export.
 *
 * First choice, in order: the brand's own `logoPlacement` (ENG-803, it wins); else the
 * reference's measured slot; else, on the brand end card, the ENG-759 centred mark at 2.5x; else
 * the corner default.
 *
 * ENG-847 — then the text. Torchlight 10's cover (staging variant `92dcbdd4`) has no measured logo
 * slot, so the logo fell to the top-right default, where the four-line headline runs: the pink mark
 * sat on the word "named" and QA held the piece (`text_overlaps_protected_region`). When the first
 * choice covers any of `avoid` (the text actually laid out or painted), the logo moves, at the same
 * size, to the nearest of the six edge positions that covers none. A first choice that covers no
 * text — an operator's placement included — is kept exactly. When every position covers text the
 * first choice stays, and the audit still reports the overlap.
 */
export function resolveStampedLogoBox(params: {
  logoPlacement?: LogoPlacement | null
  detectedBox?: CarouselNormalizedBox
  endCard?: boolean
  avoid?: readonly CarouselNormalizedBox[]
  /** ENG-1539 — a generated set's zone: every box the logo may take is moved inside it first. */
  instagram?: InstagramCarouselSafeZone | null
}): StampedLogoBox {
  const zone = params.instagram?.enforcement === 'hard' ? params.instagram : null
  const inZone = (box: CarouselNormalizedBox): CarouselNormalizedBox => (zone ? fitBoxInsideInstagramZone(box, zone) : box)
  const placed = params.logoPlacement ? logoPlacementBox(params.logoPlacement) : null
  const chosen: StampedLogoBox = placed
    ? { box: placed.box, alignX: placed.alignX, alignY: placed.alignY, source: 'workspace_logo_setting', movedOffText: false }
    : params.detectedBox
      ? { box: params.detectedBox, alignX: 'center', alignY: 'center', source: 'reference_layout', movedOffText: false }
      : params.endCard
        ? {
            box: {
              x: 0.5 - (DEFAULT_CAROUSEL_LOGO_BOX.width * 2.5) / 2,
              y: 0.3,
              width: DEFAULT_CAROUSEL_LOGO_BOX.width * 2.5,
              height: DEFAULT_CAROUSEL_LOGO_BOX.height * 2.5,
            },
            alignX: 'center',
            alignY: 'center',
            source: 'end_card',
            movedOffText: false,
          }
        : { box: { ...DEFAULT_CAROUSEL_LOGO_BOX }, alignX: 'center', alignY: 'center', source: 'workspace_logo_default', movedOffText: false }
  const first: StampedLogoBox = { ...chosen, box: inZone(chosen.box) }

  const avoid = (params.avoid ?? []).filter((box) => box.width > 0 && box.height > 0)
  const coversText = (box: CarouselNormalizedBox): boolean =>
    avoid.some((text) => carouselBoxesOverlap(box, text, CAROUSEL_PROTECTED_OVERLAP_TOLERANCE))
  if (!coversText(first.box)) return first

  return stampedLogoPlaces(first, params.instagram).find((place) => !coversText(place.box)) ?? first
}

/** ENG-847 — the six edge positions a stamped logo may move to, at its own size, the nearest first. */
export function stampedLogoPlaces(first: StampedLogoBox, instagram?: InstagramCarouselSafeZone | null): StampedLogoBox[] {
  const zone = instagram?.enforcement === 'hard' ? instagram : null
  const { width, height } = first.box
  const centre = { x: first.box.x + width / 2, y: first.box.y + height / 2 }
  const distance = (box: CarouselNormalizedBox): number =>
    Math.hypot(box.x + width / 2 - centre.x, box.y + height / 2 - centre.y)
  return (['top', 'bottom'] as const).flatMap((vertical) =>
    (['left', 'center', 'right'] as const).map((horizontal): StampedLogoBox => {
      const box = {
        x: horizontal === 'left' ? LOGO_EDGE_INSET : horizontal === 'right' ? 1 - LOGO_EDGE_INSET - width : 0.5 - width / 2,
        y: vertical === 'top' ? LOGO_EDGE_INSET : 1 - LOGO_EDGE_INSET - height,
        width,
        height,
      }
      return { box: zone ? fitBoxInsideInstagramZone(box, zone) : box, alignX: horizontal, alignY: vertical, source: first.source, movedOffText: true }
    }),
  )
    .filter((place) => place.box.x >= 0 && place.box.y >= 0)
    .sort((left, rightPlace) => distance(left.box) - distance(rightPlace.box))
}

/**
 * The contract with its logo region at the box the logo is actually stamped in, so the audit
 * judges the slide that ships. A contract with no logo region (no brand mark) is returned as is.
 */
export function withStampedLogoRegion(
  contract: CarouselSafeAreaContract,
  stamped: StampedLogoBox,
): CarouselSafeAreaContract {
  if (!contract.protectedRegions.some((region) => region.kind === 'logo')) return contract
  return {
    ...contract,
    protectedRegions: contract.protectedRegions.map((region) =>
      region.kind === 'logo' ? { ...region, box: normalizeBox(stamped.box) } : region,
    ),
  }
}

export function carouselBoxInside(
  box: CarouselNormalizedBox,
  bounds: CarouselNormalizedBox,
  tolerance = 0.002,
): boolean {
  return (
    box.x >= bounds.x - tolerance &&
    box.y >= bounds.y - tolerance &&
    right(box) <= right(bounds) + tolerance &&
    bottom(box) <= bottom(bounds) + tolerance
  )
}

function clampInto(
  box: CarouselNormalizedBox,
  bounds: CarouselNormalizedBox,
): CarouselNormalizedBox {
  const x = Math.min(Math.max(box.x, bounds.x), right(bounds))
  const y = Math.min(Math.max(box.y, bounds.y), bottom(bounds))
  return normalizeBox({
    x,
    y,
    width: Math.max(0, Math.min(right(box), right(bounds)) - x),
    height: Math.max(0, Math.min(bottom(box), bottom(bounds)) - y),
  })
}

function unionBox(boxes: CarouselNormalizedBox[]): CarouselNormalizedBox | null {
  if (boxes.length === 0) return null
  const x = Math.min(...boxes.map((box) => box.x))
  const y = Math.min(...boxes.map((box) => box.y))
  return normalizeBox({
    x,
    y,
    width: Math.max(...boxes.map(right)) - x,
    height: Math.max(...boxes.map(bottom)) - y,
  })
}

const CJK_PATTERN = /[぀-ヿ㐀-䶿一-鿿가-힯豈-﫿]/u

export function resolveCarouselCopyLanguage(...samples: Array<string | undefined>): CarouselCopyLanguage {
  const text = samples.filter(Boolean).join(' ')
  if (!text.trim()) return 'latin'
  const cjk = [...text].filter((character) => CJK_PATTERN.test(character)).length
  const letters = [...text].filter((character) => /\p{L}/u.test(character)).length
  return letters > 0 && cjk / letters >= 0.3 ? 'cjk' : 'latin'
}

/** Representative run used to measure an average glyph advance for the resolved script. */
const LATIN_SAMPLE = 'the quick brown fox jumps over a lazy dog THE QUICK BROWN FOX'
const CJK_SAMPLE = '文字組版見本測定'
/** Mean characters consumed per Latin word including its trailing space. */
const LATIN_CHARS_PER_WORD = 6
/** Spaceless scripts pack roughly two characters per meaning unit. */
const CJK_CHARS_PER_WORD = 2

/** The same ratio the budget used, so a caller reconstructing characters from words agrees with it. */
export function carouselCharactersPerWord(language: CarouselCopyLanguage): number {
  return language === 'cjk' ? CJK_CHARS_PER_WORD : LATIN_CHARS_PER_WORD
}

function averageAdvancePx(
  language: CarouselCopyLanguage,
  typography: CarouselSlotTypography,
  sizePx: number,
): number {
  const sample = language === 'cjk' ? CJK_SAMPLE : LATIN_SAMPLE
  const width = measureLineWidth(
    sample,
    sizePx,
    metricWeight(typography.weight),
    typography.letterSpacingEm * sizePx,
  )
  return Math.max(1, width / [...sample].length)
}

export function deriveCarouselCopyBudget(params: {
  box: CarouselNormalizedBox
  canvas: { width: number; height: number }
  typography: CarouselSlotTypography
  language?: CarouselCopyLanguage
  contractMaxLines?: number
  minFontSizePx?: number
  /**
   * The smallest fraction of the declared size the SLOT'S renderer will shrink to before
   * ellipsizing. Only the layered compositor's headline and body run `layoutSlot`'s shrink loop;
   * the eyebrow, footer and CTA are painted at their declared size by the HTML preview and the
   * PPTX/Canva export, so for them capacity really is measured at `typography.sizePx` and the
   * default of 1 is correct. Widening those would re-open the ENG-416 defect: the 190-character
   * source line fits a footer budget measured at 0.7x, and that overflow is the thing this
   * contract exists to catch.
   */
  shrinkFloor?: number
}): CarouselCopyBudget {
  const language = params.language ?? 'latin'
  const widthPx = params.box.width * params.canvas.width
  const heightPx = params.box.height * params.canvas.height
  // Capacity is what the SLOT'S RENDERER can achieve, not what the declared size happens to
  // yield. Where the compositor shrink-fits (headline, body) it drops to `shrinkFloor` before it
  // ever ellipsizes, so measuring at `typography.sizePx` under-reports a slot it would have
  // fitted by shrinking.
  //
  // Measured on the DEFAULT profile before this was applied: the cover body slot (67.5px tall,
  // declared 34px/1.35) budgeted ONE line where two fit at the shrink floor, taking the cover's
  // body copy from a declared 3 lines to 1 — 7 words, 43 characters. The cover headline went
  // 5 -> 3 the same way. That is a copy regression on every default-profile carousel, not a safe
  // area gain: the box was always big enough, the measurement was taken at the wrong size.
  //
  // `shrinkFloor` defaults to 1 so a slot nobody shrinks keeps its honest, tighter budget.
  // Readability still wins where it is stricter than the floor.
  const fitSizePx = Math.max(
    Math.min(params.minFontSizePx ?? params.typography.sizePx, params.typography.sizePx),
    params.typography.sizePx * (params.shrinkFloor ?? 1),
  )
  const lineHeightPx = Math.max(1, fitSizePx * params.typography.lineHeight)
  const geometricLines = Math.max(0, Math.floor(heightPx / lineHeightPx))
  const maxLines = Math.max(
    geometricLines > 0 ? 1 : 0,
    Math.min(geometricLines, params.contractMaxLines ?? geometricLines),
  )
  const charsPerLine = Math.max(
    0,
    Math.floor(widthPx / averageAdvancePx(language, params.typography, fitSizePx)),
  )
  const maxCharacters = maxLines * charsPerLine
  const charsPerWord = language === 'cjk' ? CJK_CHARS_PER_WORD : LATIN_CHARS_PER_WORD
  return {
    maxLines,
    maxWords: Math.max(0, Math.floor(maxCharacters / charsPerWord)),
    maxCharacters,
    minFontSizePx: params.minFontSizePx ?? Math.min(params.typography.sizePx, 16),
    measuredAtFontSizePx: params.typography.sizePx,
    language,
  }
}

/**
 * The minimums were set on the 4:5 canvas. A 3:4 slide is the same 1080 wide and is read at the
 * same size on a phone, so it keeps them. A Graphic of another shape still scales from 4:5.
 */
function scaledMinimum(name: CarouselTextSlotName, canvas: { height: number }): number {
  const unscaled = canvas.height === CAROUSEL_RENDER_HEIGHT || canvas.height === CAROUSEL_3_4_RENDER_HEIGHT
  const scale = unscaled ? 1 : canvas.height / LEGACY_CAROUSEL_RENDER_HEIGHT
  return Math.max(10, Math.round(MINIMUM_READABLE_FONT_PX[name] * scale))
}

function slotTypography(
  slotTypographyValue: { sizePx: number; weight: number; lineHeight: number; letterSpacingEm: number } | undefined,
  fallback: CarouselSlotTypography,
): CarouselSlotTypography {
  if (!slotTypographyValue) return fallback
  return {
    sizePx: slotTypographyValue.sizePx,
    weight: slotTypographyValue.weight,
    lineHeight: slotTypographyValue.lineHeight,
    letterSpacingEm: slotTypographyValue.letterSpacingEm ?? 0,
  }
}

function protectedRegionsFor(params: {
  layout: CarouselReferenceLayout | undefined
  hasBrandMark: boolean
  logoPlacement?: LogoPlacement | null
  /** ENG-1539 — a generated set's logo is placed inside the zone, as `resolveStampedLogoBox` stamps it. */
  instagram?: InstagramCarouselSafeZone
}): CarouselProtectedRegion[] {
  const regions: CarouselProtectedRegion[] = []
  const { layout } = params
  const zone = params.instagram?.enforcement === 'hard' ? params.instagram : null
  const logoBox = (box: CarouselNormalizedBox): CarouselNormalizedBox => (zone ? fitBoxInsideInstagramZone(box, zone) : box)

  // ENG-803 — the brand's own setting wins over the reference's slot: the logo is drawn THERE.
  if (params.hasBrandMark && params.logoPlacement) {
    regions.push({
      id: 'logo',
      kind: 'logo',
      box: logoBox(normalizeBox(logoPlacementBox(params.logoPlacement).box)),
      source: 'workspace_logo_setting',
      confidence: null,
    })
  } else if (layout?.logoSlot) {
    regions.push({
      id: 'logo',
      kind: 'logo',
      box: logoBox(normalizeBox(layout.logoSlot.box)),
      source: 'reference_layout',
      confidence: layout.logoSlot.confidence,
    })
  } else if (params.hasBrandMark) {
    regions.push({
      id: 'logo',
      kind: 'logo',
      box: logoBox(normalizeBox(DEFAULT_CAROUSEL_LOGO_BOX)),
      source: 'workspace_logo_default',
      confidence: null,
    })
  }

  if (layout?.dateBadge) {
    regions.push({
      id: 'date_pill',
      kind: 'date_pill',
      box: normalizeBox(layout.dateBadge.box),
      source: 'reference_layout',
      confidence: layout.dateBadge.confidence,
    })
  }

  if (layout?.mediaBox && area(layout.mediaBox) < BACKGROUND_MEDIA_AREA) {
    regions.push({
      id: 'media',
      kind: 'media',
      box: normalizeBox(layout.mediaBox),
      source: 'reference_layout',
      confidence: layout.confidence,
    })
  }

  for (const element of layout?.semanticElements ?? []) {
    const kind: CarouselProtectedRegionKind | null =
      element.kind === 'person_portrait' ? 'portrait'
        : element.role === 'figure' ? 'chart'
          : element.role === 'screenshot' ? 'media'
            : element.role === 'document' ? 'document'
              : element.role === 'pill' ? 'date_pill'
                : null
    if (!kind) continue
    if (area(element.box) >= BACKGROUND_MEDIA_AREA) continue
    regions.push({
      id: element.componentId,
      kind,
      box: normalizeBox(element.box),
      source: 'reference_layout',
      confidence: element.confidence,
    })
  }

  // One brand mark, one region: a reference logo slot and the workspace default never both apply.
  const seen = new Set<string>()
  return regions.filter((region) => {
    const key = `${region.kind}:${region.box.x}:${region.box.y}:${region.box.width}:${region.box.height}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

/** Fractions of the canvas. `round6` so a prompt's `Math.round(fraction × canvas)` lands on the pixel. */
function instagramMarginFraction(px: number, span: number): number {
  return round6(px / span)
}

/**
 * The Instagram carousel zone for one slide. Pure. The pixel numbers live here once; the painter
 * prompt and the layout checks both read this object.
 */
export function resolveInstagramCarouselSafeZone(params: {
  enforcement?: InstagramSafeZoneEnforcement
  videoSlide?: boolean
  /** The slide's canvas. Absent: the new carousel render canvas (1080×1350). Same pixel margins on a 3:4 slide. */
  canvas?: { width: number; height: number }
} = {}): InstagramCarouselSafeZone {
  const videoSlide = params.videoSlide ?? false
  const frame = params.canvas && params.canvas.width > 0 && params.canvas.height > 0
    ? { width: params.canvas.width, height: params.canvas.height }
    : { width: CAROUSEL_RENDER_WIDTH, height: CAROUSEL_RENDER_HEIGHT }
  const marginsPx = {
    top: INSTAGRAM_CAROUSEL_MARGINS_PX.top,
    right: INSTAGRAM_CAROUSEL_MARGINS_PX.right,
    bottom: videoSlide ? INSTAGRAM_CAROUSEL_VIDEO_BOTTOM_CLEAR_PX : INSTAGRAM_CAROUSEL_MARGINS_PX.bottom,
    left: INSTAGRAM_CAROUSEL_MARGINS_PX.left,
  }
  const counter = {
    x: frame.width - INSTAGRAM_CAROUSEL_COUNTER_PX.width,
    y: 0,
    width: INSTAGRAM_CAROUSEL_COUNTER_PX.width,
    height: INSTAGRAM_CAROUSEL_COUNTER_PX.height,
  }
  const margins = {
    top: instagramMarginFraction(marginsPx.top, frame.height),
    right: instagramMarginFraction(marginsPx.right, frame.width),
    bottom: instagramMarginFraction(marginsPx.bottom, frame.height),
    left: instagramMarginFraction(marginsPx.left, frame.width),
  }
  return {
    version: INSTAGRAM_CAROUSEL_SAFE_ZONE_VERSION,
    enforcement: params.enforcement ?? 'advisory',
    videoSlide,
    framePx: {
      width: frame.width,
      height: frame.height,
      margins: marginsPx,
      counter,
    },
    margins,
    safeArea: normalizeBox({
      x: margins.left,
      y: margins.top,
      width: 1 - margins.left - margins.right,
      height: 1 - margins.top - margins.bottom,
    }),
    counter: normalizeBox({
      x: instagramMarginFraction(counter.x, frame.width),
      y: 0,
      width: instagramMarginFraction(counter.width, frame.width),
      height: instagramMarginFraction(counter.height, frame.height),
    }),
  }
}

/**
 * A logo box moved (same size where it fits) inside the zone and below the slide counter. Only a
 * generated set asks for this; an existing set keeps its logo where it always was. Pure.
 */
export function fitBoxInsideInstagramZone(
  box: CarouselNormalizedBox,
  zone: InstagramCarouselSafeZone,
): CarouselNormalizedBox {
  const safe = zone.safeArea
  const width = Math.min(box.width, safe.width)
  const height = Math.min(box.height, safe.height)
  let x = Math.min(Math.max(box.x, safe.x), right(safe) - width)
  let y = Math.min(Math.max(box.y, safe.y), bottom(safe) - height)
  const moved = { x, y, width, height }
  if (carouselBoxesOverlap(moved, zone.counter)) {
    // Below the counter when there is room; else to its left.
    const below = bottom(zone.counter)
    if (below + height <= bottom(safe)) y = below
    else x = Math.max(safe.x, zone.counter.x - width)
  }
  return normalizeBox({ x: round6(x), y: round6(y), width: round6(width), height: round6(height) })
}

/**
 * What the painter is told, in the frame's own pixels. Advisory sets keep their existing safe-area
 * sentence; this block is the platform rule beside it. Generated sets are told it is a hard limit.
 */
export function formatInstagramSafeZonePrompt(zone: InstagramCarouselSafeZone): string {
  const { margins, counter, width, height } = zone.framePx
  // The profile-grid crop is a 4:5 slide's problem; a 3:4 slide is the grid's own shape.
  const gridCrop = Math.abs(height / width - 1.25) < 0.01
    ? ` The side margin also covers the ~${INSTAGRAM_PROFILE_GRID_SIDE_CROP_PX}px the 3:4 profile grid cuts from each side.`
    : ''
  const video = zone.videoSlide
    ? `\n- This is a video slide inside the carousel: keep the bottom ${margins.bottom}px clear of text and the logo so the mute button and tag icons do not cover them.`
    : ''
  const authority = zone.enforcement === 'hard'
    ? '- This is a generated style set. These zones are a hard limit: every glyph and the logo stay inside them.'
    : '- This style set already exists, so these zones are advisory. The TEXT SAFE AREA above is still the limit that fails a slide; keep to these zones when the reference allows it.'
  return `INSTAGRAM SAFE ZONE — ${zone.enforcement === 'hard' ? 'HARD LIMIT' : 'ADVISORY'} (v${zone.version}):
- On this ${width}×${height} carousel slide keep at least ${margins.top}px clear at the top, ${margins.right}px on the right, ${margins.bottom}px at the bottom and ${margins.left}px on the left.${gridCrop}
- Instagram draws its own slide counter in the top-right corner, ${counter.width}×${counter.height}px at x ${counter.x}, y ${counter.y}. ${zone.enforcement === 'hard'
    ? 'Keep that area clear of text and the logo, and do not paint a counter of your own.'
    : "Keep text clear of it where the reference allows; a page number the reference itself shows stays as the reference has it."}${video}
${authority}`
}

/**
 * Pull a box off the top-right counter, giving up the smaller share of the box: a wide box that only
 * grazes the counter's lower edge drops below it (losing a sliver of height); a box that runs deep
 * beside the counter loses its right end instead; a box that sits in the counter drops below it.
 */
function excludeSlideCounter(
  box: CarouselNormalizedBox,
  counter: CarouselNormalizedBox,
): CarouselNormalizedBox {
  if (!carouselBoxesOverlap(box, counter)) return box
  const y = round6(Math.max(box.y, bottom(counter)))
  const lowered = normalizeBox({ x: box.x, y, width: box.width, height: Math.max(0, bottom(box) - y) })
  const roomOnLeft = round6(counter.x - box.x)
  if (roomOnLeft < 0.05) return lowered
  const narrowed = normalizeBox({ ...box, width: roomOnLeft })
  const heightLost = box.height > 0 ? (box.height - lowered.height) / box.height : 1
  const widthLost = box.width > 0 ? (box.width - narrowed.width) / box.width : 1
  return heightLost < widthLost ? lowered : narrowed
}

/**
 * The safe area is the HARD boundary; protected regions are not.
 *
 * An earlier pass carved text boxes away from the detected logo. That was wrong: the selected
 * reference is what decides where a mark sits, and a carve fought it — narrowing headlines on
 * layouts the reference had already composed. Overlap is reported, never resolved by moving copy.
 * The slide counter is the exception, and only for a generated set: that keep-out is a platform
 * limit, not a reference's logo placement.
 */
function resolveSlotBox(params: {
  requested: CarouselNormalizedBox
  safeArea: CarouselNormalizedBox
  counter?: CarouselNormalizedBox | null
}): { box: CarouselNormalizedBox; adjustments: CarouselSlotAdjustment[] } {
  const adjustments: CarouselSlotAdjustment[] = []
  const requested = normalizeBox(params.requested)
  let box = clampInto(requested, params.safeArea)
  if (
    box.x !== requested.x || box.y !== requested.y ||
    box.width !== requested.width || box.height !== requested.height
  ) {
    adjustments.push('clamped_to_safe_area')
  }
  if (params.counter) {
    const cleared = excludeSlideCounter(box, params.counter)
    if (
      cleared.x !== box.x || cleared.y !== box.y ||
      cleared.width !== box.width || cleared.height !== box.height
    ) {
      adjustments.push('cleared_slide_counter')
      box = cleared
    }
  }

  return { box, adjustments }
}

/**
 * A stored profile can predate the archetype set (legacy carousels, hand-built fixtures) and
 * resolve to no archetype at all. The safe area must still exist: an export that throws here
 * would lose the whole editable document over geometry it could have defaulted.
 */
function resolveSlotsWithFallback(
  profile: CarouselStyleProfile,
  slide: Parameters<typeof resolveCarouselSlideTextSlots>[1],
): ReturnType<typeof resolveCarouselSlideTextSlots> {
  try {
    const resolved = resolveCarouselSlideTextSlots(profile, slide)
    if (resolved.archetype) return resolved
  } catch {
    // fall through to the deterministic default
  }
  return resolveCarouselSlideTextSlots(DEFAULT_CAROUSEL_STYLE_PROFILE, slide)
}

/**
 * Resolve the safe area, protected regions and per-slot text boxes for ONE slide.
 *
 * Callers: the AI whole-slide prompt, the layered/satori compositor, the preview HTML, the
 * editable document (PPTX + Canva) and the post-render reconstruction. They must all read this,
 * never re-derive geometry of their own.
 */
export function resolveCarouselSafeAreaContract(params: {
  profile: CarouselStyleProfile
  slide: {
    position: number
    kind: string
    resolvedImageUrl?: string
    styleArchetypeId?: string
    styleArchetypeRole?: CarouselArchetypeRole
    /** ENG-1539 — video page inside a carousel (mute and tag icons). */
    videoSlide?: boolean
  }
  canvas?: { width: number; height: number }
  hasBrandMark?: boolean
  /** ENG-803 — the brand's logo setting; when set (with a brand mark) it is the logo's region. */
  logoPlacement?: LogoPlacement | null
  /** Sample of the copy that will be placed; picks the script the budgets are measured in. */
  copySample?: string
  /**
   * ENG-1539 — overrides the profile. Absent: `profile.safeZoneEnforcement`, or advisory.
   * Advisory does not move a layout that already shipped.
   */
  instagramEnforcement?: InstagramSafeZoneEnforcement
  /** ENG-1539 — a video page inside the carousel. Absent: `slide.videoSlide`. */
  videoSlide?: boolean
}): CarouselSafeAreaContract {
  const canvas = params.canvas ?? { width: CAROUSEL_RENDER_WIDTH, height: CAROUSEL_RENDER_HEIGHT }
  const slots = resolveSlotsWithFallback(params.profile, params.slide)
  const layout = (() => {
    try { return resolveCarouselReferenceEntry(params.profile, params.slide)?.layout } catch { return undefined }
  })()
  const source = slots.source
  const language = resolveCarouselCopyLanguage(params.copySample)

  const headlineRequested = normalizeBox(slots.headline.box)
  const bodyRequested = normalizeBox(slots.body.box)

  // A style reference may inset its composition further than the deterministic default. Include
  // the resolved slots themselves so a reference that describes ONLY a headline cannot squeeze
  // the archetype's body slot with a margin derived from a box the body never asked for.
  const referenceBoxes = source === 'reference_layout'
    ? [
        headlineRequested,
        bodyRequested,
        ...(layout?.sourceFooter ? [normalizeBox(layout.sourceFooter.box)] : []),
        ...(layout?.dateBadge ? [normalizeBox(layout.dateBadge.box)] : []),
      ]
    : []
  const referenceUnion = unionBox(referenceBoxes)
  // A measured reference REPLACES the deterministic default rather than being clipped by it: a
  // detected source footer 3% off the bottom is a design decision, and cropping it to the generic
  // 5% margin would crush the very geometry the reference was selected for. The floor and ceiling
  // are the only things a scan cannot argue with.
  const fromReference = (candidate: number): number =>
    round6(Math.min(MAX_REFERENCE_MARGIN, Math.max(MIN_REFERENCE_MARGIN, candidate)))
  const styleMargins = referenceUnion
    ? {
        top: fromReference(referenceUnion.y),
        right: fromReference(1 - right(referenceUnion)),
        bottom: fromReference(1 - bottom(referenceUnion)),
        left: fromReference(referenceUnion.x),
      }
    : { ...DEFAULT_CAROUSEL_SAFE_MARGINS }
  const videoSlide = params.videoSlide ?? params.slide.videoSlide ?? false
  const instagram = resolveInstagramCarouselSafeZone({
    enforcement: params.instagramEnforcement ?? params.profile.safeZoneEnforcement ?? 'advisory',
    videoSlide,
    canvas,
  })
  // A generated set cannot sit closer to the edge than Instagram allows. An existing set keeps
  // the margins it already shipped; the zone stays on the contract as advisory.
  const margins = instagram.enforcement === 'hard'
    ? {
        top: round6(Math.max(styleMargins.top, instagram.margins.top)),
        right: round6(Math.max(styleMargins.right, instagram.margins.right)),
        bottom: round6(Math.max(styleMargins.bottom, instagram.margins.bottom)),
        left: round6(Math.max(styleMargins.left, instagram.margins.left)),
      }
    : styleMargins
  const safeArea = normalizeBox({
    x: margins.left,
    y: margins.top,
    width: 1 - margins.left - margins.right,
    height: 1 - margins.top - margins.bottom,
  })

  const protectedRegions = protectedRegionsFor({
    layout,
    hasBrandMark: params.hasBrandMark ?? false,
    logoPlacement: params.logoPlacement,
    instagram,
  })
  const headerZone = unionBox(
    protectedRegions.filter((region) => bottom(region.box) <= HEADER_ZONE_BOTTOM).map((region) => region.box),
  )

  const archetype = slots.archetype
  const resolve = (
    name: CarouselTextSlotName,
    requested: CarouselNormalizedBox,
    presence: CarouselResolvedTextSlot['presence'],
    align: CarouselResolvedTextSlot['align'],
    verticalAlign: CarouselResolvedTextSlot['verticalAlign'],
    typography: CarouselSlotTypography,
    contractMaxLines: number | undefined,
    aliasOf?: CarouselTextSlotName,
  ): CarouselResolvedTextSlot => {
    const resolved = resolveSlotBox({
      requested,
      safeArea,
      counter: instagram.enforcement === 'hard' ? instagram.counter : null,
    })
    return {
      name,
      presence,
      box: resolved.box,
      requestedBox: normalizeBox(requested),
      align,
      verticalAlign,
      typography,
      adjustments: resolved.adjustments,
      budget: deriveCarouselCopyBudget({
        box: resolved.box,
        canvas,
        typography,
        language,
        contractMaxLines,
        minFontSizePx: scaledMinimum(name, canvas),
        // Only these two run the compositor's shrink loop (`layoutSlot`); every other slot is
        // painted at its declared size, so its capacity must be measured there.
        shrinkFloor: name === 'headline' || name === 'body' ? RENDERER_SHRINK_FLOOR : 1,
      }),
      ...(aliasOf ? { aliasOf } : {}),
    }
  }

  const headlineTypography = slotTypography(slots.headline.typography, {
    sizePx: archetype.headingSizePx,
    weight: archetype.headingWeight,
    lineHeight: archetype.headingLineHeight,
    letterSpacingEm: 0,
  })
  const bodyTypography = slotTypography(slots.body.typography, {
    sizePx: 34,
    weight: archetype.bodyWeight,
    lineHeight: 1.35,
    letterSpacingEm: 0,
  })

  const headline = resolve(
    'headline', headlineRequested, slots.headline.presence, slots.headline.align,
    slots.headline.verticalAlign, headlineTypography, slots.headline.maxLines,
  )
  const body = resolve(
    'body', bodyRequested, slots.body.presence, slots.body.align,
    slots.body.verticalAlign, bodyTypography, slots.body.maxLines,
  )

  // The eyebrow sits in the strip above the headline. When the headline already starts at the
  // safe margin there is no strip, and the layout genuinely has no eyebrow slot.
  const eyebrowHeight = round6(Math.min(0.04, Math.max(0, headline.box.y - safeArea.y)))
  const eyebrow = resolve(
    'eyebrow',
    { x: headline.box.x, y: round6(headline.box.y - eyebrowHeight), width: headline.box.width, height: eyebrowHeight },
    eyebrowHeight >= 0.02 ? 'optional' : 'forbidden',
    headline.align, 'bottom',
    { sizePx: 23, weight: 700, lineHeight: 1, letterSpacingEm: 0 },
    1,
  )

  // The footer owns the bottom band of the safe area. It is NOT pushed below the body slot: a
  // source line that will not fit inside the safe area used to be placed under it, off the safe
  // region entirely. When a body slot reaches into this band the audit reports the collision for
  // a human — it does not resolve it by moving copy off the canvas.
  const referenceFooter = layout?.sourceFooter
  const footerRequested = referenceFooter
    ? normalizeBox(referenceFooter.box)
    : normalizeBox({
        x: safeArea.x,
        y: round6(bottom(safeArea) - 0.035),
        width: safeArea.width,
        height: 0.035,
      })
  const footer = resolve(
    'footer', footerRequested,
    footerRequested.height >= 0.02 ? 'optional' : 'forbidden',
    referenceFooter?.align ?? 'left', 'bottom',
    slotTypography(referenceFooter?.typography, { sizePx: 18, weight: 400, lineHeight: 1.2, letterSpacingEm: 0 }),
    2,
  )

  // A CTA is its own region only when the reference marked one; otherwise a closing slide's CTA
  // IS its body copy, and must not be enforced as a second overlapping box.
  const ctaElement = layout?.semanticElements?.find((element) => element.kind === 'cta_copy')
  const cta = ctaElement
    ? resolve(
        'cta', normalizeBox(ctaElement.box), 'optional', body.align, 'center', bodyTypography, undefined,
      )
    : archetype.role === 'close_cta'
      ? { ...resolve('cta', bodyRequested, slots.body.presence === 'forbidden' ? 'forbidden' : 'optional', body.align, body.verticalAlign, bodyTypography, slots.body.maxLines, 'body') }
      : resolve('cta', bodyRequested, 'forbidden', body.align, body.verticalAlign, bodyTypography, slots.body.maxLines, 'body')

  return {
    version: CAROUSEL_SAFE_AREA_CONTRACT_VERSION,
    canvas,
    source,
    margins,
    safeArea,
    instagram,
    headerZone,
    protectedRegions,
    slots: { headline, eyebrow, body, footer, cta },
  }
}

/**
 * ENG-711 — the canvas a provider ACTUALLY paints on, when it cannot paint 4:5.
 *
 * GPT Image has no 4:5; the provider boundary sends 3:4 and the renderer centre-crops the result
 * to 1080x1350 (`render-ai-reference-carousel.ts`). A 3:4 image scaled to 1080 wide is 1440 tall,
 * so the crop removes 45 px from the top AND the bottom of whatever the model painted — while the
 * prompt was describing a 1080x1350 canvas with 54 px margins that the model never had. A model
 * that kept the promised 5% on its own canvas was left with ~13 px after the crop; measured over
 * seven days (2026-09-10 → 16, 343 slides), 35% had text inside the bottom margin and 15% had a
 * word cut through.
 *
 * This projects the contract's margins onto the taller provider canvas so that, AFTER the crop, the
 * text lands inside the contract: each vertical margin becomes the crop share plus the contract
 * margin scaled to the shorter height. The contract itself is untouched — the compositor, the audit
 * and every export still read one boundary; only the sentence sent to a provider changes.
 *
 * A provider whose canvas is not taller than the target (Seedream paints 4:5 exactly) gets the
 * contract back unchanged with a zero crop — the projection is the identity, and a prompt built for
 * GPT Image that lands on a Seedream fallback is merely a little conservative, never wrong.
 *
 * A new carousel is 4:5, and GPT Image still paints 3:4, so 45px is cropped off each end of that
 * paint. A 4:5 Graphic on a provider that already paints 4:5 is unchanged.
 */
export const GPT_IMAGE_PROVIDER_ASPECT = { width: 3, height: 4 } as const

export interface ProviderCanvasProjection {
  /** The provider canvas in pixels at the target's width (1080x1440 for 3:4). */
  canvasPx: { width: number; height: number }
  /** Margins expressed as fractions of the PROVIDER canvas. */
  margins: CarouselSafeAreaContract['margins']
  /** Rows removed from each of the top and bottom by the centre crop, in provider pixels. */
  cropPx: number
  /** The same crop as a fraction of the provider height. */
  cropShare: number
}

export function projectSafeMarginsOntoProviderCanvas(params: {
  margins: CarouselSafeAreaContract['margins']
  canvas: { width: number; height: number }
  providerAspect: { width: number; height: number }
}): ProviderCanvasProjection {
  const { margins, canvas, providerAspect } = params
  const providerHeight = Math.round((canvas.width * providerAspect.height) / providerAspect.width)
  if (providerHeight <= canvas.height) {
    return { canvasPx: { ...canvas }, margins: { ...margins }, cropPx: 0, cropShare: 0 }
  }
  const heightShare = canvas.height / providerHeight
  const cropShare = (1 - heightShare) / 2
  return {
    canvasPx: { width: canvas.width, height: providerHeight },
    margins: {
      top: round6(cropShare + margins.top * heightShare),
      bottom: round6(cropShare + margins.bottom * heightShare),
      left: margins.left,
      right: margins.right,
    },
    cropPx: Math.round(cropShare * providerHeight),
    cropShare: round6(cropShare),
  }
}

/**
 * Resolve an arbitrary box — a detection rectangle, a legacy default — onto the same geometry the
 * renderer used. Exporters call this so an editable text box can never be a broad OCR rectangle
 * covering the artwork.
 */
export function clampBoxToCarouselSafeArea(
  box: CarouselNormalizedBox,
  contract: CarouselSafeAreaContract,
  slot?: CarouselTextSlotName,
): CarouselNormalizedBox {
  const resolved = resolveSlotBox({ requested: box, safeArea: contract.safeArea })
  if (!slot) return resolved.box
  // Never let a detection rectangle claim more of the canvas than the slot contract intended.
  const intended = contract.slots[slot].box
  const x = Math.max(resolved.box.x, intended.x)
  const y = Math.max(resolved.box.y, intended.y)
  const clipped = normalizeBox({
    x,
    y,
    width: Math.max(0, Math.min(right(resolved.box), right(intended)) - x),
    height: Math.max(0, Math.min(bottom(resolved.box), bottom(intended)) - y),
  })
  return clipped.width > 0 && clipped.height > 0 ? clipped : intended
}

/**
 * Can this copy be typeset inside this slot without dropping below a readable size?
 *
 * The answer drives the copy seam: `rewrite` asks the fitter for shorter copy, `drop_optional`
 * removes non-essential copy rather than shrinking essential text, and `unfittable` is a slot
 * whose geometry cannot show a single legible line — a render-blocking condition, not a clip.
 */
export function planCarouselSlotFit(params: {
  text: string
  slot: CarouselResolvedTextSlot
  canvas: { width: number; height: number }
}): { action: CarouselSlotFitAction; lines: number; fontSizePx: number; truncated: boolean } {
  const { slot } = params
  const text = params.text.trim()
  const widthPx = slot.box.width * params.canvas.width
  const heightPx = slot.box.height * params.canvas.height
  const minimum = slot.budget.minFontSizePx
  const weight = metricWeight(slot.typography.weight)
  const letterSpacing = slot.typography.letterSpacingEm * slot.typography.sizePx

  if (!text) return { action: 'fit', lines: 0, fontSizePx: slot.typography.sizePx, truncated: false }

  const minimumLineHeightPx = minimum * slot.typography.lineHeight
  if (heightPx < minimumLineHeightPx * 0.9 || widthPx < measureLineWidth('MM', minimum, weight)) {
    return { action: 'unfittable', lines: 0, fontSizePx: minimum, truncated: true }
  }

  for (let size = slot.typography.sizePx; size >= minimum; size = Math.max(minimum, Math.round(size * 0.92))) {
    const available = Math.max(1, Math.floor(heightPx / (size * slot.typography.lineHeight)))
    const allowed = Math.min(available, slot.budget.maxLines > 0 ? Math.max(slot.budget.maxLines, 1) : available)
    const lines = wrapTextToWidth(text, widthPx, size, weight, letterSpacing)
    const clipped = lines.some((line) => line.endsWith('…'))
    if (!clipped && lines.length <= allowed) {
      return { action: 'fit', lines: lines.length, fontSizePx: size, truncated: false }
    }
    if (size === minimum) break
  }

  const lines = wrapTextToWidth(text, widthPx, minimum, weight, letterSpacing)
  return {
    action: slot.presence === 'required' ? 'rewrite' : 'drop_optional',
    lines: lines.length,
    fontSizePx: minimum,
    truncated: true,
  }
}
