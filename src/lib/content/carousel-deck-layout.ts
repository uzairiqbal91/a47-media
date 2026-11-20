/**
 * ENG-2229 — the deck layout ("option 2", Andre, 20 Nov): every slide is its text-free picture full-bleed, one
 * soft fade from the foot, and the words stacked from the bottom margin, set by our compositor at ONE headline
 * size and ONE body size for the whole carousel. The AI supplies only the picture; no painter ever writes words.
 *
 * The deck size is the largest at which every slide's words fit, headline in at most 2 lines and body in at
 * most 4, never shrunk on one slide and never cut. A long headline settles the whole deck lower (to about
 * 70–80 px) rather than taking a third line.
 */
import { contrastRatio } from '@/lib/brand/text-contrast'
import { resolveCarouselCopySlots, type CarouselResolvedCopySlots } from '@/lib/content/carousel-copy-fit'
import type { CarouselCopyMeaningPolicy } from '@/lib/content/carousel-copy-meaning'
import type { NormalizedBox } from '@/lib/content/carousel-photo-window'
import type { CarouselRenderSlide, CarouselRenderTheme } from '@/lib/content/carousel-render-contract'
import {
  measureSatoriSlideText,
  resolveArchetypeRenderTheme,
  type ComposeSatoriSlideParams,
  type ComposeSatoriSlideResult,
} from '@/lib/content/carousel-satori-compositor'
import type { CarouselStyleProfile, CarouselTextSlotContract } from '@/lib/content/carousel-style-profile'
import type { EditableCarouselElement, EditableCarouselManifest } from '@/lib/content/editable-carousel-manifest'

export { DECK_LAYOUT_VERSION, readDeckLayoutRecord, type DeckLayoutRecord, type DeckLayoutSlideRecord } from '@/lib/content/carousel-deck-layout-record'

export const DECK_HEADLINE_MAX_LINES = 2
/** Only a headline no rewrite could bring into 2 lines (or the operator's own words) takes a third. */
export const DECK_HEADLINE_OVERFLOW_LINES = 3
export const DECK_BODY_MAX_LINES = 4
/** Only a body still too long at the floor takes more: set whole, never cut. */
export const DECK_BODY_OVERFLOW_LINES = 7
/** Pictures asked for at once (stock searches and AI pictures): under the providers' rate limits. */
export const DECK_PICTURE_CONCURRENCY = 4
export const DECK_TYPE_LIMITS = { headlineCapPx: 88, headlineFloorPx: 64, bodyCapPx: 40, bodyFloorPx: 24 } as const
const MARGIN_X = 0.074
const MARGIN_BOTTOM_PX = 96
/** The fade starts this far above the headline's top and darkens to the foot. */
const FADE_LEAD_PX = 260
const FADE_COLOR = '#050505'
const FADE_OPACITY = 0.94
/** Words over the fade must read at least this well, else they are set white. */
const MIN_TEXT_CONTRAST = 4.5

/** A slide's words carried on its record when the deck shortened its headline (`carousel_copy` keeps the writer's). */
export const DECK_HEADLINE_SHORTENED_CODE = 'deck_headline_shortened'
/** A headline still over 2 lines at the deck's smallest size (the operator's words, or no rewrite fitted): 3 lines. */
export const DECK_HEADLINE_OVERFLOW_CODE = 'deck_headline_overflow'
/** A body still over 4 lines at the deck's smallest body size: set there, past 4 lines, never cut. */
export const DECK_BODY_OVERFLOW_CODE = 'deck_body_overflow'
/** A story slide that got no picture (the "no illustrations" rule, or none could be had): the brand colour. */
export const DECK_NO_PICTURE_CODE = 'deck_no_picture'
/** The compositor still had to cut words (a slide past even its extra lines): never expected, always reviewed. */
export const DECK_WORDS_CUT_CODE = 'deck_words_cut'
/** The picture was too bright for the deck's fade to make the words read: the style's own fade and scrim drew. */
export const DECK_FADE_REFUSED_CODE = 'deck_fade_refused'
/** The deck codes lifted from the slides onto the version's summary, for the review panel and the publish gate. */
export const DECK_SUMMARY_CODES = [
  DECK_NO_PICTURE_CODE,
  DECK_WORDS_CUT_CODE,
  DECK_HEADLINE_OVERFLOW_CODE,
  DECK_BODY_OVERFLOW_CODE,
  DECK_HEADLINE_SHORTENED_CODE,
  DECK_FADE_REFUSED_CODE,
] as const

export interface DeckTypeScale {
  headlinePx: number
  bodyPx: number
}

