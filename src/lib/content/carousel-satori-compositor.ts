/**
 * Browser-free slide compositor for the layered carousel path (plan 2026-08-17-001, U1).
 *
 * Replaces the Puppeteer screenshot step: a slide is composed as LAYERS — background (text-free
 * AI field or solid brand color) → legibility scrim → satori-drawn typography → logo — using the
 * serverless-proven text renderer in `overlay-text-layer` (embedded font buffers; identical output
 * locally and on Vercel). Logo placement uses the same normalized box as the Canva export.
 *
 * Deliberately PURE with respect to I/O: callers hand in buffers (background, logo) and slot
 * contracts; this module never fetches, uploads, or reads the DB.
 */
import sharp from 'sharp'
import { colorContrastRatio, isBrandHex } from '@/lib/brand/brand-color-overrides'
import {
  overlayWeight,
  renderAbsoluteTextLayer,
  type AbsoluteTextItem,
} from '@/lib/content/overlay-text-layer'
import { carouselFamilyFor, catalogWidthScale, registerChosenCatalogFont, registerUploadedHeadingFont, type CatalogFaceResult } from '@/lib/content/carousel-satori-fonts'
import {
  blendCopyGradient,
  blendReferenceScrims,
  contrastRatio,
  FULL_BLEED_COPY_CONTRAST,
  relativeLuminance,
  weakestCopyContrast,
  type CopyGradientRegion,
  type FullBleedCopyScrim,
  type ReferenceScrim,
} from '@/lib/content/carousel-photo-full-bleed'
import { fitPhotoToWindow, isContainedPhotoFit, type ContainedPhotoWordRow, hexToRgb, PHOTO_PASTE_MAX_UPSCALE, type FittedPhoto, type NormalizedBox, type PersonKeepBox, type PixelBox } from '@/lib/content/carousel-photo-window'
import { LOGO_HALO_COLOURS, LOGO_PLATE_MIN_CONTRAST, logoHalo, logoHaloPad } from '@/lib/content/logo-halo'
import { faceWidthScale, hasRtl, hasUndrawableRtl, paragraphLines, textDirection } from '@/lib/content/rtl-text'
import { measureLineWidth, wrapAndClampLines, wrapTextToWidth } from '@/lib/content/text-metrics'
import {
  DEFAULT_CAROUSEL_LOGO_BOX,
  fitLogoInBoxPx,
  resolveStampedLogoBox,
  withStampedLogoRegion,
  type CarouselSafeAreaContract,
  type CarouselTextSlotName,
  type InstagramCarouselSafeZone,
  type StampedLogoBox,
} from '@/lib/content/carousel-safe-areas'
import {
  evaluateCarouselSafeAreaFit,
  type CarouselSafeAreaAudit,
  type CarouselTextPlacement,
} from '@/lib/content/carousel-safe-area-audit'
import type { CarouselRenderSlide, CarouselRenderTheme } from '@/lib/content/carousel-render-contract'
import type { LogoPlacement } from '@/lib/brand/logo-placement'
import type {
  CarouselNormalizedBox,
  CarouselReferenceLayout,
  CarouselSlideArchetype,
  CarouselTextSlotContract,
} from '@/lib/content/carousel-style-profile'

export interface SlotRenderMetrics {
  lines: number
  fontSizePx: number
  /** 1 = copy fit at the contract size; <1 records the shrink applied to stay inside maxLines. */
  fitScale: number
  truncated: boolean
}

export interface SatoriSlideMetrics {
  headline: SlotRenderMetrics | null
  body: SlotRenderMetrics | null
  /**
   * ENG-762 — the second text block, when the slide carried one and a slot existed for it.
   * ENG-857 — `shiftedPx` is how far it was moved to clear the headline it would have collided with.
   */
  secondaryBody?: (SlotRenderMetrics & { shiftedPx?: number }) | null
  /**
   * ENG-857 — two painted text blocks still overlap after the renderer moved what it could (the
   * canvas ran out). Absent when nothing overlaps; the QA snapshot turns it into a review note.
   */
  textOverlap?: boolean
  /** ENG-2337 — a word is in a right-to-left script or letter this renderer cannot draw: the slide is held for a person. */
  undrawableScript?: boolean
  /**
   * ENG-2207 — where each text block was laid (normalized, the audit's placements) and its ink (px, the
   * blocks `textOverlap` is read from): what a size-only template compose compares with the first's.
   */
  placements?: CarouselTextPlacement[]
  textBlocks?: PaintedTextBlock[]
  highlightRun: 'rendered' | 'fallback_whole_headline' | 'absent'
  /** The faces that actually typeset — the export's font report reads this, never guesses. */
  fontsUsed: { headline: string | null; body: string | null }
  uploadedFont: 'used' | 'unusable' | 'absent'
  /** ENG-2204 — the brand's chosen catalogue fonts: used, or unusable (static faces missing). Absent when none was chosen. */
  catalogFonts?: { heading: CatalogFaceResult['status']; body: CatalogFaceResult['status'] }
  /** Geometry verdict for what was actually painted (ENG-416). Absent when no contract was supplied. */
  safeArea: CarouselSafeAreaAudit | null
  /**
   * ENG-847 — where the workspace logo is stamped on this slide, chosen clear of the text laid out
   * above. Absent when the slide carries no logo.
   */
  logo?: StampedLogoBox | null
  /** ENG-979 follow-up — the logo would not read where it was stamped, so it got a backing plate. */
  logoBackingPlate?: LogoBackingPlate
  /** ENG-2208 — how the photo was cropped (`photoFit`): the paste's crop, its text and people kept whole. */
  photoFit?: { edits: string[]; scale: number; protected: number }
  /** ENG-2318 — the faces in the photo (`PersonKeepBox.face`), where its crop put them (slide px). */
  photoFaces?: PixelBox[]
  /**
   * ENG-2208 — the under-copy gradient drawn (`underCopyGradient`): the paste's copy scrims and the weakest
   * contrast the copy reads at over them; or why none was (the style's fade drew instead).
   */
  underCopyGradient?: { scrims: FullBleedCopyScrim[]; minContrast: number | null } | { refused: 'copy_unreadable' | 'text_uncovered'; detail: Record<string, unknown> }
  /** Resolved semantic colours are persisted with render QA so audits can compare scan vs output. */
  colorsUsed: {
    headlineRequested: string | null
    headlineBase: string | null
    headlineContrast: number | null
    headlineAdjusted: boolean
    headlineEmphasis: string | null
    headlineEmphasisAdjusted: boolean
    /** ENG-2229 — the highlight's contrast against its ground (`strictLegibility` composes only). */
    headlineEmphasisContrast?: number | null
    /** ENG-2229 — the eyebrow's colour and contrast (`strictLegibility` composes only). */
    eyebrowContrast?: number | null
    bodyRequested: string | null
    bodyBase: string | null
    bodyContrast: number | null
    bodyAdjusted: boolean
    /** ENG-759 — a panel was drawn behind the slot because no text colour reached the contrast floor. */
    headlinePanel: boolean
    bodyPanel: boolean
    /** ENG-857 — the same, for the second text block. */
    secondaryBodyPanel?: boolean
    /**
     * ENG-2509 — on a template slide over a photo (`inkGround`), what the ground under each block's letters read for the
     * colour first chosen (`inkGroundReading`, rounded), and whether the solid fix panel was asked for.
     */
    inkGround?: Partial<Record<'headline' | 'body' | 'secondary_body', { contrast: number; spread: number }>>
    solidTextPanels?: true
  }
}

/**
 * ENG-759 — a legibility panel: the box behind a text slot when the photo under it leaves no
 * colour readable. Staging 5ff3513e: a real source photo (a face, a busy street) replaced the
 * reference's plain background, `resolveReadableTextColor` found no colour above the floor and
 * kept the requested white, and the slide shipped with white type over a face. The panel is the
 * brand background at 72% with padding and a radius; the text is then resolved against IT.
 */
export interface LegibilityPanel {
  slot: 'headline' | 'body' | 'secondary_body'
  left: number
  top: number
  width: number
  height: number
  color: string
  opacity: number
  radius: number
}
export const LEGIBILITY_PANEL_OPACITY = 0.72
const LEGIBILITY_PANEL_PAD_PX = 28

/**
 * The panel hugs the PAINTED lines, not the slot box: on staging b209f40e the slot was a tall box
 * the copy filled two lines of, and a slot-sized panel covered the face the operator wanted shown;
 * on the next slide the copy ran past the slot and out of the panel. `above` reserves room for an
 * eyebrow drawn over the headline's first line.
 */
function paintedExtent(params: {
  box: { x: number; y: number; w: number; h: number }
  lines: number
  sizePx: number
  lineHeight: number
  verticalAlign: string
  above?: number
}): { x: number; y: number; w: number; h: number } {
  const first = firstBaseline(params.box.y, params.box.h, params.sizePx, params.lineHeight, params.lines, params.verticalAlign)
  const top = Math.round(first - params.sizePx * 0.86) - (params.above ?? 0)
  const stack = (params.lines - 1) * Math.round(params.sizePx * params.lineHeight) + Math.round(params.sizePx * 1.16)
  return { x: params.box.x, y: top, w: params.box.w, h: stack + (params.above ?? 0) }
}

/** The contrast a headline's colour must reach on what is under it, else it gets a panel (ENG-759). */
const HEADLINE_MIN_CONTRAST = 3
/** The same for body text (ENG-2398: when it takes a panel over a photo, so does the headline). */
const BODY_MIN_CONTRAST = 4.5

/**
 * The body's colour on what lies under it, worked out once, before the headline is laid: ENG-2398's headline reads it
 * (does the body take a panel?) and the body is drawn in it.
 */
async function bodyColorFor(params: ComposeSatoriSlideParams, sampled: (box: CarouselNormalizedBox) => Promise<string[]>, shiftPx = 0) {
  const slot = slotForText(params.bodySlot, readsRtl(params.slide.body ?? '', params.slide))
  const requestedColor = slot.colorSemantics?.baseColor ?? slot.typography?.color ?? params.theme.foreground
  const under = params.safeArea?.slots.body.box ?? slot.box
  const resolved = resolveReadableTextColor({
    preferred: requestedColor,
    // Read where the body is drawn: after the ENG-2398 move, when it moves.
    backgrounds: await sampled({ ...under, y: under.y + shiftPx / params.height }),
    fallbacks: [params.theme.foreground, params.archetype.colors?.foreground ?? '', params.theme.accent],
    minimumContrast: BODY_MIN_CONTRAST,
  })
  return { slot, requestedColor, resolved }
}

/**
 * ENG-2398 (staging ec2c2fdf: the headline's letters end at 626, the body's start at 616) — how far the body must move
 * down so its letters clear the headline's by {@link TEXT_BLOCK_GAP_PX}, when the two stand in one column and their
 * letters overlap. 0 when they do not overlap, or when the moved body would leave the safe area (`roomBottom`): the
 * headline is then set smaller, as before (`headlineClearOfCrossings`).
 */
export function bodyShiftClearOfHeadline(headline: PaintedTextBlock, body: PaintedTextBlock, roomBottom: number): number {
  if (!textBlocksOverlap(headline, body) || body.top <= headline.top) return 0
  const shift = headline.bottom + TEXT_BLOCK_GAP_PX - body.top
  return body.bottom + shift <= roomBottom ? shift : 0
}

/**
 * ENG-2398 — how far the plain cover's body moves down clear of the headline (`bodyShiftClearOfHeadline`), from the
 * slide's geometry alone. Worked out the same way everywhere the body's place matters: where it is drawn, its panel,
 * the colour read under it, the drawn gradient's text regions and a whole photo's free space.
 */
function plainCoverBodyShiftPx(params: ComposeSatoriSlideParams, faces: ReturnType<typeof slideTextFaces>): number {
  if (!params.plainCover) return 0
  const headline = fitHeadlineText(params, faces)
  const body = fitBodyText(params, faces)
  if (!headline || !body) return 0
  const headlineSlot = slotForText(params.headlineSlot, readsRtl(params.slide.headline ?? '', params.slide))
  const above = (params.slide.eyebrow ?? '').trim() ? Math.round((params.safeArea?.slots.eyebrow?.typography.sizePx ?? 23) * 1.6) : 0
  const headlineExtent = paintedExtent({ box: headline.box, lines: headline.layout.lines.length, sizePx: headline.layout.sizePx, lineHeight: headline.lineHeight, verticalAlign: headlineSlot.verticalAlign, above })
  const headlineInk = inkBlock('headline', headlineExtent, headline.box, headline.layout.lines, headline.layout.sizePx, headline.weight, headlineSlot.align, headline.headingScale)
  const bodySlot = slotForText(params.bodySlot, readsRtl(params.slide.body ?? '', params.slide))
  const bodyExtent = paintedExtent({ box: body.box, lines: body.layout.lines.length, sizePx: body.layout.sizePx, lineHeight: body.lineHeight, verticalAlign: bodySlot.verticalAlign })
  const bodyInk = inkBlock('body', bodyExtent, body.box, body.layout.lines, body.layout.sizePx, body.weight, bodySlot.align, body.bodyScale)
  const roomBottom = params.safeArea ? Math.round((params.safeArea.safeArea.y + params.safeArea.safeArea.height) * params.height) : params.height
  return bodyShiftClearOfHeadline(headlineInk, bodyInk, roomBottom)
}

function legibilityPanelFor(params: {
  slot: LegibilityPanel['slot']
  contrast: number
  minimum: number
  box: { x: number; y: number; w: number; h: number }
  canvas: { width: number; height: number }
  color: string
  /** ENG-2509 — a busy ground's panel ({@link INK_GROUND_PANEL_OPACITY}). Absent: ENG-759's. */
  opacity?: number
}): LegibilityPanel | null {
  if (params.contrast >= params.minimum) return null
  const left = Math.max(0, params.box.x - LEGIBILITY_PANEL_PAD_PX)
  const top = Math.max(0, params.box.y - LEGIBILITY_PANEL_PAD_PX)
  return {
    slot: params.slot,
    left,
    top,
    width: Math.min(params.canvas.width - left, params.box.w + LEGIBILITY_PANEL_PAD_PX * 2),
    height: Math.min(params.canvas.height - top, params.box.h + LEGIBILITY_PANEL_PAD_PX * 2),
    color: isBrandHex(params.color) ? params.color.toLowerCase() : '#000000',
    opacity: params.opacity ?? LEGIBILITY_PANEL_OPACITY,
    radius: 24,
  }
}

function panelSvg(width: number, height: number, panel: LegibilityPanel): Buffer {
  return Buffer.from(
    `<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">` +
    `<rect x="${panel.left}" y="${panel.top}" width="${panel.width}" height="${panel.height}" rx="${panel.radius}" ` +
    `fill="${panel.color}" fill-opacity="${panel.opacity}"/></svg>`,
  )
}

/**
 * ENG-857 — a painted text block, in canvas pixels: where its ink sits (the lines' measured width,
 * cap height to descender), not the slot box it was offered.
 */
export interface PaintedTextBlock {
  slot: LegibilityPanel['slot']
  left: number
  top: number
  right: number
  bottom: number
}

/** The air kept between a panel (or a moved block) and a neighbouring block's ink. */
export const TEXT_BLOCK_GAP_PX = 8

function spansOverlap(a0: number, a1: number, b0: number, b1: number): boolean {
  return a0 < b1 && b0 < a1
}

export function textBlocksOverlap(a: PaintedTextBlock, b: PaintedTextBlock): boolean {
  return spansOverlap(a.left, a.right, b.left, b.right) && spansOverlap(a.top, a.bottom, b.top, b.bottom)
}

