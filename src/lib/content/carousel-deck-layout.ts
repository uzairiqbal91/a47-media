/**
 * ENG-2229 — the deck layout (Andre, 20–21 Nov): the AI supplies only each slide's picture, never its words. Every
 * slide is set in its OWN style-set template (its text boxes, photo box or panel, alignment and capitals) by our
 * compositor, with one headline size and one body size for all inside slides and the cover's own; the words never
 * below 48 px (headline) and 28 px (body), never cut, and always readable on what is behind them.
 *
 * This module is the pure part: the slide groups, the size search (through a measuring callback the renderer gives
 * it) and the editable layers. The template compose itself is `composeDeckTemplateSlide` (render-html-carousel.ts).
 */
import type { CarouselRenderSlide } from '@/lib/content/carousel-render-contract'
import type { ComposeSatoriSlideResult } from '@/lib/content/carousel-satori-compositor'
import type { EditableCarouselElement, EditableCarouselManifest } from '@/lib/content/editable-carousel-manifest'

export { DECK_LAYOUT_VERSION, readDeckLayoutRecord, type DeckLayoutRecord, type DeckLayoutSlideRecord } from '@/lib/content/carousel-deck-layout-record'

/** Pictures asked for at once (stock searches and AI pictures): under the providers' rate limits. */
export const DECK_PICTURE_CONCURRENCY = 4
/**
 * The deck's sizes (1080 x 1350): the most the search starts from and the readable minimum (Andre, 21 Nov: headline
 * 48 px, body 28 px). A cover starts from its template's own size when that is larger.
 */
export const DECK_TYPE_LIMITS = { headlineCapPx: 88, coverHeadlineMaxPx: 140, headlineFloorPx: 48, bodyCapPx: 40, bodyFloorPx: 28 } as const

/** A slide's words carried on its record when the deck shortened its headline (`carousel_copy` keeps the writer's). */
export const DECK_HEADLINE_SHORTENED_CODE = 'deck_headline_shortened'
/** A headline that does not fit its template box even at the minimum (the operator's words, or no rewrite fitted): the template makes room for more lines, never cut. */
export const DECK_HEADLINE_OVERFLOW_CODE = 'deck_headline_overflow'
/** A body that does not fit its template box even at the minimum: the template makes room for more lines, never cut. */
export const DECK_BODY_OVERFLOW_CODE = 'deck_body_overflow'
/** A story slide that got no picture (the "no illustrations" rule, or none could be had): the brand colour. */
export const DECK_NO_PICTURE_CODE = 'deck_no_picture'
/** The compositor still had to cut words (a slide past even its extra lines): never expected, always reviewed. */
export const DECK_WORDS_CUT_CODE = 'deck_words_cut'
/** Words drawn below the readable minimum (48 / 28 px): only a slide its template could not fit at the deck's size. */
export const DECK_WORDS_TOO_SMALL_CODE = 'deck_words_too_small'
/** Some words still do not contrast enough with what is behind them (headline under 3, body or eyebrow under 4.5). */
export const DECK_WORDS_LOW_CONTRAST_CODE = 'deck_words_low_contrast'
/** The slide's template could not take the deck's sizes: set at the readable minimum, or at its template's own fit. */
export const DECK_SIZE_UNMATCHED_CODE = 'deck_size_unmatched'
/** Even at the minimum the words did not fit the template's room: they run past its other areas (photo, panel). */
export const DECK_TEXT_OVER_TEMPLATE_CODE = 'deck_text_over_template'
/** The deck codes lifted from the slides onto the version's summary, for the review panel and the publish gate. */
export const DECK_SUMMARY_CODES = [
  DECK_NO_PICTURE_CODE,
  DECK_WORDS_CUT_CODE,
  DECK_HEADLINE_OVERFLOW_CODE,
  DECK_BODY_OVERFLOW_CODE,
  DECK_HEADLINE_SHORTENED_CODE,
  DECK_WORDS_LOW_CONTRAST_CODE,
  DECK_WORDS_TOO_SMALL_CODE,
  DECK_SIZE_UNMATCHED_CODE,
  DECK_TEXT_OVER_TEMPLATE_CODE,
] as const