export interface DeckSlideInput {
  slide: Pick<CarouselRenderSlide, 'position' | 'kind' | 'headline' | 'body' | 'highlightPhrase' | 'eyebrow' | 'styleArchetypeId' | 'styleArchetypeRole' | 'resolvedImageUrl' | 'endCard'>
  /** The text-free picture's bytes; absent: the theme's background colour. */
  picture?: Buffer
  /** Boxes the crop keeps whole (lettering, faces). */
  photoProtect?: NormalizedBox[]
}

export interface DeckLayoutContext {
  styleProfile: CarouselStyleProfile
  theme: CarouselRenderTheme
  width: number
  height: number
  logo?: Buffer
  meaning?: CarouselCopyMeaningPolicy
}

const hexRgb = (hex: string): number[] | null => {
  const match = /^#?([0-9a-f]{6})$/i.exec(hex.trim())
  if (!match) return null
  const value = parseInt(match[1], 16)
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255]
}

/** The colour asked for, kept when it reads on the fade; white otherwise. PURE. */
export function deckTextColor(preferred: string | undefined): string {
  const rgb = preferred ? hexRgb(preferred) : null
  const fade = hexRgb(FADE_COLOR)!
  return rgb && contrastRatio(rgb, fade) >= MIN_TEXT_CONTRAST ? preferred! : '#ffffff'
}

function deckSlots(slide: DeckSlideInput['slide'], context: DeckLayoutContext): CarouselResolvedCopySlots {
  return resolveCarouselCopySlots(context.styleProfile, slide, {
    hasBrandMark: Boolean(context.logo),
    logoPlacement: context.theme.logoPlacement,
    canvas: { width: context.width, height: context.height },
    ...(context.meaning ? { meaning: context.meaning } : {}),
  })
}

/**
 * The compositor's params for one slide at the deck's sizes: the picture full-bleed with one fade from the foot,
 * the body set on the bottom margin and the headline right above it. `lines` are the lines each block takes at
 * these sizes (the boxes are sized to them); absent, the boxes take the most lines allowed (measuring). PURE.
 */
export function deckSlideComposeParams(
  input: DeckSlideInput,
  scale: DeckTypeScale,
  context: DeckLayoutContext,
  options: { lines?: { headline: number; body: number }; headlineMaxLines?: number; bodyMaxLines?: number } = {},
): ComposeSatoriSlideParams {
  const { slide } = input
  const { width: W, height: H } = context
  const slots = deckSlots(slide, context)
  const headlineMaxLines = options.headlineMaxLines ?? DECK_HEADLINE_MAX_LINES
  const bodyMaxLines = options.bodyMaxLines ?? DECK_BODY_MAX_LINES
  const hasBody = Boolean(slide.body?.trim())
  const headlineType = {
    ...(slots.headline.typography ?? { family: 'serif' as const, weight: 700, lineHeight: 1.08, letterSpacingEm: 0 }),
    sizePx: scale.headlinePx,
    color: deckTextColor(slots.headline.typography?.color ?? context.theme.foreground),
  }
  const bodyType = {
    ...(slots.body.typography ?? { family: 'sans' as const, weight: 400, lineHeight: 1.35, letterSpacingEm: 0 }),
    sizePx: scale.bodyPx,
    color: deckTextColor(slots.body.typography?.color ?? context.theme.foreground),
  }
  const headlineLines = Math.max(1, options.lines?.headline ?? headlineMaxLines)
  const bodyLines = hasBody ? Math.max(1, options.lines?.body ?? bodyMaxLines) : 0
  const headlineHeight = Math.ceil(headlineLines * scale.headlinePx * headlineType.lineHeight)
  const bodyHeight = Math.ceil(bodyLines * scale.bodyPx * bodyType.lineHeight)
  const gap = bodyLines ? Math.round(scale.headlinePx * 0.45) : 0
  const bodyTop = H - MARGIN_BOTTOM_PX - bodyHeight
  const headlineTop = Math.max(0, bodyTop - gap - headlineHeight)
  const box = (top: number, height: number) => ({ x: MARGIN_X, y: top / H, width: 1 - 2 * MARGIN_X, height: Math.max(height, 1) / H })
  const fadeStart = Math.max(0, headlineTop - FADE_LEAD_PX)
  // The deck sets its own colours: a style's semantic base colour was read off a different ground.
  const semantics = (slot: CarouselTextSlotContract, color: string) => (slot.colorSemantics
    ? { colorSemantics: { ...slot.colorSemantics, baseColor: color } }
    : {})
  const archetype = slots.archetype
  return {
    slide: {
      headline: slide.headline,
      body: slide.body,
      highlightPhrase: slide.highlightPhrase,
      eyebrow: slide.eyebrow,
      ...(slide.styleArchetypeRole ? { styleArchetypeRole: slide.styleArchetypeRole } : {}),
    },
    archetype,
    headlineSlot: {
      ...slots.headline,
      ...semantics(slots.headline, headlineType.color),
      presence: 'required',
      box: box(headlineTop, headlineHeight),
      verticalAlign: 'top',
      maxLines: headlineMaxLines,
      targetLines: Math.min(Math.max(slots.headline.targetLines, 1), headlineMaxLines),
      minLines: 1,
      typography: headlineType,
    },
    bodySlot: {
      ...slots.body,
      ...semantics(slots.body, bodyType.color),
      ...(hasBody ? { presence: slots.body.presence === 'forbidden' ? 'optional' as const : slots.body.presence } : {}),
      box: box(bodyTop, bodyHeight),
      verticalAlign: 'top',
      maxLines: bodyMaxLines,
      targetLines: Math.min(Math.max(slots.body.targetLines, 1), bodyMaxLines),
      minLines: 1,
      typography: bodyType,
    },
    theme: resolveArchetypeRenderTheme(context.theme, archetype),
    width: W,
    height: H,
    ...(input.picture ? { background: input.picture } : {}),
    ...(context.logo ? { logo: context.logo } : {}),
    // One size for the whole deck: the compositor never sets a slide smaller than it.
    fitFloorPx: { headline: scale.headlinePx, body: scale.bodyPx },
    ...(input.picture ? {
      keepPicture: true,
      photoFit: { protect: input.photoProtect ?? [] },
      underCopyGradient: { scrims: [{ side: 'bottom' as const, extent: 1, bandPx: H - fadeStart, opacity: FADE_OPACITY, color: FADE_COLOR }] },
    } : {}),
  }
}