/**
 * ENG-857 — a legibility panel never lies on another block's text.
 *
 * Staging 92e98e46 (Torchlight 10): the cover's reference sets its headline and a second title line
 * in two boxes that touch. The headline got a panel padded 28px past its ink (ENG-759), which put
 * the dark box over the top of "Paramount and Warner Bros. Discovery" — black type on the dark panel
 * the ticket photographed. On prod (A47 social posts 7d57a80e, 26 Sept) the same padding reached 9px
 * into the body's first line. A panel's padding is cosmetic; a neighbour's words are not, so each
 * panel gives way on the side facing another block — never past its own ink — and two panels facing
 * each other meet halfway between their texts. Blocks side by side give way sideways the same way.
 */
export function clearPanelsOfNeighbours(
  panels: readonly LegibilityPanel[],
  blocks: readonly PaintedTextBlock[],
): LegibilityPanel[] {
  const own = new Map(blocks.map((block) => [block.slot, block]))
  const rects = panels.map((panel) => ({
    panel,
    left: panel.left,
    top: panel.top,
    right: panel.left + panel.width,
    bottom: panel.top + panel.height,
  }))
  for (const rect of rects) {
    const mine = own.get(rect.panel.slot)
    if (!mine) continue
    for (const other of blocks) {
      if (other.slot === rect.panel.slot) continue
      // ENG-2398 (staging ec2c2fdf) — a block whose ink runs into another's (a headline's last line on the body under it)
      // is still above or below it: the panel stops at its own ink there, never padded over the other's words.
      const columns = spansOverlap(mine.left, mine.right, other.left, other.right)
      const apart = !spansOverlap(mine.top, mine.bottom, other.top, other.bottom)
      const stacked = apart || (columns && mine.top !== other.top)
      if (stacked) {
        if (!spansOverlap(rect.left, rect.right, other.left, other.right)) continue
        // A panel facing another panel stops halfway between the two texts; facing bare text it
        // stops a gap short of the ink.
        const facingPanel = rects.some((candidate) => candidate.panel.slot === other.slot)
        if (apart ? other.top >= mine.bottom : other.top > mine.top) {
          const limit = facingPanel
            ? Math.floor((mine.bottom + other.top) / 2 - TEXT_BLOCK_GAP_PX / 2)
            : other.top - TEXT_BLOCK_GAP_PX
          rect.bottom = Math.max(mine.bottom, Math.min(rect.bottom, limit))
        } else {
          const limit = facingPanel
            ? Math.ceil((other.bottom + mine.top) / 2 + TEXT_BLOCK_GAP_PX / 2)
            : other.bottom + TEXT_BLOCK_GAP_PX
          rect.top = Math.min(mine.top, Math.max(rect.top, limit))
        }
      } else if (spansOverlap(rect.top, rect.bottom, other.top, other.bottom)) {
        // Side by side: give way horizontally, by the same rules.
        const facingPanel = rects.some((candidate) => candidate.panel.slot === other.slot)
        if (other.left >= mine.right) {
          const limit = facingPanel
            ? Math.floor((mine.right + other.left) / 2 - TEXT_BLOCK_GAP_PX / 2)
            : other.left - TEXT_BLOCK_GAP_PX
          rect.right = Math.max(mine.right, Math.min(rect.right, limit))
        } else if (other.right <= mine.left) {
          const limit = facingPanel
            ? Math.ceil((other.right + mine.left) / 2 + TEXT_BLOCK_GAP_PX / 2)
            : other.right + TEXT_BLOCK_GAP_PX
          rect.left = Math.min(mine.left, Math.max(rect.left, limit))
        }
      }
    }
  }
  return rects.map((rect) => ({
    ...rect.panel,
    left: rect.left,
    top: rect.top,
    width: Math.max(1, rect.right - rect.left),
    height: Math.max(1, rect.bottom - rect.top),
  }))
}

export interface ComposeSatoriSlideResult {
  /** The posted slide: background + scrim + text + logo, flattened. */
  composite: Buffer
  /** The clean background alone (persisted for the Canva export's media layer). */
  background: Buffer
  metrics: SatoriSlideMetrics
  /** ENG-2229 — the words as drawn, line by line, each with its slot: the slide's editable text layers. */
  textItems: Array<AbsoluteTextItem & { slot: SatoriTextItemSlot }>
  /** ENG-2229 — the photo as cropped onto the slide, before any fade or scrim (`keepPicture`, a fitted photo only). */
  picture?: Buffer
}

/** Same default the Canva export uses when no measured logo slot exists. One spelling, shared
 *  with the safe-area contract that keeps text off it. */
export const DEFAULT_LAYERED_LOGO_BOX = DEFAULT_CAROUSEL_LOGO_BOX

interface SlotLayout {
  lines: string[]
  sizePx: number
  fitScale: number
  truncated: boolean
}

/** Fit copy into a slot using real font advances: wrap, shrink in 8% steps (floor 0.7×) until
 *  the line count obeys maxLines, then ellipsize as the last resort.
 *
 *  ENG-866 — `floorPx` is the copy-fit fallback's floor (the slot's smallest readable size). With
 *  it the shrink also answers a WORD too wide for the box, which the line count never sees: at
 *  88px "PARAMOUNT" is clipped with an ellipsis on its own line, so the cover's two lines obeyed
 *  maxLines and nothing shrank (production `bbc11a3e`). It never goes below `floorPx`. Without it,
 *  nothing here changes. */
function layoutSlot(
  text: string,
  maxLinesAllowed: number,
  widthPx: number,
  baseSizePx: number,
  weight: number,
  floorPx?: number,
  widthScale = 1,
): SlotLayout {
  const maxLines = Math.max(1, maxLinesAllowed || 1)
  const overlayWt = overlayWeight(weight)
  // ENG-2204 — lines are measured with Montserrat's advances; a face that sets wider (or narrower)
  // gets a box that much narrower (or wider) to fill.
  const fitWidthPx = widthPx / widthScale
  let sizePx = baseSizePx
  let lines = wrapTextToWidth(text, fitWidthPx, sizePx, overlayWt)
  if (floorPx !== undefined) {
    const clipped = (candidate: string[]) => candidate.length > maxLines || candidate.some((line) => line.endsWith('…'))
    while (clipped(lines) && sizePx > floorPx) {
      sizePx = Math.max(floorPx, Math.round(sizePx * 0.92))
      lines = wrapTextToWidth(text, fitWidthPx, sizePx, overlayWt)
    }
  } else {
    while (lines.length > maxLines && sizePx > baseSizePx * 0.7) {
      sizePx = Math.round(sizePx * 0.92)
      lines = wrapTextToWidth(text, fitWidthPx, sizePx, overlayWt)
    }
  }
  // ENG-2430 review — copy that ends on its own "…" ("Something big is brewing…") drawn whole is no cut: a cover headline
  // read as overflow was cut to "Something big is".
  let truncated = lines.some((line) => line.endsWith('…')) && lines.join(' ') !== text.trim().replace(/\s+/g, ' ')
  if (lines.length > maxLines) {
    lines = withoutBareEllipsis(wrapAndClampLines(text, fitWidthPx, sizePx, overlayWt, maxLines))
    truncated = true
  }
  return { lines, sizePx, fitScale: sizePx / baseSizePx, truncated }
}

/**
 * ENG-916 — a clamp never shows a lone "…" where a line of copy was. Production 4045779e (30 Sep): the
 * template's cover has no body slot, so the body was joined onto the headline, and the clamp ended the
 * headline's last line "…NEW NAME. …": the ellipsis stood in for the whole summary line. A clamp whose
 * last line holds a finished sentence ends on that sentence (the clipped start of the next one goes
 * with the "…"), and a line that is only "…" is dropped. The slot still records `truncated`, so the
 * review sees that copy was cut.
 */