export interface DeckTypeScale {
  headlinePx: number
  bodyPx: number
}

/** The slide groups that share a size: the cover, the inside slides; an end card keeps its own fit. */
export type DeckSizeGroup = 'cover' | 'inside' | 'end_card'

/**
 * Which group a slide sizes with: an end card keeps its own fit; the cover is the slide drawn in a cover template, or the
 * copy's own cover where the style set names no cover template (staging, 21 Nov: Torchlight 10's set did not); every
 * other story slide is an inside slide, a closing template's included. PURE.
 */
export function deckSizeGroup(
  slide: Pick<CarouselRenderSlide, 'endCard' | 'kind'>,
  templateClass: string | undefined,
  options: { setHasCoverTemplate?: boolean } = {},
): DeckSizeGroup {
  if (slide.endCard) return 'end_card'
  if (templateClass === 'cover') return 'cover'
  return !options.setHasCoverTemplate && slide.kind === 'cover' ? 'cover' : 'inside'
}

/** The sizes tried, largest first, in the template path's ×0.92 steps, ending on the floor. PURE. */
export function deckSizeSteps(fromPx: number, floorPx: number): number[] {
  const steps: number[] = []
  for (let size = Math.round(fromPx); size > floorPx; size = Math.round(size * 0.92)) steps.push(size)
  steps.push(floorPx)
  return steps
}

/** Whether one slide's headline and body fit their template boxes at these sizes (no room made). */
export type DeckFitMeasure = (position: number, sizes: DeckTypeScale) => { headline: boolean; body: boolean }

export interface DeckGroupScale {
  scale: DeckTypeScale
  /** The headline size the slides that fit would take: what a too-long headline's one rewrite aims at. */
  naturalHeadlinePx: number
  /** Slides whose headline does not fit its box even at the floor: one rewrite, else the template makes room. */
  headlineOverflow: number[]
  /** Slides whose body does not fit its box even at the floor. */
  bodyOverflow: number[]
}

/**
 * One group's headline size and body size: the largest at which every slide of the group fits its own template box.
 * The headline is searched first (body at its floor), then the body at that headline size. A slide that cannot fit even
 * at the floor is named; it takes more lines where its template has room, and the whole group is set at the floor with
 * it (one size per group). PURE but for the measure.
 */
export function fitDeckGroupScale(
  positions: readonly number[],
  measure: DeckFitMeasure,
  caps: { headlinePx: number; bodyPx: number },
  limits: Pick<typeof DECK_TYPE_LIMITS, 'headlineFloorPx' | 'bodyFloorPx'> = DECK_TYPE_LIMITS,
): DeckGroupScale {
  const floor = { headlinePx: limits.headlineFloorPx, bodyPx: limits.bodyFloorPx }
  if (positions.length === 0) return { scale: floor, naturalHeadlinePx: floor.headlinePx, headlineOverflow: [], bodyOverflow: [] }
  const headlineOverflow = positions.filter((position) => !measure(position, floor).headline)
  const sized = positions.filter((position) => !headlineOverflow.includes(position))
  const headlineSteps = deckSizeSteps(Math.max(caps.headlinePx, floor.headlinePx), floor.headlinePx)
  const naturalHeadlinePx = sized.length === 0
    ? floor.headlinePx
    : headlineSteps.find((headlinePx) => sized.every((position) => measure(position, { headlinePx, bodyPx: floor.bodyPx }).headline)) ?? floor.headlinePx
  const headlinePx = headlineOverflow.length > 0 ? floor.headlinePx : naturalHeadlinePx
  const bodyOverflow = positions.filter((position) => !measure(position, { headlinePx, bodyPx: floor.bodyPx }).body)
  const bodySized = positions.filter((position) => !bodyOverflow.includes(position))
  const bodyPx = deckSizeSteps(Math.max(caps.bodyPx, floor.bodyPx), floor.bodyPx)
    .find((bodyPx) => bodySized.every((position) => measure(position, { headlinePx, bodyPx }).body)) ?? floor.bodyPx
  return { scale: { headlinePx, bodyPx }, naturalHeadlinePx, headlineOverflow, bodyOverflow }
}

