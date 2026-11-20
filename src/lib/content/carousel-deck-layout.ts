/**
 * ENG-2229 — the deck layout ("option 2", Andre, 20 Nov): every slide is its text-free picture full-bleed, one
 * soft fade from the foot, and the words stacked from the bottom margin, set by our compositor at ONE headline
 * size and ONE body size for the whole carousel. The AI supplies only the picture; no painter ever writes words.
 *
 * The deck size is the largest at which every slide's words fit, headline in at most 2 lines and body in at
 * most 4, never shrunk on one slide and never cut. A long headline settles the whole deck lower rather than take
 * a third line; one that needs more than 2 lines even at the floor (56 px) sets the whole deck at the floor. Every
 * slide is set the cover's way (alignment, capitals, faces, colours).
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
/**
 * Only a headline no rewrite could bring into 2 lines (or the operator's own words) takes more, at the floor:
 * up to 4 lines, so it is never cut (staging, 21 Nov: a 76-character capitals headline was cut on 3).
 */
export const DECK_HEADLINE_OVERFLOW_LINES = 4
export const DECK_BODY_MAX_LINES = 4
/** Only a body still too long at the floor takes more: set whole, never cut. */
export const DECK_BODY_OVERFLOW_LINES = 7
/** Pictures asked for at once (stock searches and AI pictures): under the providers' rate limits. */
export const DECK_PICTURE_CONCURRENCY = 4
/** Staging, 20 Nov: copy written for the painted path ran past 2 lines at 64 px on whole decks, so the floor is 56. */
export const DECK_TYPE_LIMITS = { headlineCapPx: 88, headlineFloorPx: 56, bodyCapPx: 40, bodyFloorPx: 24 } as const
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
/** A headline still over 2 lines at the deck's smallest size (the operator's words, or no rewrite fitted): up to 4 lines, never cut. */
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
  /** One look for every slide (`withDeckTextStyle`): absent, each slide keeps its own slot's. */
  textStyle?: DeckTextStyle
}

/**
 * The deck's one way of setting words, taken from its cover (staging, 20 Nov: a deck took each slide's own
 * slot, so one slide was centred capitals and the next a left-aligned lower-case headline with a right-aligned
 * body): alignment, capitals, faces and the highlight's colours.
 */
export interface DeckTextStyle {
  align: 'left' | 'center' | 'right'
  uppercase: boolean
  headline: NonNullable<CarouselTextSlotContract['typography']>
  body: NonNullable<CarouselTextSlotContract['typography']>
  headlineSemantics?: CarouselTextSlotContract['colorSemantics']
  bodySemantics?: CarouselTextSlotContract['colorSemantics']
  /** The cover's palette (accent, background): the highlight and the eyebrow read the same on every slide. */
  theme: ReturnType<typeof resolveArchetypeRenderTheme>
}

const DEFAULT_HEADLINE_TYPE: DeckTextStyle['headline'] = { family: 'serif', sizePx: 72, weight: 700, lineHeight: 1.08, letterSpacingEm: 0 }
const DEFAULT_BODY_TYPE: DeckTextStyle['body'] = { family: 'sans', sizePx: 36, weight: 400, lineHeight: 1.35, letterSpacingEm: 0 }