export interface DeckSlideFit {
  headline: number
  body: number
}

/** The lines a slide's words take at these sizes; null when they do not fit without shrinking or cutting. PURE. */
export function fitDeckSlide(
  input: DeckSlideInput,
  scale: DeckTypeScale,
  context: DeckLayoutContext,
  options: { headlineMaxLines?: number; bodyMaxLines?: number } = {},
): DeckSlideFit | null {
  const measured = measureSatoriSlideText(deckSlideComposeParams(input, scale, context, options))
  const fits = (slot: typeof measured.headline, px: number, maxLines: number) => !slot
    || (!slot.truncated && slot.fontSizePx >= px - 0.5 && slot.lines <= maxLines)
  if (!fits(measured.headline, scale.headlinePx, options.headlineMaxLines ?? DECK_HEADLINE_MAX_LINES)) return null
  if (!fits(measured.body, scale.bodyPx, options.bodyMaxLines ?? DECK_BODY_MAX_LINES)) return null
  return { headline: measured.headline?.lines ?? 0, body: measured.body?.lines ?? 0 }
}

/** The headline alone fits its lines at this size (the body ignored). PURE. */
export function deckHeadlineFits(input: DeckSlideInput, scale: DeckTypeScale, context: DeckLayoutContext): boolean {
  const measured = measureSatoriSlideText(deckSlideComposeParams(input, scale, context))
  const slot = measured.headline
  return !slot || (!slot.truncated && slot.fontSizePx >= scale.headlinePx - 0.5 && slot.lines <= DECK_HEADLINE_MAX_LINES)
}

export interface DeckTypeScaleResult {
  scale: DeckTypeScale
  /** Slides whose headline does not fit 2 lines even at the floor: they need shorter words (or a third line). */
  headlineOverflow: number[]
  /** Slides whose body does not fit 4 lines even at the floor. */
  bodyOverflow: number[]
}

/**
 * The deck's one headline size and one body size: the largest at which every slide fits. The headline is
 * searched first (with the body at its floor), then the body at that headline size. A slide that cannot fit even
 * at the floor is named, and left out of the search, so one long headline never drags the deck below its floor.
 * End cards are left out too: their fixed lines are not story copy. PURE.
 */