export function withoutBareEllipsis(lines: string[]): string[] {
  if (lines.length === 0) return lines
  const last = lines[lines.length - 1]
  if (!last.endsWith('…')) return lines
  const kept = last.slice(0, -1).trimEnd()
  if (!kept) return withoutBareEllipsis(lines.slice(0, -1))
  if (/[.!?]["”’)]?$/u.test(kept)) return [...lines.slice(0, -1), kept]
  // A sentence end followed by a new sentence; one early in the line ("U.S. agencies…") is an
  // abbreviation as often as not, so the line keeps its clamp unless the sentence fills half of it.
  const sentenceEnds = [...kept.matchAll(/[.!?]["”’)]?(?=\s+\p{Lu})/gu)]
  const lastEnd = sentenceEnds.at(-1)
  if (lastEnd?.index === undefined) return lines
  const end = lastEnd.index + lastEnd[0].length
  if (end < kept.length / 2) return lines
  return [...lines.slice(0, -1), kept.slice(0, end)]
}

function slotBoxPx(
  box: { x: number; y: number; width: number; height: number },
  width: number,
  height: number,
) {
  return {
    x: Math.round(box.x * width),
    y: Math.round(box.y * height),
    w: Math.max(1, Math.round(box.width * width)),
    h: Math.max(1, Math.round(box.height * height)),
  }
}

/** Where the ink actually landed — not the box it was offered. The audit judges this. */
function paintedPlacement(params: {
  slot: CarouselTextSlotName
  box: { x: number; y: number; w: number; h: number }
  lines: string[]
  sizePx: number
  lineHeight: number
  weight: number
  align: 'left' | 'center' | 'right'
  verticalAlign: string
  truncated: boolean
  fontFallback: boolean
  canvas: { width: number; height: number }
  /** ENG-2204 — the face's width against Montserrat (1 for the stand-ins). */
  widthScale?: number
}): CarouselTextPlacement {
  const measuredWidthPx = params.lines.reduce(
    (widest, line) => Math.max(widest, measureLineWidth(line, params.sizePx, overlayWeight(params.weight))),
    0,
  ) * (params.widthScale ?? 1)
  const stackHeightPx = params.lines.length * params.sizePx * params.lineHeight
  const left = params.align === 'center'
    ? params.box.x + (params.box.w - measuredWidthPx) / 2
    : params.align === 'right'
      ? params.box.x + params.box.w - measuredWidthPx
      : params.box.x
  const top = params.verticalAlign === 'bottom'
    ? params.box.y + Math.max(0, params.box.h - stackHeightPx)
    : params.verticalAlign === 'center'
      ? params.box.y + Math.max(0, (params.box.h - stackHeightPx) / 2)
      : params.box.y
  return {
    slot: params.slot,
    box: {
      x: Math.max(0, left / params.canvas.width),
      y: Math.max(0, top / params.canvas.height),
      width: Math.max(0, Math.min(1, measuredWidthPx / params.canvas.width)),
      height: Math.max(0, Math.min(1, stackHeightPx / params.canvas.height)),
    },
    lines: params.lines.length,
    fontSizePx: params.sizePx,
    truncated: params.truncated,
    fontFallback: params.fontFallback,
    measuredWidthPx,
    wordCount: params.lines.join(' ').trim().split(/\s+/).filter(Boolean).length,
  }
}

/** ENG-857 — a laid-out block's ink: its lines' measured width at the slot's alignment, over its painted extent. */
function inkBlock(
  slot: LegibilityPanel['slot'],
  extent: { y: number; h: number },
  box: { x: number; w: number },
  lines: readonly string[],
  sizePx: number,
  weight: number,
  align: 'left' | 'center' | 'right',
  widthScale = 1,
): PaintedTextBlock {
  const inkWidth = lines.reduce((widest, line) => Math.max(widest, measureLineWidth(line, sizePx, overlayWeight(weight))), 0) * widthScale
  const left = align === 'center'
    ? box.x + (box.w - inkWidth) / 2
    : align === 'right' ? box.x + box.w - inkWidth : box.x
  return { slot, left: Math.round(left), right: Math.round(left + inkWidth), top: extent.y, bottom: extent.y + extent.h }
}

/** Baseline of the first line for a stack of `total` lines inside a box, honoring verticalAlign. */
function firstBaseline(boxY: number, boxH: number, sizePx: number, lineHeight: number, total: number, verticalAlign: string): number {
  const stackH = total * sizePx * lineHeight
  const top = verticalAlign === 'bottom'
    ? boxY + Math.max(0, boxH - stackH)
    : verticalAlign === 'center'
      ? boxY + Math.max(0, (boxH - stackH) / 2)
      : boxY
  return Math.round(top + sizePx * 0.86)
}

function anchorX(slot: CarouselTextSlotContract, box: { x: number; w: number }): { x: number; align: 'left' | 'center' | 'right'; boxWidth?: number } {
  if (slot.align === 'center') return { x: box.x + box.w / 2, align: 'center', boxWidth: box.w }
  if (slot.align === 'right') return { x: box.x + box.w, align: 'right', boxWidth: box.w }
  return { x: box.x, align: 'left' }
}

/** ENG-2337 — every word a slide draws, for the direction it reads in. */
function slideWords(slide: ComposeSatoriSlideParams['slide']): string {
  return [slide.headline, slide.body, slide.eyebrow, slide.secondaryBody].filter(Boolean).join(' ')
}

/**
 * ENG-2337 — whether a block is set right to left: its words (or the slide's) mostly read that way. A block with no
 * right-to-left letter is never touched, and an Urdu headline full of Latin names follows its slide.
 */
function readsRtl(text: string, slide: ComposeSatoriSlideParams['slide']): boolean {
  return hasRtl(text) && (textDirection(text) === 'rtl' || textDirection(slideWords(slide)) === 'rtl')
}

/** ENG-2337 — a slot as a block is set in it: a left-aligned one puts a right-to-left block on its right. */
function slotForText<T extends CarouselTextSlotContract>(slot: T, rtl: boolean): T {
  return rtl && slot.align === 'left' ? { ...slot, align: 'right' } : slot
}

/**
 * ENG-2337 — Arabic letters reach further above and below the line than Latin ones: at a Latin headline's line height
 * (1.04) the dots under one line print over the next. `needed` clears them; `wanted` is what a block with room gets.
 */
const RTL_LINE_HEIGHT = { needed: 1.2, wanted: 1.3 } as const

/**
 * ENG-2337 — a block's fit, with room between its lines when they read right to left: set smaller (never under the slot's
 * own floor) until they have it inside the slot's box, so the block reaches no further than a Latin one would.
 */
function layoutSlotLines(params: {
  text: string
  rtl: boolean
  maxLines: number
  box: { w: number; h: number }
  sizePx: number
  weight: number
  lineHeight: number
  floorPx: number | undefined
  widthScale: number
}): { layout: SlotLayout; lineHeight: number } {
  const at = (sizePx: number) => layoutSlot(params.text, params.maxLines, params.box.w, sizePx, params.weight, params.floorPx, params.widthScale)
  let layout = at(params.sizePx)
  // A single line has no line to clear; a cut block is already at its floor.
  if (!params.rtl || layout.lines.length < 2) return { layout, lineHeight: params.lineHeight }
  const floorPx = params.floorPx ?? params.sizePx * 0.7
  const roomPerLine = () => params.box.h / (layout.lines.length * layout.sizePx)
  while (!layout.truncated && layout.lines.length > 1 && roomPerLine() < RTL_LINE_HEIGHT.needed && params.lineHeight < RTL_LINE_HEIGHT.needed && layout.sizePx > floorPx) {
    const smaller = at(Math.max(Math.ceil(floorPx), Math.round(layout.sizePx * 0.92)))
    if (smaller.sizePx >= layout.sizePx) break
    // Only the copy's own fit is a fit (`fitScale`): room between the lines is no reason to rewrite or review the words.
    layout = { ...smaller, fitScale: layout.fitScale }
  }
  return { layout, lineHeight: Math.max(params.lineHeight, Math.min(RTL_LINE_HEIGHT.wanted, roomPerLine())) }
}

/** ENG-2337 — a block's lines with their paragraph, read from the side the block is set on. */
function blockLines(lines: readonly string[], rtl: boolean) {
  return paragraphLines(lines, rtl ? 'rtl' : 'ltr')
}

/** Split one line into ≤3 semantic colour runs. The renderer keeps these runs in one text line,
 * so a colour boundary can never invent spacing or change the line's typography. */
function highlightRuns(line: string, phrase: string, baseColor: string, accent: string): AbsoluteTextItem['runs'] | null {
  const at = line.toLowerCase().indexOf(phrase.toLowerCase())
  return at < 0 ? null : highlightRunsAt(line, at, at + phrase.length, baseColor, accent)
}

function highlightRunsAt(line: string, start: number, end: number, baseColor: string, accent: string): NonNullable<AbsoluteTextItem['runs']> {
  const before = line.slice(0, start)
  const match = line.slice(start, end)
  const after = line.slice(end)
  const runs: NonNullable<AbsoluteTextItem['runs']> = []
  if (before) runs.push({ text: before, color: baseColor })
  runs.push({ text: match, color: accent })
  if (after) runs.push({ text: after, color: baseColor })
  return runs
}

/**
 * ENG-2229 — where a highlight phrase falls on each wrapped line. A phrase that breaks across lines
 * ("retires from the / IPL") matched no single line, so no line drew it in the accent. Each line gets the
 * character range of the phrase it carries (word-wrapped lines joined by one space), null for a line with none.
 */
export function highlightSlicesByLine(
  lines: readonly string[],
  phrase: string,
): Array<{ start: number; end: number } | null> {
  const target = phrase.trim().toLowerCase()
  if (!target) return lines.map(() => null)
  const at = lines.join(' ').toLowerCase().indexOf(target)
  if (at < 0) return lines.map(() => null)
  const end = at + target.length
  let offset = 0
  return lines.map((line) => {
    const lineStart = offset
    offset += line.length + 1
    let from = Math.max(at, lineStart) - lineStart
    let to = Math.min(end, lineStart + line.length) - lineStart
    while (from < to && line[from] === ' ') from += 1
    while (to > from && line[to - 1] === ' ') to -= 1
    return to > from ? { start: from, end: to } : null
  })
}

function scrimSvg(width: number, height: number, opacity: number): Buffer {
  const clamped = Math.max(0, Math.min(1, opacity))
  return Buffer.from(
    `<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">` +
    `<defs><linearGradient id="s" x1="0" y1="0" x2="0" y2="1">` +
    `<stop offset="45%" stop-color="#000000" stop-opacity="0"/>` +
    `<stop offset="100%" stop-color="#000000" stop-opacity="${clamped}"/>` +
    `</linearGradient></defs>` +
    `<rect width="${width}" height="${height}" fill="url(#s)"/></svg>`,
  )
}

function normalizedBoxPx(
  box: { x: number; y: number; width: number; height: number },
  width: number,
  height: number,
) {
  return {
    left: Math.max(0, Math.round(box.x * width)),
    top: Math.max(0, Math.round(box.y * height)),
    width: Math.max(1, Math.round(box.width * width)),
    height: Math.max(1, Math.round(box.height * height)),
  }
}

function rgbHex(red: number, green: number, blue: number): string {
  return `#${[red, green, blue]
    .map((channel) => Math.max(0, Math.min(255, Math.round(channel))).toString(16).padStart(2, '0'))
    .join('')}`
}

async function sampleBackgroundColors(
  image: Buffer,
  box: { x: number; y: number; width: number; height: number },
  width: number,
  height: number,
  grid: { columns: number; rows: number } = { columns: 8, rows: 8 },
): Promise<string[]> {
  const region = normalizedBoxPx(box, width, height)
  const left = Math.min(width - 1, region.left)
  const top = Math.min(height - 1, region.top)
  const sampled = await sharp(image)
    .extract({
      left,
      top,
      width: Math.min(region.width, width - left),
      height: Math.min(region.height, height - top),
    })
    .resize(grid.columns, grid.rows, { fit: 'fill' })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true })
  const colors: string[] = []
  for (let index = 0; index < sampled.data.length; index += sampled.info.channels) {
    colors.push(rgbHex(
      sampled.data[index],
      sampled.data[index + 1],
      sampled.data[index + 2],
    ))
  }
  return colors
}

function lowerContrastPercentile(color: string, backgrounds: string[]): number {
  const ratios = backgrounds
    .map((background) => colorContrastRatio(color, background))
    .filter((ratio): ratio is number => ratio != null)
    .sort((left, right) => left - right)
  if (ratios.length === 0) return 0
  return ratios[Math.floor((ratios.length - 1) * 0.2)]
}

/**
 * ENG-2509 (production, Low Light `fe65de1b`, 27 Nov: a plain-template cover set black words straight on a busy photo of a
 * soup bowl on a checked cloth) — the slot's 8 × 8 reading averages a busy photo into one mid tone that black passes, while
 * the letters lie over dark and light patches the eye cannot hold them apart from. So on a template slide the ground under
 * the letters themselves is read finely ({@link INK_GROUND_COLUMNS} across the line), and the words take a panel when either:
 * - the weakest tenth of that ground falls under the bar for this colour ({@link INK_GROUND_PERCENTILE}), or
 * - the ground is busy: its own light and dark parts differ by {@link BUSY_GROUND_SPREAD}:1 or more, as much as large text
 *   must differ from its ground, so no colour stands out from all of it.
 * Measured on the Low Light cover: the slot's reading passed black at 5.2:1; under the letters the weakest tenth was 2.6:1
 * and the ground's spread 3.4:1. A calm ground (a wall, a sky, a dark tint) spreads well under 3:1.
 */
export const BUSY_GROUND_SPREAD = 3
export const INK_GROUND_COLUMNS = 24
const INK_GROUND_PERCENTILE = 0.1
/** ENG-2509 — a panel behind words on a busy ground is more solid than ENG-759's, so the pattern does not show through. */
export const INK_GROUND_PANEL_OPACITY = 0.88

function relativeLuminanceOf(color: string): number | null {
  // Contrast against black is (L + 0.05) / 0.05, so L is read back from the shared contrast helper.
  const ratio = colorContrastRatio(color, '#000000')
  return ratio == null ? null : ratio * 0.05 - 0.05
}

/**
 * ENG-2509 — how well `color` reads on the ground sampled under its letters: the weakest tenth's contrast, and the
 * ground's own spread (its lightest tenth against its darkest). `contrast` is 0 when the ground is busy. PURE.
 */
export function inkGroundReading(color: string, ground: readonly string[]): { contrast: number; spread: number } {
  const luminances = ground.map(relativeLuminanceOf).filter((value): value is number => value != null).sort((a, b) => a - b)
  if (luminances.length === 0) return { contrast: Number.POSITIVE_INFINITY, spread: 1 }
  const at = (share: number) => luminances[Math.floor((luminances.length - 1) * share)]
  const spread = (at(1 - INK_GROUND_PERCENTILE) + 0.05) / (at(INK_GROUND_PERCENTILE) + 0.05)
  const ratios = ground.map((sample) => colorContrastRatio(color, sample)).filter((ratio): ratio is number => ratio != null).sort((a, b) => a - b)
  const weakest = ratios.length === 0 ? Number.POSITIVE_INFINITY : ratios[Math.floor((ratios.length - 1) * INK_GROUND_PERCENTILE)]
  return { contrast: spread >= BUSY_GROUND_SPREAD ? 0 : weakest, spread }
}

/** ENG-2229 — the contrast a highlight must reach in a strict (deck layout) compose, as body text does. */
const STRICT_EMPHASIS_CONTRAST = 4.5

function resolveReadableTextColor(params: {
  preferred: string
  backgrounds: string[]
  fallbacks: string[]
  minimumContrast: number
  /** ENG-2229 — when no colour reaches the floor, the one that reads best rather than the one asked for. */
  bestWhenShort?: boolean
}): { color: string; contrast: number; adjusted: boolean } {
  const requested = isBrandHex(params.preferred) ? params.preferred.toLowerCase() : '#ffffff'
  const requestedContrast = lowerContrastPercentile(requested, params.backgrounds)
  if (requestedContrast >= params.minimumContrast) {
    return { color: requested, contrast: requestedContrast, adjusted: false }
  }
  const candidates = Array.from(new Set([
    ...params.fallbacks,
    '#ffffff',
    '#000000',
  ].filter(isBrandHex).map((candidate) => candidate.toLowerCase())))
  const winner = candidates
    .map((color) => ({ color, contrast: lowerContrastPercentile(color, params.backgrounds) }))
    .sort((left, right) => right.contrast - left.contrast)[0]
  if (!winner || winner.contrast < params.minimumContrast) {
    if (params.bestWhenShort && winner && winner.contrast > requestedContrast) return { ...winner, adjusted: true }
    return { color: requested, contrast: requestedContrast, adjusted: false }
  }
  return { ...winner, adjusted: winner.color !== requested }
}

/** Keep manually approved colours fixed; otherwise use the selected slide archetype as one
 * coherent palette instead of mixing its text colours with an unrelated global background. */
export function resolveArchetypeRenderTheme(
  theme: CarouselRenderTheme,
  archetype: CarouselSlideArchetype,
): CarouselRenderTheme {
  if (!archetype.colors) return theme
  return {
    ...theme,
    background: theme.colorProvenance?.background === 'manual'
      ? theme.background
      : archetype.colors.background,
    foreground: theme.colorProvenance?.text === 'manual'
      ? theme.foreground
      : archetype.colors.foreground,
    accent: theme.colorProvenance?.accent === 'manual'
      ? theme.accent
      : archetype.colors.accent,
  }
}

function treatmentSvg(
  width: number,
  height: number,
  treatment: NonNullable<CarouselReferenceLayout['backgroundTreatment']>,
  fallbackColor: string,
): Buffer | null {
  if (treatment.type === 'none') return null
  const box = normalizedBoxPx(
    treatment.box ?? { x: 0, y: 0, width: 1, height: 1 },
    width,
    height,
  )
  const color = treatment.color ?? fallbackColor
  const opacity = treatment.opacity ?? 1
  let fill = color
  let definitions = ''
  if (treatment.type === 'linear_fade') {
    const bottomToTop = treatment.direction === 'bottom_to_top'
    const y1 = bottomToTop ? '100%' : '0%'
    const y2 = bottomToTop ? '0%' : '100%'
    definitions = `<defs><linearGradient id="t" x1="0" y1="${y1}" x2="0" y2="${y2}"><stop offset="${treatment.startPercent ?? 0}%" stop-color="${color}" stop-opacity="0"/><stop offset="${treatment.endPercent ?? 100}%" stop-color="${color}" stop-opacity="${opacity}"/></linearGradient></defs>`
    fill = 'url(#t)'
  } else if (treatment.type === 'radial_gradient') {
    definitions = `<defs><radialGradient id="t"><stop offset="0%" stop-color="${color}" stop-opacity="${opacity}"/><stop offset="100%" stop-color="${color}" stop-opacity="0"/></radialGradient></defs>`
    fill = 'url(#t)'
  }
  const rectOpacity = treatment.type === 'solid_panel' || treatment.type === 'uniform_overlay'
    ? ` opacity="${opacity}"`
    : ''
  return Buffer.from(
    `<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">${definitions}<rect x="${box.left}" y="${box.top}" width="${box.width}" height="${box.height}" fill="${fill}"${rectOpacity}/></svg>`,
  )
}

type ReferenceTreatment = NonNullable<CarouselReferenceLayout['backgroundTreatment']>

function boxesIntersect(
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number },
): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
}

function boxContains(
  outer: { x: number; y: number; width: number; height: number },
  inner: { x: number; y: number; width: number; height: number },
): boolean {
  return inner.x >= outer.x - 0.005 && inner.y >= outer.y - 0.005
    && inner.x + inner.width <= outer.x + outer.width + 0.005
    && inner.y + inner.height <= outer.y + outer.height + 0.005
}

/**
 * ENG-762 (4) — which of the reference's treatments to paint. A fade or a uniform overlay exists
 * to make text readable ON the photo. When every text slot sits on an opaque panel, the fade has
 * no text under it and paints a grey band across the picture for nothing (staging 43e7c6f8,
 * slide 3: a bottom-to-top fade from 45% met a measured panel from 67%, and the copy sat on the
 * panel). So a fade/overlay is kept only when it intersects a text slot that is NOT on a panel.
 * Panels and gradients that carry a slot are always kept.
 */
export function legibilityTreatmentsFor(params: Pick<ComposeSatoriSlideParams, 'referenceLayout' | 'headlineSlot' | 'bodySlot' | 'secondaryBodySlot' | 'safeArea'>): ReferenceTreatment[] {
  const layout = params.referenceLayout
  const all: ReferenceTreatment[] = [
    layout?.backgroundTreatment,
    ...(layout?.overlayTreatments ?? []),
  ].filter((treatment): treatment is ReferenceTreatment => Boolean(treatment))
  const panels = all.filter((treatment) => treatment.type === 'solid_panel' && (treatment.opacity ?? 1) >= 0.9 && treatment.box)
  if (panels.length === 0) return all
  const textBoxes = [
    params.headlineSlot.presence !== 'forbidden' ? (params.safeArea?.slots.headline.box ?? params.headlineSlot.box) : null,
    params.bodySlot.presence !== 'forbidden' ? (params.safeArea?.slots.body.box ?? params.bodySlot.box) : null,
    params.secondaryBodySlot && params.secondaryBodySlot.presence !== 'forbidden' ? params.secondaryBodySlot.box : null,
  ].filter((box): box is NonNullable<typeof box> => Boolean(box))
  const offPanel = textBoxes.filter((box) => !panels.some((panel) => boxContains(panel.box!, box)))
  return all.filter((treatment) => {
    if (treatment.type !== 'linear_fade' && treatment.type !== 'uniform_overlay' && treatment.type !== 'radial_gradient') return true
    const box = treatment.box ?? { x: 0, y: 0, width: 1, height: 1 }
    return offPanel.some((text) => boxesIntersect(box, text))
  })
}

/**
 * ENG-2392 — the colour a photo's own background is: the median of each channel along its outermost pixels (two deep).
 * A studio product photo's edges are its backdrop. Reads the edge pixels only, never the inside. PURE.
 */
export function photoEdgeColor(raw: ArrayLike<number>, width: number, height: number, channels = 3): [number, number, number] {
  const ring = Math.max(1, Math.min(2, Math.floor(Math.min(width, height) / 4)))
  const values: number[][] = [[], [], []]
  const take = (x: number, y: number) => {
    const at = (y * width + x) * channels
    for (let c = 0; c < 3; c++) values[c].push(raw[at + c])
  }
  for (let y = 0; y < height; y++) {
    if (y < ring || y >= height - ring) {
      for (let x = 0; x < width; x++) take(x, y)
    } else {
      for (let x = 0; x < Math.min(ring, width); x++) take(x, y)
      for (let x = Math.max(ring, width - ring); x < width; x++) take(x, y)
    }
  }
  const median = (list: number[]) => list.sort((a, b) => a - b)[Math.floor(list.length / 2)] ?? 0
  return [median(values[0]), median(values[1]), median(values[2])]
}

/** ENG-2392 — a photo flattened onto a background, and its edge colour: worked out once per photo, not per layout try. */
interface WholePhotoSource {
  data: Buffer
  width: number
  height: number
  channels: number
  edge: [number, number, number]
}
const wholePhotoSources = new WeakMap<Buffer, Map<string, Promise<WholePhotoSource>>>()
export function wholePhotoSourceFor(photo: Buffer, background: string): Promise<WholePhotoSource> {
  let byBackground = wholePhotoSources.get(photo)
  if (!byBackground) {
    byBackground = new Map()
    wholePhotoSources.set(photo, byBackground)
  }
  let source = byBackground.get(background)
  if (!source) {
    source = sharp(photo).rotate().flatten({ background }).removeAlpha().raw().toBuffer({ resolveWithObject: true })
      .then(({ data, info }) => ({ data, width: info.width, height: info.height, channels: info.channels, edge: photoEdgeColor(data, info.width, info.height, info.channels) }))
    byBackground.set(background, source)
    source.catch(() => byBackground!.delete(background))
  }
  return source
}

/** ENG-2392 — the least share of the picture area a whole photo must have beside the words; less, it is cropped as before. */
const WHOLE_PHOTO_MIN_BAND = 0.35
/** ENG-2392 — the clear space kept between a whole photo and the words (share of the slide's height). */
const WHOLE_PHOTO_GAP = 0.03

/**
 * ENG-2392 — a photo shown whole (never cut) in the picture area's largest free band above, below or (ENG-2439) between
 * the slide's words (the drawn lines, `underCopyGradientRegions`), centred there, with its own edge colour
 * (`photoEdgeColor`) filling the rest of the area. A transparent photo stands on the slide's background. Null when that
 * band is under {@link WHOLE_PHOTO_MIN_BAND} of the area: the photo is cropped as before.
 */
async function wholePhotoBesideWords(
  params: ComposeSatoriSlideParams,
  photo: Buffer,
  media: { left: number; top: number; width: number; height: number },
): Promise<FittedPhoto | null> {
  const words = underCopyGradientRegions(params).map(({ region }) => region)
    .filter((region) => region.y1 > media.top && region.y0 < media.top + media.height)
  const gap = Math.round(WHOLE_PHOTO_GAP * params.height)
  let band = { y0: media.top, y1: media.top + media.height }
  // No words over the picture area: the whole area is the photo's, with no gap cut from it.
  if (words.length > 0) {
    // ENG-2439 — every free band: above the words, below them, and between two blocks (a headline at the top and its body
    // at the foot leave the middle free). The tallest wins; on a tie, the higher one.
    const rows = words.map((region) => ({ y0: region.y0, y1: region.y1 })).sort((a, b) => a.y0 - b.y0)
    const bands: Array<{ y0: number; y1: number }> = []
    let from = media.top
    for (const row of rows) {
      if (row.y0 - gap > from) bands.push({ y0: from, y1: row.y0 - gap })
      from = Math.max(from, row.y1 + gap)
    }
    if (media.top + media.height > from) bands.push({ y0: from, y1: media.top + media.height })
    band = bands.reduce((best, next) => (next.y1 - next.y0 > best.y1 - best.y0 ? next : best), { y0: media.top, y1: media.top })
  }
  if (band.y1 - band.y0 < WHOLE_PHOTO_MIN_BAND * media.height) return null
  const flat = await wholePhotoSourceFor(photo, params.theme.background)
  const [r, g, b] = flat.edge
  const room = { width: media.width, height: band.y1 - band.y0 }
  // A small photo is enlarged no more than a pasted one is, and stands centred on its colour.
  const scale = Math.min(room.width / flat.width, room.height / flat.height, PHOTO_PASTE_MAX_UPSCALE.window)
  const width = Math.max(1, Math.min(room.width, Math.round(flat.width * scale)))
  const height = Math.max(1, Math.min(room.height, Math.round(flat.height * scale)))
  const placed = await sharp(flat.data, { raw: { width: flat.width, height: flat.height, channels: flat.channels as 3 } })
    .resize(width, height, { fit: 'fill', kernel: 'lanczos3' })
    .png()
    .toBuffer()
  const left = Math.round((media.width - width) / 2)
  const photoTop = band.y0 - media.top + Math.round((room.height - height) / 2)
  const raw = await sharp({ create: { width: media.width, height: media.height, channels: 3, background: { r, g, b } } })
    .composite([{ input: placed, left, top: photoTop }])
    .removeAlpha()
    .raw()
    .toBuffer()
  return {
    raw, width: media.width, height: media.height, scale, neededScale: scale,
    photoRect: { left, top: photoTop, width, height },
    edits: [`whole_photo_on_${rgbHex(r, g, b).slice(1)}`],
  }
}

/** ENG-2208 — each photo's crops by size and keep boxes: a size-only compose lays the same photo out many times. */
const fittedPhotos = new WeakMap<Buffer, Map<string, Promise<FittedPhoto>>>()
function cachedPhotoFit(photo: Buffer, width: number, height: number, protect: readonly NormalizedBox[], wordRows: ReadonlyArray<ContainedPhotoWordRow>, extend?: false): Promise<FittedPhoto> {
  let byKey = fittedPhotos.get(photo)
  if (!byKey) fittedPhotos.set(photo, byKey = new Map())
  const key = `${width}x${height}:${JSON.stringify(protect)}${wordRows.length ? `:${JSON.stringify(wordRows)}` : ''}${extend === false ? ':trial' : ''}`
  let fitted = byKey.get(key)
  if (!fitted) {
    // The template cover-fits at any scale (no letterbox): the paste's crop, never its enlargement cap.
    fitted = fitPhotoToWindow(photo, width, height, { maxUpscale: Number.POSITIVE_INFINITY, ...(protect.length ? { protect: [...protect] } : {}), ...(wordRows.length ? { wordRows } : {}), ...(extend === false ? { extend } : {}) })
    fitted.catch(() => byKey!.delete(key))
    byKey.set(key, fitted)
  }
  return fitted
}

/**
 * The photo fitted to the picture area (`cachedPhotoFit`). ENG-2404 — a photo shown whole over a blur of itself is
 * placed clear of the words (`wordRowsOf`, read only then, `containedPhotoTop`), fitted again for this layout's words.
 */
async function fittedPhotoFor(photo: Buffer, width: number, height: number, protect: readonly NormalizedBox[], wordRowsOf?: () => ContainedPhotoWordRow[]): Promise<FittedPhoto> {
  // ENG-2445 review — a trial fit first, never extended: the photo's place may still move clear of the words, and the
  // paid extension is made once, for the place it ends at.
  const trial = await cachedPhotoFit(photo, width, height, protect, [], wordRowsOf ? false : undefined)
  const box = trial.letterbox
  if (!box || !wordRowsOf || !isContainedPhotoFit(trial.edits)) return trial
  // ENG-2459 — the words always go with it (even where the middle is clear of them): an extension made for another
  // layout is reused only where it keeps these words as clear (`extensionFitsLayout`).
  return cachedPhotoFit(photo, width, height, protect, wordRowsOf())
}

/**
 * Where the eyebrow is set (px): at the foot of its own slot, else a fixed step above the headline's box (the
 * legacy placement, ENG-416). Null with no eyebrow. PURE.
 */
function eyebrowPlacement(params: ComposeSatoriSlideParams, headlineBox: { x: number; y: number; w: number }): { x: number; baseline: number; boxWidth: number; size: number } | null {
  if (!(params.slide.eyebrow ?? '').trim()) return null
  const raw = params.safeArea?.slots.eyebrow
  const slot = raw?.presence === 'forbidden' ? undefined : raw
  const size = slot?.typography.sizePx ?? 23
  const own = slot ? slotBoxPx(slot.box, params.width, params.height) : null
  return {
    x: own?.x ?? headlineBox.x,
    baseline: own ? own.y + own.h - Math.round(size * 0.14) : Math.max(size, headlineBox.y - Math.round(size * 1.2)),
    boxWidth: own?.w ?? headlineBox.w,
    size,
  }
}
/** ENG-2208 review — the eyebrow's drawn line (px): a capital's height above its baseline, its descenders below. */
function eyebrowInkBox(at: { x: number; baseline: number; boxWidth: number; size: number }) {
  return { x: at.x, y: at.baseline - at.size, w: at.boxWidth, h: Math.round(at.size * 1.3) }
}

/**
 * ENG-2208 — where the slide's words will be drawn (slide px, the drawn lines' extents as the layout lays
 * them, before any is drawn) and the luminance of the colour each asks for: what the under-copy gradient
 * reads against. PURE but for registering the faces.
 */
export function underCopyGradientRegions(params: ComposeSatoriSlideParams): Array<CopyGradientRegion & { slot: SatoriTextItemSlot }> {
  const faces = slideTextFaces(params.theme)
  const luminanceOf = (color: string) => {
    const [r, g, b] = hexToRgb(isBrandHex(color) ? color : '#ffffff') ?? [255, 255, 255]
    return relativeLuminance(r, g, b)
  }
  const regionOf = (extent: { x: number; y: number; w: number; h: number }, color: string, slot: SatoriTextItemSlot): CopyGradientRegion & { slot: SatoriTextItemSlot } => ({
    slot,
    region: {
      x0: Math.max(0, Math.floor(extent.x)), y0: Math.max(0, Math.floor(extent.y)),
      x1: Math.min(params.width, Math.ceil(extent.x + extent.w)), y1: Math.min(params.height, Math.ceil(extent.y + extent.h)),
    },
    markLuminance: luminanceOf(color),
  })
  const regions: Array<CopyGradientRegion & { slot: SatoriTextItemSlot }> = []
  const headline = fitHeadlineText(params, faces)
  if (headline) {
    const slot = params.headlineSlot
    const above = (params.slide.eyebrow ?? '').trim() ? Math.round((params.safeArea?.slots.eyebrow?.typography.sizePx ?? 23) * 1.6) : 0
    const extent = paintedExtent({ box: headline.box, lines: headline.layout.lines.length, sizePx: headline.layout.sizePx, lineHeight: headline.lineHeight, verticalAlign: slot.verticalAlign, above })
    regions.push(regionOf(extent, slot.colorSemantics?.baseColor ?? slot.typography?.color ?? params.theme.foreground, 'headline'))
    // ENG-2208 review — the eyebrow, in its own slot or above the headline's box, in the accent it is set in.
    const eyebrow = eyebrowPlacement(params, headline.box)
    if (eyebrow) regions.push(regionOf(eyebrowInkBox(eyebrow), params.theme.accent, 'eyebrow'))
  }
  const body = fitBodyText(params, faces)
  if (body) {
    const slot = params.bodySlot
    // ENG-2398 — where the body is drawn, moved clear of the headline on the plain cover.
    const box = { ...body.box, y: body.box.y + plainCoverBodyShiftPx(params, faces) }
    const extent = paintedExtent({ box, lines: body.layout.lines.length, sizePx: body.layout.sizePx, lineHeight: body.lineHeight, verticalAlign: slot.verticalAlign })
    regions.push(regionOf(extent, slot.colorSemantics?.baseColor ?? slot.typography?.color ?? params.theme.foreground, 'body'))
  }
  // The second block may move clear of the others as it is laid: its whole box stands in.
  const secondary = params.secondaryBodySlot
  if (secondary && secondary.presence !== 'forbidden' && (params.slide.secondaryBody ?? '').trim()) {
    const box = slotBoxPx(secondary.box, params.width, params.height)
    regions.push(regionOf(box, secondary.colorSemantics?.baseColor ?? secondary.typography?.color ?? params.theme.foreground, 'secondary_body'))
  }
  return regions.filter(({ region }) => region.x1 > region.x0 && region.y1 > region.y0)
}

interface CleanBackground {
  png: Buffer
  /** ENG-2229 — the fitted photo alone, before the fade (`keepPicture` with `photoFit` / `underCopyGradient`). */
  picture?: Buffer
  photoFit?: SatoriSlideMetrics['photoFit']
  photoFaces?: PixelBox[]
  /** ENG-2430 — the middle of the drawn photo, where its subject (a product, a person) sits (slide px): the logo keeps off it. */
  photoSubject?: PixelBox
  /** ENG-2430 — the drawn photo covers most of the page (a full-bleed photo): its middle is not avoided. */
  photoFillsPage?: boolean
  /** ENG-2392 — the photo was drawn whole on its own colour (`fill`): no fade or scrim under the words. */
  wholePhoto?: { fill: string }
  underCopyGradient?: SatoriSlideMetrics['underCopyGradient']
  /** The copy regions the drawn gradient was read against: every drawn word must lie in one. */
  gradientRegions?: CopyGradientRegion[]
  /** ENG-2404 — where a photo shown whole over a blur of itself lies (slide px): letters on it are read there. */
  containedPhoto?: PixelBox
}

/** ENG-2208 review — a clean background per params object and its contents: the layout pass and the compose read one. */
const cleanBackgrounds = new WeakMap<ComposeSatoriSlideParams, { key: string; clean: Promise<CleanBackground> }>()
const bufferIds = new WeakMap<Buffer, number>()
let nextBufferId = 0
function cleanBackgroundKey(params: ComposeSatoriSlideParams): string {
  // The photo and the logo by identity (JSON would spell their bytes out); everything else by value.
  const idOf = (buffer: Buffer | undefined) => {
    if (!buffer) return null
    if (!bufferIds.has(buffer)) bufferIds.set(buffer, ++nextBufferId)
    return bufferIds.get(buffer)!
  }
  return JSON.stringify({ ...params, background: idOf(params.background), logo: idOf(params.logo) })
}
function cachedCleanBackground(params: ComposeSatoriSlideParams): Promise<CleanBackground> {
  const key = cleanBackgroundKey(params)
  const cached = cleanBackgrounds.get(params)
  if (cached && cached.key === key) return cached.clean
  const clean = composeCleanBackground(params)
  clean.catch(() => cleanBackgrounds.delete(params))
  cleanBackgrounds.set(params, { key, clean })
  return clean
}

/**
 * ENG-2430 (Andre, 27 Nov) — the middle of a drawn photo: 60% of its width, 70% of its height. A product photo or a
 * portrait keeps its subject there, so the logo badge is never stamped onto it (production Kettle & Co `7cda50fe`:
 * the badge sat on the can). Over a full-page photo it reaches neither the top corners nor the bottom edge. PURE.
 */
export function photoSubjectBox(photo: PixelBox): PixelBox {
  const width = photo.x1 - photo.x0
  const height = photo.y1 - photo.y0
  return { x0: photo.x0 + width * 0.2, y0: photo.y0 + height * 0.15, x1: photo.x1 - width * 0.2, y1: photo.y1 - height * 0.15 }
}

/** ENG-2430 — a photo drawn over at least 70% of the page is the page, not a window the logo should keep off. PURE. */
function fillsPage(photo: PixelBox, page: { width: number; height: number }): boolean {
  return (photo.x1 - photo.x0) * (photo.y1 - photo.y0) >= 0.7 * page.width * page.height
}

/** The under-copy gradient was drawn: it replaced the style's fade and the archetype scrim. */
const gradientDrawn = (clean: Pick<CleanBackground, 'underCopyGradient'>) => Boolean(clean.underCopyGradient && 'scrims' in clean.underCopyGradient)

async function composeCleanBackground(params: ComposeSatoriSlideParams): Promise<CleanBackground> {
  const base = sharp({
    create: { width: params.width, height: params.height, channels: 4, background: params.theme.background },
  })
  const layers: sharp.OverlayOptions[] = []
  const clean: Omit<CleanBackground, 'png'> = {}
  if (params.background) {
    const media = normalizedBoxPx(
      params.referenceLayout?.mediaBox ?? { x: 0, y: 0, width: 1, height: 1 },
      params.width,
      params.height,
    )
    if (params.photoFit || params.underCopyGradient) {
      // ENG-2208 — a painted deck's template slide crops its photo as the photo pastes do (its lettering
      // and people kept whole, else its salient part), where a centre crop cut heads and signs.
      const protect = params.photoFit?.protect ?? []
      const whole = params.photoFit?.whole ? await wholePhotoBesideWords(params, params.background, media) : null
      // ENG-2404 — the rows the words are drawn in (the picture area's own px): a photo shown whole over a blur of itself
      // (its lettering wider than the area) stands clear of them where it can, not under the headline.
      // Only words over the picture area count: across as well as down (a photo on the right, its headline on the left).
      const wordRows = () => underCopyGradientRegions(params)
        .filter(({ region }) => region.x1 > media.left && region.x0 < media.left + media.width && region.y1 > media.top && region.y0 < media.top + media.height)
        // The headline, eyebrow and second block are kept off the photo before the body (`containedPhotoTop`).
        .map(({ region, slot }) => ({ y0: region.y0 - media.top, y1: region.y1 - media.top, title: slot !== 'body' }))
      const fitted = whole ?? await fittedPhotoFor(params.background, media.width, media.height, protect, wordRows)
      clean.photoFit = { edits: fitted.edits, scale: Math.round(fitted.scale * 100) / 100, protected: protect.length }
      if (whole) clean.wholePhoto = { fill: `#${whole.edits[0]!.slice('whole_photo_on_'.length)}` }
      if (fitted.letterbox && isContainedPhotoFit(fitted.edits)) {
        const at = fitted.letterbox
        clean.containedPhoto = { x0: media.left + at.left, y0: media.top + at.top, x1: media.left + at.left + at.width, y1: media.top + at.top + at.height }
      }
      const rect = fitted.photoRect ?? { left: 0, top: 0, width: media.width, height: media.height }
      const faces = protect.flatMap(({ face }: PersonKeepBox) => face ? [{
        x0: media.left + rect.left + face.x * rect.width, y0: media.top + rect.top + face.y * rect.height,
        x1: media.left + rect.left + (face.x + face.width) * rect.width, y1: media.top + rect.top + (face.y + face.height) * rect.height,
      }] : [])
      if (faces.length > 0) clean.photoFaces = faces
      const drawnPhoto = {
        x0: media.left + Math.max(0, rect.left), y0: media.top + Math.max(0, rect.top),
        x1: media.left + Math.min(media.width, rect.left + rect.width), y1: media.top + Math.min(media.height, rect.top + rect.height),
      }
      clean.photoSubject = photoSubjectBox(drawnPhoto)
      clean.photoFillsPage = fillsPage(drawnPhoto, params)
      if (params.keepPicture) clean.picture = await sharp(fitted.raw, { raw: { width: media.width, height: media.height, channels: 3 } }).png().toBuffer()
      let raw: Buffer = fitted.raw
      if (params.underCopyGradient) {
        // ENG-2208 — the under-tint style drawn as its painted slides' full-bleed paste draws it: the
        // reference's own scrims, then the copy gradient just strong enough for the words to read at
        // contrast 7 (`blendCopyGradient`), read against these words and this photo.
        const box = { x0: media.left, y0: media.top, x1: media.left + media.width, y1: media.top + media.height }
        const layer = new Float32Array(fitted.raw.length)
        for (let i = 0; i < layer.length; i++) layer[i] = fitted.raw[i]
        blendReferenceScrims(layer, media.width, media.height, params.underCopyGradient.scrims)
        const regions = underCopyGradientRegions(params).filter(({ region }) => region.x1 > box.x0 && region.x0 < box.x1 && region.y1 > box.y0 && region.y0 < box.y1)
        const gradient = blendCopyGradient({ layer, box, regions })
        const minContrast = 'refused' in gradient ? null : weakestCopyContrast(layer, box, regions)
        if ('refused' in gradient) {
          clean.underCopyGradient = gradient
        } else if (minContrast !== null && minContrast < FULL_BLEED_COPY_CONTRAST) {
          // ENG-2208 review — one side's gradient can undo the other's read (the paste refuses then): never less
          // readable than the fade and scrim it replaces.
          clean.underCopyGradient = { refused: 'copy_unreadable', detail: { contrast: Math.round(minContrast * 100) / 100 } }
        } else {
          clean.underCopyGradient = { scrims: gradient.scrims, minContrast: minContrast === null ? null : Math.round(minContrast * 100) / 100 }
          clean.gradientRegions = regions
          raw = Buffer.alloc(layer.length)
          for (let i = 0; i < layer.length; i++) raw[i] = Math.max(0, Math.min(255, Math.round(layer[i])))
        }
      }
      layers.push({
        input: await sharp(raw, { raw: { width: media.width, height: media.height, channels: 3 } }).png().toBuffer(),
        left: media.left,
        top: media.top,
      })
    } else {
      const drawnPhoto = { x0: media.left, y0: media.top, x1: media.left + media.width, y1: media.top + media.height }
      clean.photoSubject = photoSubjectBox(drawnPhoto)
      clean.photoFillsPage = fillsPage(drawnPhoto, params)
      layers.push({
        input: await sharp(params.background)
          .resize(media.width, media.height, { fit: 'cover', position: 'centre' })
          .png()
          .toBuffer(),
        left: media.left,
        top: media.top,
      })
    }
  }
  // ENG-2208 — the drawn gradient replaces the style's fade; refused, the fade draws as before. ENG-2392 — a whole photo
  // beside the words leaves them on its plain colour: no fade.
  const treatments = gradientDrawn(clean) || clean.wholePhoto ? [] : legibilityTreatmentsFor(params)
  for (const treatment of treatments) {
    const input = treatmentSvg(params.width, params.height, treatment, params.theme.background)
    if (input) layers.push({ input })
  }
  return { png: await base.composite(layers).png().toBuffer(), ...clean }
}

/** The archetype's own bottom scrim, unless the under-copy gradient already made the words read (the paste draws none). */
function archetypeScrimOpacity(params: ComposeSatoriSlideParams, clean: CleanBackground): number {
  if (gradientDrawn(clean) || clean.wholePhoto) return 0
  return typeof params.archetype.gradientOpacity === 'number' ? params.archetype.gradientOpacity : 0.5
}

export interface ComposeSatoriSlideParams {
  slide: Pick<CarouselRenderSlide, 'headline' | 'body' | 'highlightPhrase' | 'eyebrow'> & Partial<Pick<CarouselRenderSlide, 'styleArchetypeRole' | 'secondaryBody'>>
  archetype: CarouselSlideArchetype
  headlineSlot: CarouselTextSlotContract
  bodySlot: CarouselTextSlotContract
  /**
   * ENG-762 — the reference's second text block (a card's label rows, a title line under the
   * picture), drawn in its own measured box with its own type and colour. Absent = nothing drawn.
   */
  secondaryBodySlot?: CarouselTextSlotContract
  theme: Pick<CarouselRenderTheme, 'background' | 'foreground' | 'accent'>
    & Partial<Pick<CarouselRenderTheme, 'headingFontDataUrl' | 'headingFontResolvedName' | 'headingFontVariable' | 'fontProvenance' | 'logoPlacement'>>
  width: number
  height: number
  /** Text-free AI field; absent → solid theme background. */
  background?: Buffer
  /** Workspace brand mark; composited into the detected slot at measured aspect. */
  logo?: Buffer
  /** Reconciled scan geometry. Coordinates are normalized to the source slide's 4:5 plane. */
  referenceLayout?: CarouselReferenceLayout
  /**
   * Resolved safe-area geometry (ENG-416). When supplied, text is painted into the RESOLVED slot
   * boxes — clamped to the safe margins and carved clear of the logo/header — never the raw slot
   * boxes, and the returned metrics carry the geometry verdict.
   */
  safeArea?: CarouselSafeAreaContract
  // ENG-845 — no photo credit is drawn on a slide. A web-found photo is credited in the post
  // caption instead ("Photo: outlet", `src/lib/content/photo-credits.ts`), Andre, 26 Sept 2026.
  /**
   * ENG-866 — the copy-fit fallback only: the smallest size (px) a slot's type may shrink to, the
   * slot's readable minimum, in place of the usual 0.7× floor. A slot not named keeps the usual
   * floor. Absent on every ordinary render.
   */
  fitFloorPx?: { headline?: number; body?: number }
  /**
   * ENG-2208 — a painted deck's template slide: its photo is cropped as the photo pastes crop it
   * (`fitPhotoToWindow`, `protect` — the photo's lettering and people — kept whole), at any scale. Absent:
   * the centre crop, as every other template draws.
   */
  photoFit?: {
    protect?: NormalizedBox[]
    /**
     * ENG-2392 (Andre, 26 Nov: "whole photo, plain colour") — a brand's own saved product photo on the plain cover: shown
     * whole ({@link wholePhotoBesideWords}) in the free space beside the words, the photo's own background colour filling
     * the rest, with no fade. With too little free space it is cropped as before.
     */
    whole?: true
  }
  /**
   * ENG-2208 — an under-tint style's template slide (`underTintFallbackLayout`): the reference's scrims
   * (`bandPx` in slide px, `insetPx` to the analysed spot's edge) and the full-bleed paste's copy gradient, drawn under these words, in place of the
   * layout's fade and the archetype scrim. Refused (no gradient reads), the fade and scrim draw as before.
   */
  underCopyGradient?: { scrims: ReferenceScrim[] }
  /** ENG-2229 — also return the fitted photo alone (`picture`), before any fade: the deck layout saves it. */
  keepPicture?: boolean
  /**
   * ENG-2229 (Andre, 21 Nov: "there must always be contrast") — the deck layout's stricter legibility: a highlight
   * colour that does not reach the headline's contrast is drawn in the headline's own colour, and the eyebrow's colour
   * is checked like body text. Absent: today's behaviour for every other renderer.
   */
  strictLegibility?: boolean
  /**
   * ENG-2398 — the plain cover: slide 1 drawn in the plain layout because its painted cover was refused. Only here does a
   * headline over a photo take a panel when the body does.
   */
  plainCover?: true
  /**
   * ENG-2509 — a template slide's words over a photo: the ground under their letters is read finely as well
   * ({@link inkGroundReading}), and a busy or too-dark (too-light) ground gives them a panel. Absent: as before.
   */
  inkGround?: true
  /**
   * ENG-2509 — the one automatic fix of a template slide whose words a person would still struggle to read: every text
   * block over a photo takes a solid panel of the brand's background colour.
   */
  solidTextPanels?: true
}

export type SatoriTextItemSlot = 'headline' | 'eyebrow' | 'body' | 'secondary_body'

export interface LayoutSatoriSlideTextResult {
  items: AbsoluteTextItem[]
  /** ENG-2229 — the slot each of `items` was laid for, index for index. */
  itemSlots: SatoriTextItemSlot[]
  metrics: SatoriSlideMetrics
  /** ENG-759 — panels to composite under the text; empty when every slot read cleanly. */
  panels: LegibilityPanel[]
}

/** The faces a slide's text is set in (ENG-2204): an uploaded heading face, else a catalogue face the brand chose. */
function slideTextFaces(theme: ComposeSatoriSlideParams['theme']) {
  const uploaded = registerUploadedHeadingFont(theme.headingFontDataUrl, theme.headingFontResolvedName, {
    variable: theme.headingFontVariable,
    source: theme.fontProvenance?.heading?.source,
  })
  const uploadedFace = uploaded.status === 'used' ? uploaded.name : null
  // ENG-2204 — a catalogue font the brand chose for the heading or body, drawn from its static faces.
  // An uploaded heading face wins, as before.
  const catalogHeading: CatalogFaceResult = uploadedFace ? { status: 'absent' as const } : registerChosenCatalogFont(theme.fontProvenance?.heading)
  const catalogBody = registerChosenCatalogFont(theme.fontProvenance?.body)
  const headingFace = uploadedFace ?? (catalogHeading.status === 'used' ? catalogHeading.name : null)
  const bodyFace = catalogBody.status === 'used' ? catalogBody.name : null
  return { uploaded, uploadedFace, catalogHeading, catalogBody, headingFace, bodyFace }
}

/** How the headline's words fit its slot (lines, size): the layout's own fit, no background read. Null with none drawn. */
function fitHeadlineText(params: ComposeSatoriSlideParams, faces: ReturnType<typeof slideTextFaces>) {
  const headlineText = (params.slide.headline ?? '').trim()
  if (!headlineText || params.headlineSlot.presence === 'forbidden') return null
  const { archetype } = params
  const slot = params.headlineSlot
  const resolved = params.safeArea?.slots.headline
  const box = slotBoxPx(resolved?.box ?? slot.box, params.width, params.height)
  const maxLinesAllowed = resolved?.budget.maxLines ?? slot.maxLines
  const family = slot.typography?.family ?? archetype.headingFamily
  const weight = slot.typography?.weight ?? archetype.headingWeight
  const sizeBase = slot.typography?.sizePx ?? archetype.headingSizePx
  const slotLineHeight = slot.typography?.lineHeight ?? archetype.headingLineHeight
  const headingScale = faceWidthScale(faces.uploadedFace ? 1 : catalogWidthScale(faces.catalogHeading, weight), headlineText)
  const text = archetype.headingUppercase ? headlineText.toUpperCase() : headlineText
  const { layout, lineHeight } = layoutSlotLines({
    text, rtl: readsRtl(headlineText, params.slide), maxLines: maxLinesAllowed, box, sizePx: sizeBase, weight,
    lineHeight: slotLineHeight, floorPx: params.fitFloorPx?.headline, widthScale: headingScale,
  })
  return { box, family, weight, lineHeight, headingScale, layout }
}

/** How the body's words fit its slot: the layout's own fit, no background read. Null with none drawn. */
/**
 * ENG-2208 — how a body slot with no type of its own is set (its weight is the archetype's `bodyWeight`): the one
 * spelling the template's size-only compose sets such a slot by.
 */
export const CAROUSEL_BODY_TEXT_DEFAULTS = { family: 'sans', sizePx: 34, lineHeight: 1.35 } as const

function fitBodyText(params: ComposeSatoriSlideParams, faces: ReturnType<typeof slideTextFaces>) {
  const bodyText = (params.slide.body ?? '').trim()
  if (!bodyText || params.bodySlot.presence === 'forbidden') return null
  const slot = params.bodySlot
  const resolved = params.safeArea?.slots.body
  const box = slotBoxPx(resolved?.box ?? slot.box, params.width, params.height)
  const maxLinesAllowed = resolved?.budget.maxLines ?? slot.maxLines
  const weight = slot.typography?.weight ?? params.archetype.bodyWeight
  // ENG-759 — the end card's line is NOT set at headline scale after all: on staging b209f40e the
  // reference's closing slot is one 35-character line, and the larger type shrank past the 0.7×
  // floor and FAILED the slide (`copy_fit_exhausted`). The mark carries the end card; the line
  // keeps the reference's own size.
  const sizeBase = slot.typography?.sizePx ?? CAROUSEL_BODY_TEXT_DEFAULTS.sizePx
  const slotLineHeight = slot.typography?.lineHeight ?? CAROUSEL_BODY_TEXT_DEFAULTS.lineHeight
  const bodyScale = faceWidthScale(catalogWidthScale(faces.catalogBody, weight), bodyText)
  const { layout, lineHeight } = layoutSlotLines({
    text: bodyText, rtl: readsRtl(bodyText, params.slide), maxLines: maxLinesAllowed, box, sizePx: sizeBase, weight,
    lineHeight: slotLineHeight, floorPx: params.fitFloorPx?.body, widthScale: bodyScale,
  })
  return { box, weight, lineHeight, bodyScale, layout }
}

/** A slot's fit as the metrics record it. PURE. */
function slotMetrics(layout: SlotLayout): SlotRenderMetrics {
  return { lines: layout.lines.length, fontSizePx: layout.sizePx, fitScale: layout.fitScale, truncated: layout.truncated }
}

/**
 * ENG-2207 — the headline's and body's lines and size as `layoutSatoriSlideText` fits them, with no background
 * composed or sampled (the same faces, width scale, case, box width, line budget and floor). PURE but for
 * registering the faces.
 */
export function measureSatoriSlideText(params: ComposeSatoriSlideParams): Pick<SatoriSlideMetrics, 'headline' | 'body'> {
  const faces = slideTextFaces(params.theme)
  const headline = fitHeadlineText(params, faces)
  const body = fitBodyText(params, faces)
  return { headline: headline ? slotMetrics(headline.layout) : null, body: body ? slotMetrics(body.layout) : null }
}

/** Layout-only copy-fit pass. It samples the composed background but does not render text pixels. */
export async function layoutSatoriSlideText(params: ComposeSatoriSlideParams): Promise<LayoutSatoriSlideTextResult> {
  const { clean: _clean, ...laid } = await layoutOnCleanBackground(params)
  return laid
}

/**
 * The layout over its clean background. ENG-2208 review — an under-copy gradient stands only when every word
 * drawn (the eyebrow, a second block where it was moved to) lies in a region it was read against: otherwise
 * the slide is laid out again with the style's fade and the archetype scrim, as before.
 */
/**
 * ENG-2392 — on a whole photo's plain fill, every text block is one colour, chosen at the body's contrast: a mid-grey
 * fill otherwise got a white headline (3:1 is enough for a headline) over black body text. Each slot asks for that
 * colour, and it reads on the fill, so each block keeps it.
 */
function withFlatFillInk(params: ComposeSatoriSlideParams, clean: CleanBackground): ComposeSatoriSlideParams {
  const fill = clean.wholePhoto?.fill
  if (!fill) return params
  const asked = (slot: CarouselTextSlotContract) => slot.colorSemantics?.baseColor ?? slot.typography?.color ?? params.theme.foreground
  const { color } = resolveReadableTextColor({
    preferred: asked(params.headlineSlot),
    backgrounds: [fill],
    fallbacks: [asked(params.bodySlot), params.theme.foreground, params.archetype.colors?.foreground ?? '', params.theme.accent],
    minimumContrast: 4.5,
  })
  const inked = (slot: CarouselTextSlotContract): CarouselTextSlotContract => ({
    ...slot,
    colorSemantics: { ...slot.colorSemantics, baseColor: color } as CarouselTextSlotContract['colorSemantics'],
  })
  return {
    ...params,
    headlineSlot: inked(params.headlineSlot),
    bodySlot: inked(params.bodySlot),
    ...(params.secondaryBodySlot ? { secondaryBodySlot: inked(params.secondaryBodySlot) } : {}),
  }
}

async function layoutOnCleanBackground(params: ComposeSatoriSlideParams): Promise<LayoutSatoriSlideTextResult & { clean: CleanBackground }> {
  const clean = await cachedCleanBackground(params)
  const laid = await layoutOnBackground(withFlatFillInk(params, clean), clean)
  if (!gradientDrawn(clean) || !params.underCopyGradient) return { ...laid, clean }
  const pad = 4
  const covered = (ink: { x0: number; y0: number; x1: number; y1: number }) => (clean.gradientRegions ?? []).some(({ region }) =>
    ink.x0 >= region.x0 - pad && ink.y0 >= region.y0 - pad && ink.x1 <= region.x1 + pad && ink.y1 <= region.y1 + pad)
  const inks = [
    ...(laid.metrics.textBlocks ?? []).map((block) => ({ slot: block.slot as string, x0: block.left, y0: block.top, x1: block.right, y1: block.bottom })),
    ...(laid.eyebrowInk ? [{ slot: 'eyebrow', x0: laid.eyebrowInk.x, y0: laid.eyebrowInk.y, x1: laid.eyebrowInk.x + laid.eyebrowInk.w, y1: laid.eyebrowInk.y + laid.eyebrowInk.h }] : []),
  ]
  const uncovered = inks.filter((ink) => !covered(ink)).map((ink) => ink.slot)
  if (uncovered.length === 0) return { ...laid, clean }
  const fallback: ComposeSatoriSlideParams = { ...params, underCopyGradient: undefined }
  const fallbackClean = await cachedCleanBackground(fallback)
  const again = await layoutOnBackground(fallback, fallbackClean)
  again.metrics.underCopyGradient = { refused: 'text_uncovered', detail: { slots: uncovered } }
  return { ...again, clean: fallbackClean }
}

/**
 * ENG-2219 — where every word lands and what it crosses (`metrics.placements`, `textBlocks`, `safeArea`, the items'
 * lines), as `layoutSatoriSlideText` lays them, with no background composed or sampled: a caller may try many sizes.
 * Its colours and panels are not judged (read against the plain page), so they are not returned.
 */
export async function layoutSatoriSlideGeometry(params: ComposeSatoriSlideParams): Promise<{
  items: AbsoluteTextItem[]
  itemSlots: SatoriTextItemSlot[]
  metrics: Pick<SatoriSlideMetrics, 'headline' | 'body' | 'placements' | 'textBlocks' | 'safeArea'>
}> {
  const { items, itemSlots, metrics: { headline, body, placements, textBlocks, safeArea } } = await layoutOnBackground(params, null)
  return { items, itemSlots, metrics: { headline, body, placements, textBlocks, safeArea } }
}

/** `clean` null: the geometry alone (`layoutSatoriSlideGeometry`), no background read. */
async function layoutOnBackground(params: ComposeSatoriSlideParams, clean: CleanBackground | null): Promise<LayoutSatoriSlideTextResult & { eyebrowInk?: { x: number; y: number; w: number; h: number } }> {
  const { width, height, archetype, theme } = params
  let eyebrowInk: { x: number; y: number; w: number; h: number } | undefined

  const gradientOpacity = clean ? archetypeScrimOpacity(params, clean) : 0
  const scrim = gradientOpacity > 0 ? scrimSvg(width, height, gradientOpacity) : null
  const legibilitySurface = clean && scrim
    ? await sharp(clean.png).composite([{ input: scrim }]).png().toBuffer()
    : clean?.png
  const sampledUnder = async (box: CarouselNormalizedBox) => legibilitySurface
    ? sampleBackgroundColors(legibilitySurface, box, width, height)
    : [theme.background]
  // ENG-2404 (staging 372b389d, slide 4) — letters on a photo shown whole over a blur of itself are read on the part of
  // the photo they lie on, as well as on their slot: a slot that is mostly blur can pass a colour that does not read on
  // the photo. The weaker of the two decides the panel. No such photo, or no letters on it: the slot's reading alone.
  const contrastOnContainedPhoto = async (color: string, ink: PaintedTextBlock): Promise<number> => {
    const photo = clean?.containedPhoto
    if (!photo || !legibilitySurface) return Number.POSITIVE_INFINITY
    const x0 = Math.max(ink.left, photo.x0), x1 = Math.min(ink.right, photo.x1)
    const y0 = Math.max(ink.top, photo.y0), y1 = Math.min(ink.bottom, photo.y1)
    if (x1 - x0 < 2 || y1 - y0 < 2) return Number.POSITIVE_INFINITY
    const under = await sampleBackgroundColors(legibilitySurface, { x: x0 / width, y: y0 / height, width: (x1 - x0) / width, height: (y1 - y0) / height }, width, height)
    return lowerContrastPercentile(color, under)
  }
  /**
   * ENG-2509 — on a template slide over a photo, the ground under the letters themselves, read finely (`inkGroundReading`):
   * the contrast a panel is decided on (0 for a busy ground). The solid fix (`solidTextPanels`) panels every block over a
   * photo. No photo, or not asked: no reading (`Infinity`), as before.
   */
  const inkGroundPhoto = Boolean((params.inkGround || params.solidTextPanels) && params.background && legibilitySurface)
  const inkGroundContrast = async (slot: 'headline' | 'body' | 'secondary_body', color: string, ink: PaintedTextBlock): Promise<number> => {
    if (!inkGroundPhoto) return Number.POSITIVE_INFINITY
    if (params.solidTextPanels) return 0
    const x0 = Math.max(0, Math.floor(ink.left)), x1 = Math.min(width, Math.ceil(ink.right))
    const y0 = Math.max(0, Math.floor(ink.top)), y1 = Math.min(height, Math.ceil(ink.bottom))
    if (x1 - x0 < 4 || y1 - y0 < 4) return Number.POSITIVE_INFINITY
    const rows = Math.max(2, Math.min(INK_GROUND_COLUMNS, Math.round(INK_GROUND_COLUMNS * (y1 - y0) / (x1 - x0))))
    const ground = await sampleBackgroundColors(legibilitySurface!, { x: x0 / width, y: y0 / height, width: (x1 - x0) / width, height: (y1 - y0) / height }, width, height, { columns: INK_GROUND_COLUMNS, rows })
    const reading = inkGroundReading(color, ground)
    metrics.colorsUsed.inkGround = { ...metrics.colorsUsed.inkGround, [slot]: { contrast: Math.round(reading.contrast * 100) / 100, spread: Math.round(reading.spread * 100) / 100 } }
    return reading.contrast
  }
  /** ENG-2509 — the panel's opacity when it was asked for by the ground under the letters (or the solid fix). */
  const inkGroundOpacity = params.solidTextPanels ? 1 : INK_GROUND_PANEL_OPACITY
  const items: AbsoluteTextItem[] = []
  const itemSlots: SatoriTextItemSlot[] = []
  const pushItem = (slot: SatoriTextItemSlot, item: AbsoluteTextItem) => {
    items.push(item)
    itemSlots.push(slot)
  }
  const faces = slideTextFaces(theme)
  const { uploaded, uploadedFace, catalogHeading, catalogBody, headingFace, bodyFace } = faces
  const placements: CarouselTextPlacement[] = []
  const metrics: SatoriSlideMetrics = {
    headline: null, body: null, highlightRun: 'absent',
    fontsUsed: { headline: null, body: null },
    uploadedFont: uploaded.status,
    ...(catalogHeading.status !== 'absent' || catalogBody.status !== 'absent'
      ? { catalogFonts: { heading: catalogHeading.status, body: catalogBody.status } }
      : {}),
    safeArea: null,
    ...(clean?.photoFit ? { photoFit: clean.photoFit } : {}),
    ...(clean?.photoFaces ? { photoFaces: clean.photoFaces } : {}),
    ...(clean?.underCopyGradient ? { underCopyGradient: clean.underCopyGradient } : {}),
    colorsUsed: {
      headlineRequested: null,
      headlineBase: null,
      headlineContrast: null,
      headlineAdjusted: false,
      headlineEmphasis: null,
      headlineEmphasisAdjusted: false,
      bodyRequested: null,
      bodyBase: null,
      bodyContrast: null,
      bodyAdjusted: false,
      headlinePanel: false,
      bodyPanel: false,
      ...(params.solidTextPanels && params.background ? { solidTextPanels: true as const } : {}),
    },
  }
  const panels: LegibilityPanel[] = []
  // ENG-857 — where each block's ink landed, so no panel and no other block is laid on it.
  const blocks: PaintedTextBlock[] = []

  const headlineFit = fitHeadlineText(params, faces)
  const bodyFit = fitBodyText(params, faces)
  // ENG-2398 (staging ec2c2fdf, 26 Nov) — over a photo, a headline gets the treatment the text under it gets: when no
  // colour lets the body read on the photo (it takes a panel), the headline takes one too, so a dark headline is never
  // left on a busy photo beside light text on a panel.
  // Only on the plain cover (a painted cover replaced by the plain layout), as the ticket asks: every other slide over a
  // photo is drawn as before.
  const bodyShift = plainCoverBodyShiftPx(params, faces)
  const bodyColor = bodyFit ? await bodyColorFor(params, sampledUnder, bodyShift) : null
  // The body's letters where they are drawn (moved clear of the headline on the plain cover, `plainCoverBodyShiftPx`), and
  // its weaker reading: on its slot, and on a photo shown whole over its blur where its letters lie on it (ENG-2404).
  const bodyLaid = bodyFit && bodyColor
    ? await (async () => {
        const box = { ...bodyFit.box, y: bodyFit.box.y + bodyShift }
        const extent = paintedExtent({ box, lines: bodyFit.layout.lines.length, sizePx: bodyFit.layout.sizePx, lineHeight: bodyFit.lineHeight, verticalAlign: bodyColor.slot.verticalAlign })
        const ink = inkBlock('body', extent, box, bodyFit.layout.lines, bodyFit.layout.sizePx, bodyFit.weight, bodyColor.slot.align, bodyFit.bodyScale)
        const slotContrast = Math.min(bodyColor.resolved.contrast, await contrastOnContainedPhoto(bodyColor.resolved.color, ink))
        const groundContrast = await inkGroundContrast('body', bodyColor.resolved.color, ink)
        return { box, extent, ink, contrast: Math.min(slotContrast, groundContrast), byGround: groundContrast < BODY_MIN_CONTRAST }
      })()
    : null
  const headlinePanelled = Boolean(params.plainCover && params.background && bodyLaid && bodyLaid.contrast < BODY_MIN_CONTRAST)
  if (headlineFit) {
    const headlineRtl = readsRtl(params.slide.headline ?? '', params.slide)
    const slot = slotForText(params.headlineSlot, headlineRtl)
    const resolved = params.safeArea?.slots.headline
    const { box, family, weight, lineHeight, headingScale, layout } = headlineFit
    const requestedColor = slot.colorSemantics?.baseColor ?? slot.typography?.color ?? theme.foreground
    const requestedEmphasisColor = slot.colorSemantics?.emphasisColor ?? theme.accent
    const sampledBackgrounds = await sampledUnder(resolved?.box ?? slot.box)
    let resolvedColor = resolveReadableTextColor({
      preferred: requestedColor,
      backgrounds: sampledBackgrounds,
      fallbacks: [theme.foreground, archetype.colors?.foreground ?? '', theme.accent],
      minimumContrast: HEADLINE_MIN_CONTRAST,
    })
    const fontFamily = headingFace ?? carouselFamilyFor(family)
    const eyebrowAbove = (params.slide.eyebrow ?? '').trim() ? Math.round((params.safeArea?.slots.eyebrow?.typography.sizePx ?? 23) * 1.6) : 0
    const headlineExtent = paintedExtent({ box, lines: layout.lines.length, sizePx: layout.sizePx, lineHeight, verticalAlign: slot.verticalAlign, above: eyebrowAbove })
    const headlineInk = inkBlock('headline', headlineExtent, box, layout.lines, layout.sizePx, weight, slot.align, headingScale)
    blocks.push(headlineInk)
    const headlineGround = await inkGroundContrast('headline', resolvedColor.color, headlineInk)
    const headlineByGround = headlineGround < HEADLINE_MIN_CONTRAST || Boolean(headlinePanelled && bodyLaid?.byGround)
    const headlinePanel = legibilityPanelFor({
      slot: 'headline',
      contrast: headlinePanelled ? 0 : Math.min(resolvedColor.contrast, await contrastOnContainedPhoto(resolvedColor.color, headlineInk), headlineGround),
      minimum: HEADLINE_MIN_CONTRAST,
      box: headlineExtent,
      canvas: { width, height }, color: theme.background,
      ...(headlineByGround ? { opacity: inkGroundOpacity } : {}),
    })
    if (headlinePanel) {
      panels.push(headlinePanel)
      metrics.colorsUsed.headlinePanel = true
      resolvedColor = resolveReadableTextColor({
        preferred: requestedColor,
        backgrounds: [headlinePanel.color],
        fallbacks: [theme.foreground, archetype.colors?.foreground ?? '', theme.accent],
        minimumContrast: 3,
      })
    }
    const resolvedEmphasis = resolveReadableTextColor({
      preferred: requestedEmphasisColor,
      backgrounds: headlinePanel ? [headlinePanel.color] : sampledBackgrounds,
      fallbacks: [theme.accent, resolvedColor.color, theme.foreground],
      minimumContrast: 3,
    })
    const color = resolvedColor.color
    // ENG-2229 — strict: the highlight must read as clearly as body text (4.5). A brand accent that does not ("EURO 2016",
    // an olive that cleared 3 on a dark photo and still looked dim) is drawn in the headline's own colour.
    const strictEmphasis = params.strictLegibility
      ? resolveReadableTextColor({
          preferred: requestedEmphasisColor,
          backgrounds: headlinePanel ? [headlinePanel.color] : sampledBackgrounds,
          fallbacks: [theme.accent],
          minimumContrast: STRICT_EMPHASIS_CONTRAST,
        })
      : null
    const strictEmphasisReads = Boolean(strictEmphasis && strictEmphasis.contrast >= STRICT_EMPHASIS_CONTRAST)
    const emphasisColor = !strictEmphasis ? resolvedEmphasis.color : strictEmphasisReads ? strictEmphasis.color : color
    if (strictEmphasis) {
      metrics.colorsUsed.headlineEmphasisContrast = strictEmphasisReads ? strictEmphasis.contrast : resolvedColor.contrast
    }
    const anchor = anchorX(slot, box)
    metrics.fontsUsed.headline = fontFamily
    const phrase = (params.slide.highlightPhrase ?? '').trim()
    const wantHighlight = phrase.length > 0
    const canRunHighlight = wantHighlight && (
      slot.colorSemantics?.emphasisMode !== 'none' || !slot.colorSemantics
    )
    let highlightRendered = false
    metrics.colorsUsed.headlineRequested = requestedColor
    metrics.colorsUsed.headlineBase = color
    metrics.colorsUsed.headlineContrast = resolvedColor.contrast
    metrics.colorsUsed.headlineAdjusted = resolvedColor.adjusted
    metrics.colorsUsed.headlineEmphasis = wantHighlight ? emphasisColor : null
    metrics.colorsUsed.headlineEmphasisAdjusted = wantHighlight && resolvedEmphasis.adjusted
    const matchTarget = archetype.headingUppercase ? phrase.toUpperCase() : phrase
    // ENG-2229 — a phrase on one line keeps today's match; one that wraps is drawn on each line it reaches.
    const wholeOnOneLine = layout.lines.some((line) => line.toLowerCase().includes(matchTarget.toLowerCase()))
    const slices = canRunHighlight && !wholeOnOneLine ? highlightSlicesByLine(layout.lines, matchTarget) : null
    const order = blockLines(layout.lines, headlineRtl)
    layout.lines.forEach((line, index) => {
      const baseline = firstBaseline(box.y, box.h, layout.sizePx, lineHeight, layout.lines.length, slot.verticalAlign)
        + index * Math.round(layout.sizePx * lineHeight)
      const slice = slices?.[index]
      const runs = slice
        ? highlightRunsAt(line, slice.start, slice.end, color, emphasisColor)
        : canRunHighlight && !highlightRendered && wholeOnOneLine
          ? highlightRuns(line, matchTarget, color, emphasisColor)
          : null
      if (runs) {
        highlightRendered = true
        pushItem('headline', {
          text: line,
          runs,
          baseline,
          fontSize: layout.sizePx,
          fontWeight: weight,
          color,
          fontFamily,
          ...anchor,
          ...order[index],
        })
      } else {
        pushItem('headline', { text: line, baseline, fontSize: layout.sizePx, fontWeight: weight, color, fontFamily, ...anchor, ...order[index] })
      }
    })
    metrics.headline = slotMetrics(layout)
    metrics.highlightRun = wantHighlight ? (highlightRendered ? 'rendered' : 'fallback_whole_headline') : 'absent'
    placements.push(paintedPlacement({
      slot: 'headline', box, lines: layout.lines, sizePx: layout.sizePx, lineHeight,
      weight, align: slot.align, verticalAlign: slot.verticalAlign, truncated: layout.truncated,
      fontFallback: headingFace === null, canvas: { width, height }, widthScale: headingScale,
    }))

    const eyebrow = (params.slide.eyebrow ?? '').trim()
    const rawEyebrowSlot = params.safeArea?.slots.eyebrow
    // A `forbidden` eyebrow means the contract found no STRIP above the headline — not that the
    // slide has no eyebrow. It resolves that way for any reference layout whose headline is the
    // topmost measured box, because `margins.top` is derived from a union that includes the
    // headline itself, leaving `headline.box.y - safeArea.y === 0`.
    //
    // Before ENG-416 the compositor always painted the eyebrow above the headline box, so treating
    // "no strip" as "no eyebrow" deleted visible copy. (Until ENG-685 every non-cover slide
    // carried a renderer-invented one; now an eyebrow is only what the copy pass stored, but a
    // stored one must still not vanish on a layout with no measured strip.) Fall back to that
    // legacy placement instead, and still record the placement so the audit reports the overlap
    // rather than the render hiding it.
    const eyebrowSlot = rawEyebrowSlot?.presence === 'forbidden' ? undefined : rawEyebrowSlot
    const eyebrowAt = eyebrowPlacement(params, box)
    if (eyebrow && eyebrowAt) {
      const eyebrowSize = eyebrowAt.size
      const eyebrowBox = eyebrowSlot ? slotBoxPx(eyebrowSlot.box, width, height) : null
      eyebrowInk = eyebrowInkBox(eyebrowAt)
      // ENG-2229 — strict: the eyebrow is small text, checked like the body (4.5) against what is under it.
      let eyebrowColor = theme.accent
      if (params.strictLegibility) {
        const ink = eyebrowInk
        const under = await sampledUnder({
          x: Math.max(0, ink.x / width), y: Math.max(0, ink.y / height),
          width: Math.max(1, Math.min(ink.w, width - ink.x)) / width, height: Math.max(1, Math.min(ink.h, height - ink.y)) / height,
        })
        const readable = resolveReadableTextColor({ preferred: theme.accent, backgrounds: under, fallbacks: [theme.foreground, theme.accent], minimumContrast: 4.5, bestWhenShort: true })
        eyebrowColor = readable.color
        metrics.colorsUsed.eyebrowContrast = readable.contrast
      }
      // ENG-2337 — beside a right-to-left headline the eyebrow ends (or centres) where the headline does.
      const eyebrowX = !headlineRtl ? eyebrowAt.x
        : slot.align === 'center' ? eyebrowAt.x + eyebrowAt.boxWidth / 2
          : eyebrowAt.x + eyebrowAt.boxWidth
      pushItem('eyebrow', {
        text: eyebrow,
        x: eyebrowX,
        baseline: eyebrowAt.baseline,
        fontSize: eyebrowSize,
        fontWeight: 700,
        color: eyebrowColor,
        // ENG-2204 — the brand's chosen body face (else its heading face), not a stand-in beside them.
        fontFamily: bodyFace ?? headingFace ?? carouselFamilyFor(slot.typography?.family ?? 'sans'),
        align: slot.align === 'right' ? 'right' : slot.align === 'center' ? 'center' : 'left',
        boxWidth: eyebrowAt.boxWidth,
        ...blockLines([eyebrow], readsRtl(eyebrow, params.slide))[0],
      })
      if (eyebrowBox) {
        placements.push(paintedPlacement({
          slot: 'eyebrow', box: eyebrowBox, lines: [eyebrow], sizePx: eyebrowSize, lineHeight: 1,
          weight: 700, align: slot.align, verticalAlign: 'bottom', truncated: false,
          fontFallback: false, canvas: { width, height },
          widthScale: faceWidthScale(bodyFace ? catalogWidthScale(catalogBody, 700) : headingFace && !uploadedFace ? catalogWidthScale(catalogHeading, 700) : 1, eyebrow),
        }))
      }
    }
  }

  if (bodyFit && bodyColor && bodyLaid) {
    const bodyRtl = readsRtl(params.slide.body ?? '', params.slide)
    const { slot, requestedColor } = bodyColor
    const { weight, lineHeight, bodyScale, layout } = bodyFit
    let resolvedColor = bodyColor.resolved
    // ENG-2398 — on the plain cover, letters that run into the headline's move down clear of them, before any panel is
    // drawn (`plainCoverBodyShiftPx`). Other slides are laid as before.
    const { box, extent: bodyExtent, ink: bodyInk } = bodyLaid
    blocks.push(bodyInk)
    const bodyPanel = legibilityPanelFor({
      slot: 'body', contrast: bodyLaid.contrast, minimum: BODY_MIN_CONTRAST,
      box: bodyExtent,
      canvas: { width, height }, color: theme.background,
      ...(bodyLaid.byGround ? { opacity: inkGroundOpacity } : {}),
    })
    if (bodyPanel) {
      panels.push(bodyPanel)
      metrics.colorsUsed.bodyPanel = true
      resolvedColor = resolveReadableTextColor({
        preferred: requestedColor,
        backgrounds: [bodyPanel.color],
        fallbacks: [theme.foreground, archetype.colors?.foreground ?? '', theme.accent],
        minimumContrast: 4.5,
      })
    }
    const color = resolvedColor.color
    const bodyFamily = bodyFace ?? carouselFamilyFor(slot.typography?.family ?? CAROUSEL_BODY_TEXT_DEFAULTS.family)
    const anchor = anchorX(slot, box)
    metrics.fontsUsed.body = bodyFamily
    metrics.colorsUsed.bodyRequested = requestedColor
    metrics.colorsUsed.bodyBase = color
    metrics.colorsUsed.bodyContrast = resolvedColor.contrast
    metrics.colorsUsed.bodyAdjusted = resolvedColor.adjusted
    const order = blockLines(layout.lines, bodyRtl)
    layout.lines.forEach((line, index) => {
      const baseline = firstBaseline(box.y, box.h, layout.sizePx, lineHeight, layout.lines.length, slot.verticalAlign)
        + index * Math.round(layout.sizePx * lineHeight)
      pushItem('body', { text: line, baseline, fontSize: layout.sizePx, fontWeight: weight, color, fontFamily: bodyFamily, ...anchor, ...order[index] })
    })
    metrics.body = slotMetrics(layout)
    placements.push(paintedPlacement({
      slot: 'body', box, lines: layout.lines, sizePx: layout.sizePx, lineHeight,
      weight, align: slot.align, verticalAlign: slot.verticalAlign, truncated: layout.truncated,
      fontFallback: false, canvas: { width, height }, widthScale: bodyScale,
    }))
  }

  // ENG-762 — the second text block. Rows (newline-separated) are laid out one after another at
  // one shared size, shrinking together in the same 8% steps `layoutSlot` uses, so a card's label
  // rows stay one type size. Colour is resolved against what is actually under the box — the pale
  // panel, not the dark canvas — with the reference's own colour as the first choice.
  const secondaryText = (params.slide.secondaryBody ?? '').replace(/\r/g, '').trim()
  const secondaryRtl = readsRtl(secondaryText, params.slide)
  const secondarySlot = params.secondaryBodySlot && slotForText(params.secondaryBodySlot, secondaryRtl)
  let secondaryTextBox: CarouselNormalizedBox | null = null
  if (secondaryText && secondarySlot && secondarySlot.presence !== 'forbidden') {
    const slotBox = slotBoxPx(secondarySlot.box, width, height)
    const weight = secondarySlot.typography?.weight ?? 400
    const sizeBase = secondarySlot.typography?.sizePx ?? 28
    const lineHeight = secondarySlot.typography?.lineHeight ?? 1.35
    const maxLinesAllowed = Math.max(1, secondarySlot.maxLines || 1)
    // ENG-2413 — the block's real box decides too: as many lines as its height holds at a size (their ink,
    // as `paintedExtent` measures it), never fewer than the slot's own line count. "Beyond traditional
    // Bengali music" in a narrow two-line box was cut to "Beyond / traditional" with room for more below.
    const allowedAt = (size: number) => {
      const pitch = Math.max(1, Math.round(size * lineHeight))
      return Math.max(maxLinesAllowed, 1 + Math.floor((slotBox.h - Math.round(size * 1.16)) / pitch))
    }
    const rows = secondaryText.split(/\n+/).map((row) => row.trim()).filter(Boolean)
    // A cut is drawn words that differ from the copy: a clipped word, a row left out. Copy that has its own "…" is no cut.
    const sourceWords = rows.join(' ').replace(/\s+/g, ' ')
    const cut = (rowsLaid: SlotLayout[]) => rowsLaid.flatMap((row) => row.lines).join(' ').replace(/\s+/g, ' ') !== sourceWords
    let sizePx = sizeBase
    const secondaryScale = faceWidthScale(catalogWidthScale(catalogBody, weight), secondaryText)
    let laid = rows.map((row) => layoutSlot(row, 99, slotBox.w, sizePx, weight, undefined, secondaryScale))
    let total = laid.reduce((sum, row) => sum + row.lines.length, 0)
    // Set smaller for too many lines, or for a word too wide for the box (ENG-866's rule for the headline).
    while ((total > allowedAt(sizePx) || cut(laid)) && sizePx > sizeBase * 0.7) {
      sizePx = Math.round(sizePx * 0.92)
      laid = rows.map((row) => layoutSlot(row, 99, slotBox.w, sizePx, weight, undefined, secondaryScale))
      total = laid.reduce((sum, row) => sum + row.lines.length, 0)
    }
    // Still too long at its smallest: the rows that fit, then the next row clamped on the lines left (ending on
    // "…" where its own words are cut); later rows are left out. Either way the cut is on the record
    // (`truncated`), and the slide goes to a reviewer (`secondary_body_shortened`).
    const allowed = allowedAt(sizePx)
    if (total > allowed) {
      const kept: typeof laid = []
      let left = allowed
      for (let index = 0; index < laid.length && left > 0; index++) {
        const row = laid[index]!
        if (row.lines.length <= left) {
          kept.push(row)
          left -= row.lines.length
          continue
        }
        kept.push(layoutSlot(rows[index]!, left, slotBox.w, sizePx, weight, sizePx, secondaryScale))
        break
      }
      laid = kept
    }
    const lines = laid.flatMap((row) => row.lines)
    const truncated = cut(laid)
    // ENG-857 — the block never lands on the headline's (or the body's) ink. Torchlight 10's cover
    // sets it in a box touching the headline's; a headline or a block that runs past its box would
    // print one over the other. It moves away from what it hit, a gap clear, as far as the canvas allows.
    const extentAt = (boxY: number) => paintedExtent({ box: { ...slotBox, y: boxY }, lines: lines.length, sizePx, lineHeight, verticalAlign: secondarySlot.verticalAlign })
    let shiftedPx = 0
    for (const other of [...blocks]) {
      const extent = extentAt(slotBox.y + shiftedPx)
      const mine = inkBlock('secondary_body', extent, slotBox, lines, sizePx, weight, secondarySlot.align, secondaryScale)
      const cleared = { ...other, top: other.top - TEXT_BLOCK_GAP_PX, bottom: other.bottom + TEXT_BLOCK_GAP_PX }
      if (!textBlocksOverlap(mine, cleared)) continue
      const below = (mine.top + mine.bottom) / 2 >= (other.top + other.bottom) / 2
      const wanted = below ? cleared.bottom - mine.top : cleared.top - mine.bottom
      // Never off the canvas: what it cannot clear is reported (`textOverlap`), not hidden.
      const room = below ? height - mine.bottom : -mine.top
      shiftedPx += below ? Math.min(wanted, Math.max(0, room)) : Math.max(wanted, Math.min(0, room))
    }
    const box = { ...slotBox, y: slotBox.y + shiftedPx }
    const secondaryExtent = extentAt(box.y)
    const secondaryInk = inkBlock('secondary_body', secondaryExtent, box, lines, sizePx, weight, secondarySlot.align, secondaryScale)
    blocks.push(secondaryInk)
    const requestedColor = secondarySlot.colorSemantics?.baseColor ?? secondarySlot.typography?.color ?? theme.foreground
    const sampledBackgrounds = await sampledUnder({ ...secondarySlot.box, y: box.y / height })
    const fallbacks = [theme.foreground, archetype.colors?.foreground ?? '', '#111111', theme.accent]
    let resolvedColor = resolveReadableTextColor({
      preferred: requestedColor,
      backgrounds: sampledBackgrounds,
      fallbacks,
      minimumContrast: 4.5,
    })
    // ENG-857 — the second block reads like the other two: where no colour reaches the floor over
    // the picture, it gets its own panel (ENG-759) instead of black type on a dark photo.
    const secondaryGround = await inkGroundContrast('secondary_body', resolvedColor.color, secondaryInk)
    const secondaryPanel = legibilityPanelFor({
      slot: 'secondary_body', contrast: Math.min(resolvedColor.contrast, await contrastOnContainedPhoto(resolvedColor.color, secondaryInk), secondaryGround), minimum: 4.5,
      box: secondaryExtent,
      canvas: { width, height }, color: theme.background,
      ...(secondaryGround < 4.5 ? { opacity: inkGroundOpacity } : {}),
    })
    if (secondaryPanel) {
      panels.push(secondaryPanel)
      metrics.colorsUsed.secondaryBodyPanel = true
      resolvedColor = resolveReadableTextColor({
        preferred: requestedColor,
        backgrounds: [secondaryPanel.color],
        fallbacks,
        minimumContrast: 4.5,
      })
    }
    const family = bodyFace ?? carouselFamilyFor(secondarySlot.typography?.family ?? 'sans')
    const anchor = anchorX(secondarySlot, box)
    const order = laid.flatMap((row) => blockLines(row.lines, secondaryRtl))
    lines.forEach((line, index) => {
      const baseline = firstBaseline(box.y, box.h, sizePx, lineHeight, lines.length, secondarySlot.verticalAlign)
        + index * Math.round(sizePx * lineHeight)
      pushItem('secondary_body', { text: line, baseline, fontSize: sizePx, fontWeight: weight, color: resolvedColor.color, fontFamily: family, ...anchor, ...order[index] })
    })
    metrics.secondaryBody = {
      lines: lines.length, fontSizePx: sizePx, fitScale: sizePx / sizeBase, truncated,
      ...(shiftedPx !== 0 ? { shiftedPx } : {}),
    }
    secondaryTextBox = paintedPlacement({
      slot: 'body', box, lines, sizePx, lineHeight, weight, align: secondarySlot.align,
      verticalAlign: secondarySlot.verticalAlign, truncated, fontFallback: false, canvas: { width, height },
      widthScale: secondaryScale,
    }).box
  }

  // ENG-857 — every panel gives way to the other blocks' ink; any two blocks still overlapping
  // (the canvas ran out before the second block cleared the first) are reported, never hidden.
  const clearedPanels = clearPanelsOfNeighbours(panels, blocks)
  panels.splice(0, panels.length, ...clearedPanels)
  if (blocks.some((block, index) => blocks.slice(index + 1).some((other) => textBlocksOverlap(block, other)))) {
    metrics.textOverlap = true
  }

  // ENG-847 — the logo goes where it covers none of the text just laid out (the first choice
  // when it is clear), and the audit judges the logo where it is actually stamped.
  const stampedLogo = params.logo
    ? resolveStampedLogoBox({
        logoPlacement: theme.logoPlacement,
        detectedBox: params.referenceLayout?.logoSlot?.box,
        endCard: params.slide.styleArchetypeRole === 'close_cta',
        avoid: [
          ...placements.map((placement) => placement.box),
          ...(secondaryTextBox ? [secondaryTextBox] : []),
          // ENG-2430 — and the subject of a photo set in a window (a product photo): the badge is never stamped onto the
          // product. Not over a photo that fills the page, where a brand's own spot or the style's masthead is kept, nor
          // the end card's large centred mark.
          ...(clean?.photoSubject && !clean.photoFillsPage && params.slide.styleArchetypeRole !== 'close_cta' ? [{
            x: clean.photoSubject.x0 / width, y: clean.photoSubject.y0 / height,
            width: (clean.photoSubject.x1 - clean.photoSubject.x0) / width, height: (clean.photoSubject.y1 - clean.photoSubject.y0) / height,
          }] : []),
        ],
        instagram: params.safeArea?.instagram,
      })
    : null
  metrics.logo = stampedLogo

  if (items.some((item) => hasRtl(item.text) && hasUndrawableRtl(item.text))) metrics.undrawableScript = true

  metrics.placements = placements
  metrics.textBlocks = blocks
  if (params.safeArea) {
    metrics.safeArea = evaluateCarouselSafeAreaFit({
      contract: stampedLogo ? withStampedLogoRegion(params.safeArea, stampedLogo) : params.safeArea,
      placements,
    })
  }

  return { items, itemSlots, metrics, panels, ...(eyebrowInk ? { eyebrowInk } : {}) }
}

/**
 * The workspace logo as one composite layer — the ONE place a stamped logo is sized and placed, so
 * the template slides and (ENG-803) the AI-painted slides put the same mark in the same spot.
 *
 * Where it goes is `resolveStampedLogoBox`: the brand's own `logoPlacement` (ENG-803 — it wins, on
 * every slide, end card included, hugging the corner it names); else the reference's measured
 * slot; else, on the brand end card, the ENG-759 centred mark at 2.5x; else the corner default —
 * and (ENG-847) moved to the nearest free edge position when that would cover any `avoid` box.
 * A caller that already resolved the box passes it as `stamped`. The logo is fitted inside the
 * box at its own aspect ratio and never cropped.
 */
export async function brandLogoOverlay(params: {
  logo: Buffer
  width: number
  height: number
  logoPlacement?: LogoPlacement | null
  detectedBox?: { x: number; y: number; width: number; height: number }
  endCard?: boolean
  /** ENG-847 — text on the slide (normalized boxes) the logo must not cover. */
  avoid?: readonly CarouselNormalizedBox[]
  stamped?: StampedLogoBox | null
  /** ENG-1539 — a generated set's Instagram zone; the logo is placed inside it. */
  instagram?: InstagramCarouselSafeZone | null
  /**
   * ENG-979 follow-up — the slide the logo goes on (`width` x `height`). When given, a logo that
   * would not read against the pixels under it gets a soft backing plate (`logoBackingPlate`).
   */
  background?: Buffer
}): Promise<(sharp.OverlayOptions & { stamped: StampedLogoBox; mark: { left: number; top: number; width: number; height: number }; backingPlate?: LogoBackingPlate }) | null> {
  const meta = await sharp(params.logo).metadata()
  if (!meta.width || !meta.height) return null
  const { width, height } = params
  const stamped = params.stamped ?? resolveStampedLogoBox({
    logoPlacement: params.logoPlacement,
    detectedBox: params.detectedBox,
    endCard: params.endCard,
    avoid: params.avoid,
    instagram: params.instagram,
  })
  const slot = normalizedBoxPx(stamped.box, width, height)
  // The ONE fit (ENG-891 review, finding 13): the painted slide's masthead slot is asked for with the
  // same helper and the same aspect (the file's), so painted and template slides size the mark alike.
  // A setting (or a move) hugs the edge it names (a wide logo "bottom left" starts at the left inset);
  // every other source keeps the logo centred in its slot, as before.
  const fitted = fitLogoInBoxPx(slot, meta.width / meta.height, { x: stamped.alignX, y: stamped.alignY })
  const resized = await sharp(params.logo)
    .resize(fitted.width, fitted.height, { fit: 'fill' })
    .png()
    .toBuffer()
  const plate = params.background
    ? await logoBackingPlate(resized, params.background, fitted, { width, height }, params.avoid).catch(() => null)
    : null
  // ENG-2376 — the logo's own rectangle (px), without its plate's padding.
  const mark = { left: fitted.left, top: fitted.top, width: fitted.width, height: fitted.height }
  if (plate) return { input: plate.input, left: plate.left, top: plate.top, stamped, mark, backingPlate: plate.plate }
  return { input: resized, left: fitted.left, top: fitted.top, stamped, mark }
}

/**
 * ENG-979 follow-up (Andre, 3 Oct; staging deck f6b810da: the navy "Media" of the A47 wordmark
 * nearly vanished on the cover's black band) — the contrast a stamped logo's ink needs against the
 * pixels under it: WCAG's 3:1 for graphics. When more than {@link LOGO_PLATE_LOW_INK_SHARE} of the
 * logo's ink falls below it, the logo gets a backing plate.
 */
export { LOGO_PLATE_MIN_CONTRAST }
export const LOGO_PLATE_LOW_INK_SHARE = 0.2
const LOGO_PLATE_COLOURS = LOGO_HALO_COLOURS

export interface LogoBackingPlate {
  color: string
  /** Share of the logo's ink under 3:1 against the slide where it was stamped. */
  low_ink_share: number
  /** ENG-2011 — a soft halo around the logo's own shape; before, a rounded box behind it. */
  style?: 'shadow'
}

/**
 * ENG-979 follow-up — a soft, tight plate behind a stamped logo that would not read where it lands
 * (a dark logo on a dark band, a light one on a light background). Measured per ink pixel (alpha ≥
 * 50%) against the slide pixel under it, so a two-colour wordmark is judged on each part: the A47
 * wordmark's red "A47" reads on black, its navy "Media" does not. The plate is white or near-black,
 * whichever lets more of the ink reach 3:1, and only when that beats the slide itself; padded by a
 * fifth of the logo's height, rounded, kept on the canvas. Null when no plate is needed (or the
 * logo is opaque artwork with its own background: its ink is then the whole box).
 */
export async function logoBackingPlate(
  logo: Buffer,
  background: Buffer,
  fitted: { left: number; top: number; width: number; height: number },
  canvas: { width: number; height: number },
  /** Review r1 — text the logo was moved clear of (normalized): the plate's padding never covers it. */
  avoid: readonly CarouselNormalizedBox[] = [],
): Promise<{ input: Buffer; left: number; top: number; plate: LogoBackingPlate } | null> {
  const bgMeta = await sharp(background).metadata()
  if (!bgMeta.width || !bgMeta.height) return null
  if (fitted.left < 0 || fitted.top < 0 || fitted.left + fitted.width > bgMeta.width || fitted.top + fitted.height > bgMeta.height) return null
  const ink = await sharp(logo).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  const under = await sharp(background)
    .extract({ left: fitted.left, top: fitted.top, width: fitted.width, height: fitted.height })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true })
  if (ink.info.width !== fitted.width || ink.info.height !== fitted.height) return null
  const plateLum = LOGO_PLATE_COLOURS.map(({ rgb }) => relativeLuminance(rgb[0], rgb[1], rgb[2]))
  let inkCount = 0
  let lowOnSlide = 0
  const readsOnPlate = LOGO_PLATE_COLOURS.map(() => 0)
  for (let pixel = 0; pixel < fitted.width * fitted.height; pixel += 1) {
    const i = pixel * 4
    if (ink.data[i + 3] < 128) continue
    inkCount += 1
    const lum = relativeLuminance(ink.data[i], ink.data[i + 1], ink.data[i + 2])
    const j = pixel * under.info.channels
    const bgLum = relativeLuminance(under.data[j], under.data[j + 1], under.data[j + 2])
    if (contrastRatio(lum, bgLum) < LOGO_PLATE_MIN_CONTRAST) lowOnSlide += 1
    plateLum.forEach((plate, index) => {
      if (contrastRatio(lum, plate) >= LOGO_PLATE_MIN_CONTRAST) readsOnPlate[index] += 1
    })
  }
  // Opaque artwork fills its box; its own background is part of the mark, not ink to judge.
  if (inkCount === 0 || inkCount >= fitted.width * fitted.height * 0.98) return null
  const lowShare = lowOnSlide / inkCount
  if (lowShare <= LOGO_PLATE_LOW_INK_SHARE) return null
  const best = readsOnPlate[0] >= readsOnPlate[1] ? 0 : 1
  if (readsOnPlate[best] <= inkCount - lowOnSlide) return null
  const fullPad = logoHaloPad(fitted.height)
  const overlapsText = avoid.some((box) => {
    const x0 = box.x * canvas.width - fullPad
    const y0 = box.y * canvas.height - fullPad
    const x1 = (box.x + box.width) * canvas.width + fullPad
    const y1 = (box.y + box.height) * canvas.height + fullPad
    return x0 < fitted.left + fitted.width && x1 > fitted.left && y0 < fitted.top + fitted.height && y1 > fitted.top
  })
  // ENG-2011 (Andre, 10 Nov: "remove the black box from around my logo", on every slide) — no box: a
  // soft halo that follows the logo's own shape, dark behind a light logo and light behind a dark one.
  // A halo that would reach a word stays tight (3 px), so it never clouds copy.
  const pad = overlapsText ? 3 : fullPad
  const color = LOGO_PLATE_COLOURS[best]
  const input = await logoHalo(logo, fitted, pad, color.rgb)
  // Kept on the canvas: the part of the halo past an edge is cut off, the logo never moves.
  const left = Math.max(0, fitted.left - pad)
  const top = Math.max(0, fitted.top - pad)
  const right = Math.min(canvas.width, fitted.left + fitted.width + pad)
  const bottom = Math.min(canvas.height, fitted.top + fitted.height + pad)
  const kept = await sharp(input)
    .extract({ left: left - (fitted.left - pad), top: top - (fitted.top - pad), width: right - left, height: bottom - top })
    .png()
    .toBuffer()
  return { input: kept, left, top, plate: { color: color.hex, low_ink_share: Math.round(lowShare * 100) / 100, style: 'shadow' } }
}