/** Contrast floors the deck holds every slide to: large headline type 3, body and small text 4.5 (WCAG). */
export const DECK_MIN_CONTRAST = { headline: 3, body: 4.5 } as const

/** Whether a composed slide's words all read on what is behind them (from the compositor's own measures). PURE. */
export function deckWordsReadable(colors: ComposeSatoriSlideResult['metrics']['colorsUsed']): boolean {
  const under = (value: number | null | undefined, floor: number) => typeof value === 'number' && value < floor
  return !(
    under(colors.headlineContrast, DECK_MIN_CONTRAST.headline)
    || under(colors.headlineEmphasisContrast, DECK_MIN_CONTRAST.headline)
    || under(colors.bodyContrast, DECK_MIN_CONTRAST.body)
    || under(colors.eyebrowContrast, DECK_MIN_CONTRAST.body)
  )
}

/**
 * One composed slide as editable layers (the editable export's format): the background as drawn under the words
 * (picture and fade, no words), each text block with its drawn lines and highlight colours at the drawn positions
 * and sizes, and the logo. PURE.
 */
export function deckSlideManifest(params: {
  position: number
  variantId: string
  /** The slide's background with its fade, no words (`slide-N-bg.png`). */
  backgroundUrl?: string
  logoUrl?: string
  composed: Pick<ComposeSatoriSlideResult, 'textItems' | 'metrics'>
  /** The slide's size and its page colour (the theme background). */
  canvas: { width: number; height: number; background: string }
  /** The template slots' own type, so an edited block keeps its spacing and room for its lines. */
  slotTypes?: Partial<Record<'headline' | 'body', { lineHeight?: number; letterSpacingEm?: number; maxLines?: number }>>
}): EditableCarouselManifest {
  const { composed } = params
  const { width: W, height: H } = params.canvas
  const full = { x: 0, y: 0, width: 1, height: 1 }
  const elements: EditableCarouselElement[] = [params.backgroundUrl
    ? { id: `background-${params.position}`, name: 'Background', type: 'image', box: full, zIndex: 0, locked: false, origin: 'inferred', warnings: [], src: params.backgroundUrl, fit: 'cover', objectPosition: '50% 50%', alt: '' }
    : { id: `background-${params.position}`, name: 'Background', type: 'rectangle', box: full, zIndex: 0, locked: false, origin: 'inferred', warnings: [], fill: params.canvas.background, borderRadiusPx: 0 }]
  const slotOrder = ['eyebrow', 'headline', 'body', 'secondary_body'] as const
  const names = { eyebrow: 'Eyebrow', headline: 'Headline', body: 'Body', secondary_body: 'Second block' }
  const clampUnit = (value: number) => Math.max(0, Math.min(1, value))
  slotOrder.forEach((slot, order) => {
    const lines = composed.textItems.filter((item) => item.slot === slot)
    if (lines.length === 0) return
    const first = lines[0]
    const fontSizePx = first.fontSize
    const lineSpacingPx = lines.length > 1 ? Math.round(lines[1].baseline - lines[0].baseline) : undefined
    const slotType = slot === 'headline' || slot === 'body' ? params.slotTypes?.[slot] : undefined
    const lineHeight = lineSpacingPx ? lineSpacingPx / fontSizePx : slotType?.lineHeight ?? 1.2
    const top = Math.max(0, first.baseline - fontSizePx)
    const bottom = Math.min(H, lines[lines.length - 1].baseline + fontSizePx * 0.35)
    const align = first.align ?? 'left'
    const boxWidth = first.boxWidth ?? W - 2 * first.x
    const left = align === 'left' ? first.x : align === 'center' ? first.x - boxWidth / 2 : first.x - boxWidth
    const x = clampUnit(left / W)
    const y = clampUnit(top / H)
    // The export's convention: a span ending in a newline closes its line.
    const spans = lines.flatMap((line, index) => {
      const runs = line.runs?.length ? line.runs.map((run) => ({ text: run.text, color: run.color })) : [{ text: line.text, color: line.color }]
      const kept = runs.filter((run) => run.text.length > 0)
      if (index < lines.length - 1 && kept.length > 0) kept[kept.length - 1] = { ...kept[kept.length - 1], text: `${kept[kept.length - 1].text}\n` }
      return kept
    })
    elements.push({
      id: `${slot}-${params.position}`,
      name: names[slot],
      type: 'text',
      box: { x, y, width: Math.max(0.01, Math.min(1 - x, boxWidth / W)), height: Math.max(0.01, Math.min(1 - y, (bottom - top) / H)) },
      zIndex: 10 + order,
      locked: false,
      origin: 'inferred',
      warnings: [],
      text: lines.map((line) => line.text).join('\n'),
      spans,
      color: first.color,
      fontFamily: first.fontFamily ?? (slot === 'headline' ? composed.metrics.fontsUsed.headline : composed.metrics.fontsUsed.body) ?? 'Inter',
      fontSizePx,
      fontWeight: first.fontWeight ?? (slot === 'headline' ? 700 : 400),
      lineHeight,
      ...(lineSpacingPx ? { lineSpacingPx } : {}),
      align,
      paddingPx: 0,
      borderRadiusPx: 0,
      ...(slotType?.letterSpacingEm ? { letterSpacingEm: slotType.letterSpacingEm } : {}),
      maxLines: Math.max(lines.length, slotType?.maxLines ?? 0),
    })
  })
  const logo = composed.metrics.logo
  if (logo && params.logoUrl) {
    elements.push({
      id: `slide-${params.position}-logo`, name: 'Logo', type: 'image', zIndex: 20, locked: false, origin: 'inferred', warnings: [],
      box: { x: clampUnit(logo.box.x), y: clampUnit(logo.box.y), width: Math.min(1 - clampUnit(logo.box.x), logo.box.width), height: Math.min(1 - clampUnit(logo.box.y), logo.box.height) },
      src: params.logoUrl, fit: 'contain', objectPosition: `${logo.alignX === 'left' ? 0 : logo.alignX === 'right' ? 100 : 50}% ${logo.alignY === 'top' ? 0 : logo.alignY === 'bottom' ? 100 : 50}%`, alt: 'Logo',
    })
  }
  return {
    manifestVersion: 1,
    revision: 1,
    canvas: { width: W, height: H, background: params.canvas.background },
    provenance: { fixture: 'deck_layout', sourceVariantId: params.variantId, sourceMethod: 'deck_layout' },
    elements,
  }
}

/**
 * The room a headline has in its template box at this size, for the one rewrite a too-long headline gets: an estimate
 * the render then checks by measuring. PURE.
 */
export function deckHeadlineCapacity(headlinePx: number, options: { uppercase?: boolean; boxWidthPx: number; maxLines: number }): { maxWords: number; maxCharacters: number; maxLines: number } {
  const charactersPerLine = Math.floor(options.boxWidthPx / (headlinePx * (options.uppercase ? 0.68 : 0.55)))
  const maxLines = Math.max(1, options.maxLines)
  const maxCharacters = Math.max(12, charactersPerLine * maxLines)
  return { maxWords: Math.max(3, Math.floor(maxCharacters / 6)), maxCharacters, maxLines }
}
