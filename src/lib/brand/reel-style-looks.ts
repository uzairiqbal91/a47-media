/**
 * ENG-1548 — the five looks of a reel round, as video kits. PURE: no I/O.
 *
 * Look A is the style learned from the examples (`kitFromPages`), moved inside Instagram's safe area.
 * Looks B–E are recipes (a few named choices the planner picks), drawn here on fixed, measured
 * layouts: every headline, line and logo box sits inside `REEL_SAFE_RECT` and clear of the others.
 * Every look also gets its own wide page (`reel_wide`): wide footage (16:9 news clips) is framed
 * full width with the headline above or below it, never cropped to 9:16 (Andre, 27 Oct).
 */
import { z } from 'zod'

import { REEL_SAFE_RECT, boxInside, boxesOverlap, type ReelBox } from '@/lib/clip-reel/reel-safe-zone'
import {
  KIT_FONT_FAMILIES,
  VIDEO_CANVAS,
  fullFrameKitPage,
  resolveKitColour,
  videoKitSchema,
  type KitBrandColours,
  type KitColour,
  type KitPage,
  type KitTextSlot,
  type VideoKit,
} from '@/lib/clip-reel/video-kit'

const { width: W, height: H } = VIDEO_CANVAS.reel
const SAFE = REEL_SAFE_RECT

/** Pixels on the 1080×1920 reel canvas → the kit's fractions. */
function frac(x: number, y: number, width: number, height: number) {
  const r = (v: number) => Math.round(v * 10_000) / 10_000
  return { x: r(x / W), y: r(y / H), width: r(width / W), height: r(height / H) }
}

function pixels(box: { x: number; y: number; width: number; height: number }): ReelBox {
  return { x: Math.round(box.x * W), y: Math.round(box.y * H), width: Math.round(box.width * W), height: Math.round(box.height * H) }
}

export const REEL_LAYOUTS = ['full', 'framed', 'split'] as const
export type ReelLayout = (typeof REEL_LAYOUTS)[number]
export const REEL_WIDE_LAYOUTS = ['headline_above', 'headline_below'] as const
export type ReelWideLayout = (typeof REEL_WIDE_LAYOUTS)[number]

/** Colours a recipe may name: the brand's three, or plain black and white. */
export const RECIPE_COLOURS = ['accent', 'ground', 'ink', 'black', 'white'] as const
type RecipeColour = (typeof RECIPE_COLOURS)[number]

export const reelLookRecipeSchema = z.object({
  /** full: the clip fills the screen, the headline on a fade or a card; framed: the clip in a box under the headline; split: a headline card on top, the clip below (70/30). */
  layout: z.enum(REEL_LAYOUTS),
  /** Wide footage: the clip full width, the headline above it or below it. */
  wideLayout: z.enum(REEL_WIDE_LAYOUTS),
  /** The page colour around a framed or split clip, and around every wide clip. */
  page: z.enum(RECIPE_COLOURS),
  headline: z.object({
    family: z.enum(KIT_FONT_FAMILIES),
    weight: z.number().int().min(400).max(900),
    case: z.enum(['as_written', 'upper']),
    align: z.enum(['left', 'center']),
    colour: z.enum(RECIPE_COLOURS),
    /** The writer's key phrase in the brand's accent. */
    highlight: z.boolean(),
    /** Full-screen layout only: a solid card behind the headline instead of a dark fade. */
    card: z.enum(['none', 'solid']),
    cardColour: z.enum(RECIPE_COLOURS),
  }),
  logo: z.object({
    corner: z.enum(['left', 'right', 'center']),
    shape: z.enum(['none', 'circle', 'tile']),
    /** The brand's name beside the logo (not with a centred logo). */
    brandName: z.boolean(),
  }),
  subtitles: z.object({
    show: z.boolean(),
    style: z.enum(['lines', 'word_highlight']),
    box: z.enum(['none', 'box']),
    case: z.enum(['as_written', 'upper']),
  }),
})
export type ReelLookRecipe = z.infer<typeof reelLookRecipeSchema>

function colourOf(choice: RecipeColour): KitColour {
  return choice === 'black' ? '#000000' : choice === 'white' ? '#ffffff' : choice
}