/** The context with the deck's one look, read off its cover (else its first story slide). PURE. */
export function withDeckTextStyle(context: DeckLayoutContext, slides: ReadonlyArray<DeckSlideInput['slide']>): DeckLayoutContext {
  const story = slides.filter((slide) => !slide.endCard).sort((a, b) => a.position - b.position)
  const cover = story.find((slide) => slide.kind === 'cover' || slide.styleArchetypeRole === 'cover') ?? story[0]
  if (!cover) return context
  const own = { ...context, textStyle: undefined }
  const coverSlots = deckSlots(cover, own)
  // A cover usually has no body box: the body is set the way the first story slide with one sets it.
  const bodySlots = story.map((slide) => deckSlots(slide, own)).find((slots) => slots.body.presence !== 'forbidden' && slots.body.typography)
  return {
    ...context,
    textStyle: {
      align: coverSlots.headline.align ?? 'left',
      uppercase: coverSlots.archetype.headingUppercase === true,
      headline: coverSlots.headline.typography ?? DEFAULT_HEADLINE_TYPE,
      body: bodySlots?.body.typography ?? DEFAULT_BODY_TYPE,
      ...(coverSlots.headline.colorSemantics ? { headlineSemantics: coverSlots.headline.colorSemantics } : {}),
      ...(bodySlots?.body.colorSemantics ? { bodySemantics: bodySlots.body.colorSemantics } : {}),
      theme: resolveArchetypeRenderTheme(context.theme, coverSlots.archetype),
    },
  }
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
  const style = context.textStyle
  const ownHeadline = style?.headline ?? slots.headline.typography ?? DEFAULT_HEADLINE_TYPE
  const ownBody = style?.body ?? slots.body.typography ?? DEFAULT_BODY_TYPE
  const headlineType = { ...ownHeadline, sizePx: scale.headlinePx, color: deckTextColor(ownHeadline.color ?? context.theme.foreground) }
  const bodyType = { ...ownBody, sizePx: scale.bodyPx, color: deckTextColor(ownBody.color ?? context.theme.foreground) }
  const align = style?.align ?? slots.headline.align ?? 'left'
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
  const semantics = (slot: CarouselTextSlotContract, color: string, shared?: CarouselTextSlotContract['colorSemantics']) => {
    const own = shared ?? slot.colorSemantics
    return own ? { colorSemantics: { ...own, baseColor: color } } : {}
  }
  const archetype = style
    ? { ...slots.archetype, headingUppercase: style.uppercase }
    : slots.archetype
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
      ...semantics(slots.headline, headlineType.color, style?.headlineSemantics),
      align,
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
      ...semantics(slots.body, bodyType.color, style?.bodySemantics),
      align,
      ...(hasBody ? { presence: slots.body.presence === 'forbidden' ? 'optional' as const : slots.body.presence } : {}),
      box: box(bodyTop, bodyHeight),
      verticalAlign: 'top',
      maxLines: bodyMaxLines,
      targetLines: Math.min(Math.max(slots.body.targetLines, 1), bodyMaxLines),
      minLines: 1,
      typography: bodyType,
    },
    theme: style?.theme ?? resolveArchetypeRenderTheme(context.theme, archetype),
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
  /** The headline size the slides that fit 2 lines would take: what a too-long headline's rewrite aims at. */
  naturalHeadlinePx: number
  /** Slides whose headline does not fit 2 lines even at the floor: they need shorter words (or more lines). */
  headlineOverflow: number[]
  /** Slides whose body does not fit 4 lines even at the floor. */
  bodyOverflow: number[]
}

/**
 * The deck's one headline size and one body size: the largest at which every slide fits. The headline is
 * searched first (with the body at its floor), then the body at that headline size. A slide whose headline cannot fit
 * 2 lines even at the floor is named: it takes more lines, and the whole deck is set at the floor with it (one
 * size). The size the other slides would take is returned too, for that headline's one rewrite. End cards are left
 * out: their fixed lines are not story copy. PURE.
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
  // No slide fits 2 lines even at the floor: the floor is the only size there is.
  let naturalHeadlinePx: number = sized.length > 0 ? limits.headlineCapPx : floor.headlinePx
  while (naturalHeadlinePx > floor.headlinePx && !sized.every((input) => headlineFits(input, naturalHeadlinePx))) naturalHeadlinePx -= 2
  // A headline that needs more than 2 lines even at the floor sets the deck at the floor: every slide one size.
  const headlinePx = headlineOverflow.length > 0 ? floor.headlinePx : naturalHeadlinePx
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
  return { scale: { headlinePx, bodyPx }, naturalHeadlinePx, headlineOverflow, bodyOverflow }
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