export function fitDeckTypeScale(
  inputs: readonly DeckSlideInput[],
  context: DeckLayoutContext,
  limits: typeof DECK_TYPE_LIMITS = DECK_TYPE_LIMITS,
): DeckTypeScaleResult {
  const story = inputs.filter((input) => !input.slide.endCard)
  const floor = { headlinePx: limits.headlineFloorPx, bodyPx: limits.bodyFloorPx }
  const headlineFits = (input: DeckSlideInput, headlinePx: number) => deckHeadlineFits(input, { headlinePx, bodyPx: floor.bodyPx }, context)
  const headlineOverflow = story.filter((input) => !headlineFits(input, floor.headlinePx)).map((input) => input.slide.position)
  const sized = story.filter((input) => !headlineOverflow.includes(input.slide.position))
  let headlinePx: number = limits.headlineCapPx
  while (headlinePx > floor.headlinePx && !sized.every((input) => headlineFits(input, headlinePx))) headlinePx -= 2
  const bodyFits = (input: DeckSlideInput, bodyPx: number) => {
    const measured = measureSatoriSlideText(deckSlideComposeParams(input, { headlinePx, bodyPx }, context, {
      headlineMaxLines: headlineOverflow.includes(input.slide.position) ? DECK_HEADLINE_OVERFLOW_LINES : DECK_HEADLINE_MAX_LINES,
    }))
    const slot = measured.body
    return !slot || (!slot.truncated && slot.fontSizePx >= bodyPx - 0.5 && slot.lines <= DECK_BODY_MAX_LINES)
  }
  const bodyOverflow = story.filter((input) => !bodyFits(input, floor.bodyPx)).map((input) => input.slide.position)
  const bodySized = story.filter((input) => !bodyOverflow.includes(input.slide.position))
  let bodyPx: number = limits.bodyCapPx
  while (bodyPx > floor.bodyPx && !bodySized.every((input) => bodyFits(input, bodyPx))) bodyPx -= 1
  return { scale: { headlinePx, bodyPx }, headlineOverflow, bodyOverflow }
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
  composeParams: ComposeSatoriSlideParams
}): EditableCarouselManifest {
  const { composed, composeParams } = params
  const { width: W, height: H } = composeParams
  const full = { x: 0, y: 0, width: 1, height: 1 }
  const elements: EditableCarouselElement[] = [params.backgroundUrl
    ? { id: `background-${params.position}`, name: 'Background', type: 'image', box: full, zIndex: 0, locked: false, origin: 'inferred', warnings: [], src: params.backgroundUrl, fit: 'cover', objectPosition: '50% 50%', alt: '' }
    : { id: `background-${params.position}`, name: 'Background', type: 'rectangle', box: full, zIndex: 0, locked: false, origin: 'inferred', warnings: [], fill: composeParams.theme.background, borderRadiusPx: 0 }]
  const slotOrder = ['eyebrow', 'headline', 'body', 'secondary_body'] as const
  const names = { eyebrow: 'Eyebrow', headline: 'Headline', body: 'Body', secondary_body: 'Second block' }
  const clampUnit = (value: number) => Math.max(0, Math.min(1, value))
  slotOrder.forEach((slot, order) => {
    const lines = composed.textItems.filter((item) => item.slot === slot)
    if (lines.length === 0) return
    const first = lines[0]
    const fontSizePx = first.fontSize
    const lineSpacingPx = lines.length > 1 ? Math.round(lines[1].baseline - lines[0].baseline) : undefined
    const typography = slot === 'headline' ? composeParams.headlineSlot.typography : slot === 'body' ? composeParams.bodySlot.typography : undefined
    const lineHeight = lineSpacingPx ? lineSpacingPx / fontSizePx : typography?.lineHeight ?? 1.2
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
      ...(typography?.letterSpacingEm ? { letterSpacingEm: typography.letterSpacingEm } : {}),
      align,
      paddingPx: 0,
      borderRadiusPx: 0,
      maxLines: Math.max(lines.length, slot === 'headline' ? composeParams.headlineSlot.maxLines : slot === 'body' ? composeParams.bodySlot.maxLines : lines.length),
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
    canvas: { width: W, height: H, background: composeParams.theme.background },
    provenance: { fixture: 'deck_layout', sourceVariantId: params.variantId, sourceMethod: 'deck_layout' },
    elements,
  }
}

/**
 * The room a headline has in 2 lines at this size, for the one rewrite a too-long headline gets: an estimate the
 * render then checks by measuring. PURE.
 */
export function deckHeadlineCapacity(headlinePx: number, options: { uppercase?: boolean; width?: number } = {}): { maxWords: number; maxCharacters: number; maxLines: number } {
  const lineWidth = (options.width ?? 1080) * (1 - 2 * MARGIN_X)
  const charactersPerLine = Math.floor(lineWidth / (headlinePx * (options.uppercase ? 0.68 : 0.55)))
  const maxCharacters = Math.max(12, charactersPerLine * DECK_HEADLINE_MAX_LINES)
  return { maxWords: Math.max(3, Math.floor(maxCharacters / 6)), maxCharacters, maxLines: DECK_HEADLINE_MAX_LINES }
}