function luminance(hex: string): number {
  const n = Number.parseInt(hex.slice(1), 16)
  const channel = (v: number) => {
    const s = v / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255)
}

export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

/** Words that would not read on their ground take black or white, whichever reads better. PURE. */
export function readableOn(text: KitColour, ground: KitColour, brand: KitBrandColours): KitColour {
  const t = resolveKitColour(text, brand)
  const g = resolveKitColour(ground, brand)
  if (contrast(t, g) >= 3) return text
  return contrast('#ffffff', g) >= contrast('#000000', g) ? '#ffffff' : '#000000'
}

const LOGO = 96
const LOGO_TOP = 290
const ROW_GAP = 18

function textSlot(content: KitTextSlot['content'], box: ReturnType<typeof frac>, over: Partial<KitTextSlot> & Pick<KitTextSlot, 'sizePx' | 'colour'>): KitTextSlot {
  return {
    content,
    box,
    align: 'left',
    verticalAlign: 'top',
    family: 'sans',
    weight: 700,
    lineHeight: 1.12,
    letterSpacingEm: 0,
    case: 'as_written',
    italic: false,
    skewDeg: 0,
    prefix: 'none',
    maxLines: 1,
    shadow: false,
    ...over,
  }
}

/** The logo row at the top of the safe area: the logo, and the brand's name beside it. */
function logoRow(recipe: ReelLookRecipe['logo'], nameColour: KitColour, backing: KitColour | undefined): Pick<KitPage, 'logo'> & { texts: KitTextSlot[] } {
  const x = recipe.corner === 'left' ? SAFE.x : recipe.corner === 'right' ? SAFE.x + SAFE.width - LOGO : Math.round((W - LOGO) / 2)
  const logo = { box: frac(x, LOGO_TOP, LOGO, LOGO), shape: recipe.shape, ...(recipe.shape !== 'none' && backing ? { backing } : {}) }
  if (!recipe.brandName || recipe.corner === 'center') return { logo, texts: [] }
  const width = SAFE.width - LOGO - ROW_GAP
  const nameX = recipe.corner === 'left' ? SAFE.x + LOGO + ROW_GAP : SAFE.x
  return {
    logo,
    texts: [textSlot('brand_name', frac(nameX, LOGO_TOP + 24, width, 48), { sizePx: 34, weight: 700, colour: nameColour, align: recipe.corner === 'right' ? 'right' : 'left', verticalAlign: 'center' })],
  }
}

interface HeadlineStyle {
  family: KitTextSlot['family']
  weight: number
  case: KitTextSlot['case']
  align: KitTextSlot['align']
  colour: KitColour
  highlight?: KitTextSlot['highlight']
  italic?: boolean
  skewDeg?: number
  letterSpacingEm?: number
  lineHeight?: number
}

function headlineSlot(style: HeadlineStyle, box: ReelBox, sizePx: number, maxLines: number, verticalAlign: KitTextSlot['verticalAlign']): KitTextSlot {
  return textSlot('headline', frac(box.x, box.y, box.width, box.height), {
    sizePx,
    maxLines,
    verticalAlign,
    family: style.family,
    weight: style.weight,
    case: style.case,
    align: style.align,
    colour: style.colour,
    lineHeight: style.lineHeight ?? 1.1,
    letterSpacingEm: style.letterSpacingEm ?? 0,
    italic: style.italic ?? false,
    skewDeg: style.skewDeg ?? 0,
    ...(style.highlight ? { highlight: style.highlight } : {}),
  })
}

/** Under the logo row. */
const BELOW_ROW = LOGO_TOP + LOGO + 24
const WIDE_CLIP = { width: W, height: Math.round((W * 9) / 16) }

/**
 * A wide clip's page: the clip full width (16:9), the headline above or below it, the logo row on
 * top. The clip may run into Instagram's lower strip; words and the logo never do. PURE.
 */