export async function composeSatoriCarouselSlide(params: ComposeSatoriSlideParams): Promise<ComposeSatoriSlideResult> {
  const { width, height } = params
  // ENG-2208 review — the background the layout read (its own fallback included), composed once.
  const { items, itemSlots, metrics, panels, clean } = await layoutOnCleanBackground(params)
  const background = clean.png
  const textItems = items.map((item, index) => ({ ...item, slot: itemSlots[index] }))
  const picture = clean.picture ? { picture: clean.picture } : {}

  const layers: sharp.OverlayOptions[] = []
  const gradientOpacity = archetypeScrimOpacity(params, clean)
  if (gradientOpacity > 0) layers.push({ input: scrimSvg(width, height, gradientOpacity) })
  for (const panel of panels) layers.push({ input: panelSvg(width, height, panel) })

  const textLayer = await renderAbsoluteTextLayer(width, height, items)
  if (textLayer) layers.push({ input: textLayer })

  const beneathLogo = await sharp(background).composite(layers).png().toBuffer()
  if (params.logo) {
    const logoLayer = await brandLogoOverlay({
      logo: params.logo,
      width,
      height,
      stamped: metrics.logo,
      logoPlacement: params.theme.logoPlacement,
      detectedBox: params.referenceLayout?.logoSlot?.box,
      endCard: params.slide.styleArchetypeRole === 'close_cta',
      // ENG-979 follow-up — judged against the slide as laid out (scrim, panels, text), not the bare photo.
      background: beneathLogo,
    })
    if (logoLayer) {
      const { stamped: _stamped, backingPlate, ...layer } = logoLayer
      if (backingPlate) metrics.logoBackingPlate = backingPlate
      const composite = await sharp(beneathLogo).composite([layer]).png().toBuffer()
      return { composite, background, metrics, textItems, ...picture }
    }
  }
  return { composite: beneathLogo, background, metrics, textItems, ...picture }
}