export function widePage(input: {
  layout: ReelWideLayout
  background: KitPage['background']
  headline: HeadlineStyle
  logo: ReelLookRecipe['logo']
  logoBacking?: KitColour
  nameColour: KitColour
}): KitPage {
  const row = logoRow(input.logo, input.nameColour, input.logoBacking)
  const above = input.layout === 'headline_above'
  const headlineBox = above
    ? { x: SAFE.x, y: BELOW_ROW, width: SAFE.width, height: 250 }
    : { x: SAFE.x, y: BELOW_ROW + WIDE_CLIP.height + 24, width: SAFE.width, height: SAFE.y + SAFE.height - (BELOW_ROW + WIDE_CLIP.height + 24) }
  const clipTop = above ? headlineBox.y + headlineBox.height + 24 : BELOW_ROW
  return {
    background: input.background,
    media: { box: frac(0, clipTop, WIDE_CLIP.width, WIDE_CLIP.height), radiusPx: 0 },
    scrims: [],
    rules: [],
    logo: row.logo,
    texts: [...row.texts, headlineSlot(input.headline, headlineBox, above ? 70 : 60, 3, above ? 'bottom' : 'top')],
  }
}

/** A recipe as a reel kit with its wide page, in this brand's colours (only for the contrast checks). PURE. */
export function compileReelLook(recipe: ReelLookRecipe, brand: KitBrandColours): VideoKit {
  const pageColour = colourOf(recipe.page)
  const card = colourOf(recipe.headline.cardColour)
  const highlight = recipe.headline.highlight ? { colour: 'accent' as const, style: 'text' as const } : undefined
  const style = (ground: KitColour): HeadlineStyle => ({
    family: recipe.headline.family,
    weight: recipe.headline.weight,
    case: recipe.headline.case,
    align: recipe.headline.align,
    colour: readableOn(colourOf(recipe.headline.colour), ground, brand),
    // An accent phrase on an accent ground would vanish: no highlight there.
    ...(highlight && contrast(resolveKitColour('accent', brand), resolveKitColour(ground, brand)) >= 3 ? { highlight } : {}),
  })
  const logoBacking: KitColour | undefined = recipe.logo.shape === 'none' ? undefined : '#ffffff'
  const background: KitPage['background'] = { kind: 'solid', colours: [pageColour] }
  let reel: KitPage
  if (recipe.layout === 'full') {
    const solid = recipe.headline.card === 'solid'
    const cardBox = { x: 45, y: 880, width: W - 90, height: SAFE.y + SAFE.height - 2 - 880 }
    const headlineBox = { x: SAFE.x + 20, y: 900, width: SAFE.width - 40, height: SAFE.y + SAFE.height - 18 - 900 }
    const row = logoRow(recipe.logo, '#ffffff', logoBacking)
    reel = {
      background: { kind: 'solid', colours: ['#000000'] },
      media: { box: frac(0, 0, W, H), radiusPx: 0 },
      // A soft fade under the logo row, and the headline's fade or card.
      scrims: [
        { box: frac(0, 0, W, 560), toward: 'top', colour: '#000000', opacity: 0.5 },
        ...(solid ? [] : [{ box: frac(0, 700, W, 760), toward: 'bottom' as const, colour: '#000000', opacity: 0.85 }]),
      ],
      rules: solid ? [{ box: frac(cardBox.x, cardBox.y, cardBox.width, cardBox.height), colour: card }] : [],
      logo: row.logo,
      texts: [...row.texts, headlineSlot(style(solid ? card : '#000000'), headlineBox, 76, 4, solid ? 'center' : 'bottom')],
    }
  } else if (recipe.layout === 'framed') {
    const row = logoRow(recipe.logo, readableOn('ink', pageColour, brand), logoBacking)
    const headlineBox = { x: SAFE.x, y: BELOW_ROW, width: SAFE.width, height: 250 }
    const clipTop = headlineBox.y + headlineBox.height + 24
    reel = {
      background,
      media: { box: frac(SAFE.x, clipTop, SAFE.width, 1780 - clipTop), radiusPx: 24 },
      scrims: [],
      rules: [],
      logo: row.logo,
      texts: [...row.texts, headlineSlot(style(pageColour), headlineBox, 72, 3, 'bottom')],
    }
  } else {
    const row = logoRow(recipe.logo, readableOn('ink', pageColour, brand), logoBacking)
    const headlineBox = { x: SAFE.x, y: BELOW_ROW, width: SAFE.width, height: 210 }
    const clipTop = headlineBox.y + headlineBox.height + 24
    reel = {
      background,
      media: { box: frac(0, clipTop, W, H - clipTop), radiusPx: 0 },
      scrims: [],
      rules: [],
      logo: row.logo,
      texts: [...row.texts, headlineSlot(style(pageColour), headlineBox, 62, 3, 'bottom')],
    }
  }
  const reelWide = widePage({
    layout: recipe.wideLayout,
    background,
    headline: style(pageColour),
    logo: recipe.logo,
    logoBacking,
    nameColour: readableOn('ink', pageColour, brand),
  })
  return videoKitSchema.parse({
    version: 1,
    format: 'reel',
    pages: { reel, reel_wide: reelWide },
    subtitles: {
      show: recipe.subtitles.show,
      style: recipe.subtitles.style,
      box: recipe.subtitles.box,
      colour: '#ffffff',
      highlight: 'accent',
      case: recipe.subtitles.case,
      wordsPerCue: recipe.subtitles.style === 'word_highlight' ? 3 : 4,
      sizePx: 46,
    },
    pacing: { minSeconds: 5, maxSeconds: 60 },
  })
}

/** What a page's words and logo are, as pixel boxes with a name for the notes. */
function overlayBoxes(page: KitPage): Array<{ name: string; box: ReelBox }> {
  const named: Record<string, string> = { headline: 'headline', brand_name: 'brand name', kicker: 'small line', body: 'body', static: 'fixed words' }
  return [
    ...page.texts.map((t) => ({ name: `the ${named[t.content] ?? t.content.replace('_', ' ')}`, box: pixels(t.box) })),
    ...(page.logo ? [{ name: 'the logo', box: pixels(page.logo.box) }] : []),
  ]
}

/** The clip fills (nearly) the whole page: words over it are the look, not a collision. */
function fullFrame(page: KitPage): boolean {
  const media = page.media?.box
  return Boolean(media && media.width * media.height >= 0.85)
}

/**
 * ENG-1548 item 4 — every headline, line and logo inside the safe area, none on another, none on a
 * framed clip (the prototype's 70/30 had the credit on the headline). PURE.
 */
export function checkReelPage(page: KitPage, label: string): { safeZone: boolean; overlaps: boolean; notes: string[] } {
  const items = overlayBoxes(page)
  const notes: string[] = []
  const outside = items.filter((item) => !boxInside(item.box, SAFE))
  for (const item of outside) notes.push(`${label}: ${item.name} runs outside Instagram's safe area.`)
  let overlaps = false
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      if (boxesOverlap(items[i].box, items[j].box)) {
        overlaps = true
        notes.push(`${label}: ${items[i].name} sits on ${items[j].name}.`)
      }
    }
  }
  if (page.media && !fullFrame(page)) {
    const media = pixels(page.media.box)
    // A logo on the footage is a watermark, a look of its own; words on a framed clip hide it.
    for (const item of items.filter((each) => each.name !== 'the logo' && boxesOverlap(each.box, media))) {
      overlaps = true
      notes.push(`${label}: ${item.name} sits on the clip.`)
    }
  }
  return { safeZone: outside.length === 0, overlaps: !overlaps, notes }
}

/** Both pages of a reel look, checked. */
export function checkReelLook(kit: VideoKit): { safeZone: 'pass' | 'flagged'; overlaps: 'pass' | 'flagged'; notes: string[] } {
  const pages: Array<[KitPage | undefined, string]> = [[kit.pages.reel, 'Tall clips'], [kit.pages.reel_wide, 'Wide clips']]
  const checked = pages.flatMap(([page, label]) => (page ? [checkReelPage(page, label)] : []))
  return {
    safeZone: checked.every((c) => c.safeZone) ? 'pass' : 'flagged',
    overlaps: checked.every((c) => c.overlaps) ? 'pass' : 'flagged',
    notes: checked.flatMap((c) => c.notes),
  }
}

/** A box moved (and if need be shrunk) inside the safe area. PURE. */
function intoSafe(box: { x: number; y: number; width: number; height: number }) {
  const p = pixels(box)
  const width = Math.min(p.width, SAFE.width)
  const height = Math.min(p.height, SAFE.height)
  const x = Math.min(Math.max(p.x, SAFE.x), SAFE.x + SAFE.width - width)
  const y = Math.min(Math.max(p.y, SAFE.y), SAFE.y + SAFE.height - height)
  return frac(x, y, width, height)
}

/** The smallest headline a reel look is drawn at (a phone held at arm's length). */
const MIN_HEADLINE_PX = 52
const CLIP_GAP = 24
/** Below this share of the page, a clip shortened to clear the words is too small: words go over it instead. */
const MIN_CLIP_SHARE = 0.4

/**
 * Look A: the learned page with its words and logo moved inside the safe area (the examples' own
 * often sit where Instagram draws its caption: staging, 27 Oct, Gulf News's band under the clip).
 * Words moved onto a framed clip make room: the clip ends above them (or starts below them); when
 * that leaves too little clip, it fills the page and the words sit on a fade over it. The headline
 * runs the safe area's width at a readable size. PURE.
 */
export function learnedPageInSafeArea(page: KitPage): KitPage {
  let texts = page.texts.map((slot) => ({ ...slot, box: intoSafe(slot.box) }))
  const logo = page.logo ? { ...page.logo, box: intoSafe(page.logo.box) } : undefined
  // The headline: the safe area's width and three lines' height where nothing else is in the way.
  texts = texts.map((slot) => {
    if (slot.content !== 'headline') return slot
    const sizePx = Math.max(slot.sizePx, MIN_HEADLINE_PX)
    const p = pixels(slot.box)
    const height = Math.max(p.height, Math.round(sizePx * slot.lineHeight * Math.min(3, slot.maxLines)))
    const wide = { ...slot, sizePx, box: intoSafe(frac(SAFE.x, Math.min(p.y, SAFE.y + SAFE.height - height), SAFE.width, height)) }
    const others = [...texts.filter((t) => t !== slot).map((t) => pixels(t.box)), ...(logo ? [pixels(logo.box)] : [])]
    return others.some((o) => boxesOverlap(pixels(wide.box), o)) ? { ...slot, sizePx } : wide
  })
  let next: KitPage = { ...page, texts, ...(logo ? { logo } : {}) }
  if (!page.media || fullFrame(next)) return next
  const media = pixels(page.media.box)
  const onClip = texts.map((t) => pixels(t.box)).filter((b) => boxesOverlap(b, media))
  if (!onClip.length) return next
  const top = Math.min(...onClip.map((b) => b.y))
  const bottom = Math.max(...onClip.map((b) => b.y + b.height))
  const wordsBelow = top + (bottom - top) / 2 > media.y + media.height / 2
  const clip = wordsBelow
    ? { ...media, height: top - CLIP_GAP - media.y }
    : { ...media, y: bottom + CLIP_GAP, height: media.y + media.height - (bottom + CLIP_GAP) }
  if (clip.height >= H * MIN_CLIP_SHARE) {
    return { ...next, media: { ...page.media, box: frac(clip.x, clip.y, clip.width, clip.height) } }
  }
  // Too little clip left: it fills the page and the words sit on a dark fade, readable in white.
  next = {
    ...next,
    media: { ...page.media, box: frac(0, 0, W, H), radiusPx: 0 },
    scrims: [...next.scrims, wordsBelow
      ? { box: frac(0, Math.max(0, top - 420), W, H - Math.max(0, top - 420)), toward: 'bottom' as const, colour: '#000000', opacity: 0.85 }
      : { box: frac(0, 0, W, Math.min(H, bottom + 300)), toward: 'top' as const, colour: '#000000', opacity: 0.85 }],
    texts: texts.map((slot) => ({ ...slot, colour: typeof slot.colour === 'string' && slot.colour.startsWith('#') && contrast(slot.colour, '#000000') < 3 ? '#ffffff' : slot.colour })),
  }
  return next
}

/** Which recipe layout a learned page is closest to. PURE. */
export function layoutOfPage(page: KitPage): ReelLayout {
  if (fullFrame(page)) return 'full'
  const media = page.media?.box
  if (media && media.width >= 0.95) return 'split'
  return 'framed'
}

/** Look A's wide page: its own type, colours and logo, laid out on the wide layout. PURE. */
export function learnedWidePage(page: KitPage, layout: ReelWideLayout = 'headline_above'): KitPage {
  const headline = page.texts.find((t) => t.content === 'headline')
  const brandName = page.texts.find((t) => t.content === 'brand_name')
  const corner = page.logo ? (page.logo.box.x + page.logo.box.width / 2 < 0.4 ? 'left' : page.logo.box.x + page.logo.box.width / 2 > 0.6 ? 'right' : 'center') : 'left'
  return widePage({
    layout,
    // A full-screen look has no page colour of its own: its fade's dark colour stands in.
    background: fullFrame(page) ? { kind: 'solid', colours: [page.scrims.at(-1)?.colour ?? '#000000'] } : page.background,
    headline: {
      family: headline?.family ?? 'sans',
      weight: headline?.weight ?? 800,
      case: headline?.case ?? 'as_written',
      align: headline?.align === 'center' ? 'center' : 'left',
      colour: headline?.colour ?? '#ffffff',
      ...(headline?.highlight ? { highlight: headline.highlight } : {}),
      italic: headline?.italic,
      skewDeg: headline?.skewDeg,
      letterSpacingEm: headline?.letterSpacingEm,
    },
    logo: { corner, shape: page.logo?.shape ?? 'none', brandName: Boolean(brandName) && corner !== 'center' },
    logoBacking: page.logo?.backing,
    nameColour: brandName?.colour ?? headline?.colour ?? '#ffffff',
  })
}

/**
 * Look A as a kit: the learned style, inside the safe area, with its wide page. A top picture spot
 * is folded away first (`fullFrameKitPage`): a reel from a clip has no second picture for it. PURE.
 */
export function learnedLook(learned: VideoKit): VideoKit {
  const page = learnedPageInSafeArea(fullFrameKitPage(learned.pages.reel as KitPage, { keepWords: true }))
  return videoKitSchema.parse({ ...learned, pages: { reel: page, reel_wide: learnedWidePage(page) } })
}

/** The fallback recipes, B → E, when the planner gives nothing usable for a letter. */
export function defaultRecipe(letter: 'B' | 'C' | 'D' | 'E', closest: ReelLayout): ReelLookRecipe {
  const base: ReelLookRecipe = {
    layout: closest,
    wideLayout: 'headline_above',
    page: 'ground',
    headline: { family: 'sans', weight: 800, case: 'as_written', align: 'left', colour: 'ink', highlight: true, card: 'none', cardColour: 'ground' },
    logo: { corner: 'left', shape: 'tile', brandName: true },
    subtitles: { show: true, style: 'lines', box: 'none', case: 'as_written' },
  }
  switch (letter) {
    case 'B': return { ...base, page: 'black', headline: { ...base.headline, colour: 'white' } }
    case 'C': return { ...base, layout: 'split', headline: { ...base.headline, family: 'condensed_sans', case: 'upper' }, subtitles: { ...base.subtitles, style: 'word_highlight' } }
    case 'D': return { ...base, layout: 'framed', wideLayout: 'headline_below', headline: { ...base.headline, family: 'serif', weight: 700 } }
    case 'E': return { ...base, layout: 'full', page: 'ground', headline: { ...base.headline, card: 'solid', cardColour: 'accent', colour: 'white', case: 'upper', family: 'condensed_sans', weight: 900, highlight: false }, logo: { corner: 'right', shape: 'circle', brandName: false }, subtitles: { ...base.subtitles, box: 'box' } }
  }
}

const LAYOUT_WORDS: Record<ReelLayout, string> = {
  full: 'The clip fills the screen',
  framed: 'The clip sits in a frame under the headline',
  split: 'A headline card on top, the clip below',
}

/** One line each on how tall and wide clips are laid out, for the comparison screen. PURE. */
export function describeLayouts(kit: VideoKit): { tall: string; wide: string } {
  const tall = kit.pages.reel ? LAYOUT_WORDS[layoutOfPage(kit.pages.reel)] : ''
  const wide = kit.pages.reel_wide
  const headline = wide?.texts.find((t) => t.content === 'headline')
  const media = wide?.media?.box
  const above = headline && media ? headline.box.y < media.y : true
  return { tall, wide: `Wide clips are shown whole, full width, with the headline ${above ? 'above' : 'below'}` }
}
