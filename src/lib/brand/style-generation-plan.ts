/**
 * ENG-1543 — the pure half of a style round.
 *
 * A is the example's look in the brand's colours. E keeps only the example's layout and wears
 * the brand's own look. The preview's words are an approved piece's words. Nothing here writes
 * a headline.
 */
import {
  carouselBoxesOverlap,
  fitBoxInsideInstagramZone,
  formatInstagramSafeZonePrompt,
  resolveInstagramCarouselSafeZone,
  DEFAULT_CAROUSEL_LOGO_BOX,
} from '@/lib/content/carousel-safe-areas'
import { carouselNormalizedBoxSchema } from '@/lib/content/carousel-normalized-box'
import type { CarouselNormalizedBox } from '@/lib/content/carousel-style-profile'
import {
  CAROUSEL_ASPECT_RATIO,
  CAROUSEL_RENDER_HEIGHT,
  CAROUSEL_RENDER_WIDTH,
} from '@/lib/content/carousel-render-contract'
import { logoPlacementBox, safeLogoPlacement } from '@/lib/brand/logo-placement'
import { brandStyleSpecSchema, type BrandStyleSpec } from '@/lib/brand/style-generations'
import {
  STYLE_LETTERS,
  type StyleGenerationInputs,
  type StyleLetter,
  type StyleSlideCheck,
} from '@/lib/brand/style-generation-contract'

/** Seedream 5.0 Pro refuses a picture above this many pixels. */
export const SEEDREAM_PRO_MAX_PIXELS = 4_624_220
/**
 * 4:5, above Seedream's 3,686,400 px floor, and under its 4,624,220 px cap.
 * 1728×2160 is the same shape as a new carousel (1080×1350) and scales down without cropping.
 */
export const SEEDREAM_STYLE_PAINT = { width: 1728, height: 2160 } as const

export const STYLE_PREVIEW_SLIDES = 4

export function seedreamStylePaintSize(): { width: number; height: number; pixels: number; seedreamSize: string } {
  const { width, height } = SEEDREAM_STYLE_PAINT
  const pixels = width * height
  if (pixels > SEEDREAM_PRO_MAX_PIXELS) {
    throw new Error(`Seedream paint ${width}×${height} is over the ${SEEDREAM_PRO_MAX_PIXELS} px cap`)
  }
  if (width * 5 !== height * 4) throw new Error('Seedream paint must be 4:5, the same shape as the carousel')
  return { width, height, pixels, seedreamSize: `${width}x${height}` }
}

export function carouselPaintSize(): { width: number; height: number; aspectRatio: typeof CAROUSEL_ASPECT_RATIO } {
  return { width: CAROUSEL_RENDER_WIDTH, height: CAROUSEL_RENDER_HEIGHT, aspectRatio: CAROUSEL_ASPECT_RATIO }
}

/** 0 is the example's look. 1 is the brand's own look. Sets C–E are shown the example in grey. */
export function styleAxis(letter: StyleLetter): { weight: number; greyReference: boolean; name: string } {
  const index = STYLE_LETTERS.indexOf(letter)
  return {
    weight: index / (STYLE_LETTERS.length - 1),
    greyReference: index >= 2,
    name: ['Closest to the example', 'Mostly the example', 'Halfway to your brand', 'Mostly your brand', 'Most your brand'][index],
  }
}

/**
 * ENG-1760 — where each set takes its colours, type and layout from (Andre, 28 Oct: a full spread).
 * A is the example in its own colours and a face close to its type; B keeps the example's colours
 * but the brand's highlight; C is half and half (the example's colour pattern in brand colours, the
 * brand's type); D and E are the brand's own colours, type and usual layout.
 */
export type LetterRecipe = {
  colours: 'example' | 'mostly_example' | 'half' | 'brand'
  fonts: 'example' | 'brand'
  layout: 'example' | 'brand'
}

export function letterRecipe(letter: StyleLetter): LetterRecipe {
  return ([
    { colours: 'example', fonts: 'example', layout: 'example' },
    { colours: 'mostly_example', fonts: 'example', layout: 'example' },
    { colours: 'half', fonts: 'brand', layout: 'example' },
    { colours: 'brand', fonts: 'brand', layout: 'brand' },
    { colours: 'brand', fonts: 'brand', layout: 'brand' },
  ] as const)[STYLE_LETTERS.indexOf(letter)]!
}

export function describeLook(letter: StyleLetter, referenceMood: string, brandLook: string): string {
  const reference = referenceMood.trim() || 'the example'
  const brand = brandLook.trim() || 'the brand'
  return {
    A: `The example's own look (${reference}), in its own colours.`,
    B: `Mostly the example's look (${reference}): its page colour, with the brand's words colour and highlight.`,
    C: `Between the example (${reference}) and the brand (${brand}): the example's layout and colour pattern, in the brand's colours and type.`,
    D: `Mostly the brand's own look (${brand}) and its usual layout, with a touch of the example's feel (${reference}).`,
    E: `The brand's own look (${brand}): its colours, its type and its usual layout.`,
  }[letter]
}

const TEXT_ROLES = new Set(['headline', 'body', 'footer', 'pill'])

export interface ReadingPart {
  role: string
  box: CarouselNormalizedBox
  text?: string
  color?: string
}

export interface ReadingSlide {
  position: number
  slideClass: 'cover' | 'content' | 'closing'
  parts: ReadingPart[]
}

function normalizeLine(value: string): string {
  return value.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim()
}

function hexChannels(value: string): [number, number, number] | null {
  const match = value.trim().match(/^#?([0-9a-fA-F]{6})$/)
  if (!match) return null
  const hex = match[1]
  return [parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16), parseInt(hex.slice(4, 6), 16)]
}

function offBrand(color: string, palette: string[]): boolean {
  const channels = hexChannels(color)
  if (!channels) return false
  const known = palette.map(hexChannels).filter((entry): entry is [number, number, number] => entry !== null)
  if (known.length === 0) return false
  return known.every((brand) => Math.hypot(channels[0] - brand[0], channels[1] - brand[1], channels[2] - brand[2]) > 80)
}

function asHex(value: string): string {
  const channels = hexChannels(value)
  if (!channels) return value
  return `#${channels.map((channel) => channel.toString(16).padStart(2, '0')).join('')}`
}

/** Where a box sits on the slide, by its middle: "at the top", "in the middle" or "at the bottom". */
function whereOnSlide(box: CarouselNormalizedBox): string {
  const middle = box.y + box.height / 2
  return middle < 0.34 ? 'at the top' : middle > 0.66 ? 'at the bottom' : 'in the middle'
}

/** A picture by its size: a byline's round avatar is not the cover photo. */
function pictureInWords(box: CarouselNormalizedBox): string {
  const share = box.width * box.height
  if (share < 0.06) return `a small picture ${whereOnSlide(box)}`
  if (share >= 0.45) return 'a photo filling most of the slide'
  return `photo ${whereOnSlide(box)}`
}

/**
 * What the reading screen lists. Layout we keep, and what is off-brand (the example's words,
 * its logo, colours that are not the brand's).
 */
export function readingFromReference(input: { slides: ReadingSlide[]; brandColours: string[] }): {
  keep: Array<{ id: string; text: string; checked: boolean }>
  leaveOut: Array<{ id: string; text: string; why: string; checked: boolean }>
  layout: ReadingSlide[]
} {
  const keep: Array<{ id: string; text: string; checked: boolean }> = []
  const leaveOut: Array<{ id: string; text: string; why: string; checked: boolean }> = []
  const seenText = new Set<string>()
  const seenColour = new Set<string>()
  for (const slide of input.slides) {
    const textRoles = slide.parts.filter((part) => TEXT_ROLES.has(part.role)).map((part) => part.role)
    const headline = textRoles.includes('headline') ? headlineBoxOf(slide) : null
    // ENG-1760 — the painter is told where the headline sits and how big the picture is, in words:
    // "headline, photo" alone let it paint a big photo with the headline on top whatever the example did.
    const bits = [...new Set(textRoles)].map((role) => (role === 'headline' && headline ? `headline ${whereOnSlide(headline)}` : role))
    const photo = slide.parts
      .filter((part) => part.role === 'media' || part.role === 'figure')
      .sort((a, b) => b.box.width * b.box.height - a.box.width * a.box.height)[0]
    if (photo) bits.push(pictureInWords(photo.box))
    const label = slide.slideClass === 'cover' ? 'Cover' : slide.slideClass === 'closing' ? 'End' : `Slide ${slide.position}`
    keep.push({
      id: `keep:${slide.position}`,
      text: bits.length > 0 ? `${label}: ${bits.join(', ')}.` : `${label}: the same arrangement of blocks.`,
      checked: true,
    })
    for (const [index, part] of slide.parts.entries()) {
      const text = part.text?.trim()
      if (text && text.length > 1) {
        const key = normalizeLine(text)
        if (!seenText.has(key)) {
          seenText.add(key)
          leaveOut.push({
            id: `leave:words:${slide.position}:${index}`,
            text,
            why: "The example's words. The preview uses an approved piece instead.",
            checked: true,
          })
        }
      }
      if (part.role === 'logo' && !leaveOut.some((item) => item.id.startsWith('leave:logo'))) {
        leaveOut.push({
          id: 'leave:logo',
          text: "The example's logo",
          why: 'Your logo file is placed on top after painting.',
          checked: true,
        })
      }
      if (part.color && offBrand(part.color, input.brandColours)) {
        const colour = asHex(part.color)
        if (!seenColour.has(colour)) {
          seenColour.add(colour)
          leaveOut.push({
            id: `leave:colour:${colour.slice(1)}`,
            text: colour,
            why: 'This colour is not in the brand.',
            checked: true,
          })
        }
      }
    }
  }
  return {
    keep,
    leaveOut,
    layout: input.slides.map((slide) => ({
      position: slide.position,
      slideClass: slide.slideClass,
      parts: slide.parts.map((part) => ({ role: part.role, box: part.box })),
    })),
  }
}

/** Every returned line is one of the approved lines. An empty piece is refused. */
export function assignPreviewCopy(approved: string[], count: number): string[] {
  const lines = approved.map((line) => line.trim()).filter(Boolean)
  if (lines.length === 0) {
    throw new Error('This brand has no approved piece to preview. Approve a piece first. The generator does not write news.')
  }
  return Array.from({ length: count }, (_, index) => lines[index % lines.length]!)
}

export function plannedCopyIsApproved(planned: string[], approved: string[]): boolean {
  const allowed = new Set(approved.map(normalizeLine).filter(Boolean))
  return planned.length > 0 && planned.every((line) => allowed.has(normalizeLine(line)))
}

/** Refuses a preview that is not word-for-word an approved line. */
export function guardPreviewCopy(planned: string[], approved: string[]): string[] {
  if (!plannedCopyIsApproved(planned, approved)) {
    throw new Error('The preview tried to use words that are not in the approved piece.')
  }
  return planned
}

/** A look line that repeats an approved sentence is the model writing the news. Drop it. */
export function acceptLookText(text: string | undefined, approved: string[], max: number): string | null {
  if (!text) return null
  const trimmed = text.replace(/\s+/g, ' ').trim()
  if (!trimmed || trimmed.length > max) return null
  const folded = trimmed.toLowerCase()
  for (const line of approved) {
    const approvedLine = line.trim().toLowerCase()
    if (approvedLine.length > 12 && folded.includes(approvedLine)) return null
  }
  return trimmed
}

export function normalizeWord(word: string): string {
  return word.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')
}

/** Words read off the slide that the plan did not ask for. The brand mark is allowed. */
export function unplannedWords(seen: string[], planned: string[], allowed: string[] = []): string[] {
  const ok = new Set(
    [...planned, ...allowed].flatMap((line) => line.split(/\s+/).map(normalizeWord)).filter((word) => word.length > 1),
  )
  const flagged: string[] = []
  for (const raw of seen) {
    const word = normalizeWord(raw)
    if (word.length < 2) continue
    if (!ok.has(word)) flagged.push(raw)
  }
  return flagged
}

function fitZone(box: CarouselNormalizedBox): CarouselNormalizedBox {
  const zone = resolveInstagramCarouselSafeZone({ enforcement: 'hard' })
  const fitted = fitBoxInsideInstagramZone(box, zone)
  const parsed = carouselNormalizedBoxSchema.safeParse(fitted)
  return parsed.success ? parsed.data : box
}

const DEFAULT_ZONES: BrandStyleSpec['roles'] = [
  { role: 'cover', zones: [{ name: 'headline', box: { x: 0.08, y: 0.16, width: 0.62, height: 0.16 } }] },
  { role: 'middle', type: 'quote', zones: [{ name: 'headline', box: { x: 0.08, y: 0.22, width: 0.62, height: 0.2 } }] },
  { role: 'middle', type: 'list', zones: [{ name: 'body', box: { x: 0.08, y: 0.28, width: 0.62, height: 0.28 } }] },
  { role: 'end', zones: [{ name: 'headline', box: { x: 0.08, y: 0.58, width: 0.62, height: 0.14 } }] },
]

/**
 * ENG-1760 — a slide's headline box: its biggest part read as a headline, else its biggest block of
 * text. Never simply the first: a byline can be read first, and even read as a headline (Fish's
 * example: a small "Name · @handle" line on top, the headline at the bottom, and every set put its
 * headline where the byline was).
 */
export function headlineBoxOf(slide: ReadingSlide | undefined): CarouselNormalizedBox | null {
  const texts = slide?.parts.filter((part) => TEXT_ROLES.has(part.role)) ?? []
  const headlines = texts.filter((part) => part.role === 'headline')
  const biggest = (parts: typeof texts) => [...parts].sort((a, b) => b.box.width * b.box.height - a.box.width * a.box.height)[0]
  return (biggest(headlines) ?? biggest(texts))?.box ?? null
}

function zonesFromLayout(layout: ReadingSlide[]): BrandStyleSpec['roles'] {
  const cover = layout.find((slide) => slide.slideClass === 'cover') ?? layout[0]
  const end = layout.find((slide) => slide.slideClass === 'closing') ?? layout[layout.length - 1]
  const textBox = (slide: ReadingSlide | undefined, fallback: CarouselNormalizedBox) => fitZone(headlineBoxOf(slide) ?? fallback)
  return [
    { role: 'cover', zones: [{ name: 'headline', box: textBox(cover, DEFAULT_ZONES[0]!.zones[0]!.box) }] },
    { role: 'middle', type: 'quote', zones: [{ name: 'headline', box: textBox(layout.find((slide) => slide.slideClass === 'content'), DEFAULT_ZONES[1]!.zones[0]!.box) }] },
    { role: 'middle', type: 'list', zones: [{ name: 'body', box: fitZone(DEFAULT_ZONES[2]!.zones[0]!.box) }] },
    { role: 'end', zones: [{ name: 'headline', box: textBox(end, DEFAULT_ZONES[3]!.zones[0]!.box) }] },
  ]
}

export function logoBoxFor(placement: unknown): CarouselNormalizedBox {
  const parsed = safeLogoPlacement(placement)
  const raw = parsed ? logoPlacementBox(parsed).box : DEFAULT_CAROUSEL_LOGO_BOX
  return fitBoxInsideInstagramZone(raw, resolveInstagramCarouselSafeZone({ enforcement: 'hard' }))
}

export interface PlannedVariation {
  letter: StyleLetter
  name: string
  description: string
  lines: string[]
  greyReference: boolean
  spec: BrandStyleSpec
  logoBox: CarouselNormalizedBox
}

export function buildVariationPlan(input: {
  letter: StyleLetter
  approvedLines: string[]
  referenceMood: string
  brand: NonNullable<StyleGenerationInputs['brand']>
  layout: ReadingSlide[]
  modelReply?: { mood?: string; name?: string; description?: string }
  /** ENG-1550 — a trend-library format: its name, and the brand's whole look on its layout. */
  trend?: { name: string; description: string }
  /** ENG-1760 — the brand's usual layout (its chosen style), for D and E. Absent: a plain default. */
  brandLayout?: ReadingSlide[]
  /** ENG-1760 — the catalog faces closest to the example's type, for A and B. */
  exampleFonts?: { headingCatalogId?: string | null; bodyCatalogId?: string | null } | null
  /** ENG-1760 — the example's measured colours: A and B are painted in them. */
  exampleBackgrounds?: string[]
  exampleSolid?: boolean[]
  exampleColours?: { text?: string | null; accent?: string | null } | null
}): PlannedVariation {
  const lookLetter: StyleLetter = input.trend ? 'E' : input.letter
  const axis = styleAxis(lookLetter)
  const lines = guardPreviewCopy(assignPreviewCopy(input.approvedLines, STYLE_PREVIEW_SLIDES), input.approvedLines)
  const mood = acceptLookText(input.modelReply?.mood, input.approvedLines, 80)
    ?? describeLook(lookLetter, input.referenceMood, input.brand.lookInWords).slice(0, 80)
  const name = input.trend?.name ?? acceptLookText(input.modelReply?.name, input.approvedLines, 40) ?? axis.name
  const description = input.trend
    ? `${input.trend.description} In the brand's own look.`.slice(0, 180)
    : acceptLookText(input.modelReply?.description, input.approvedLines, 180)
      ?? describeLook(input.letter, input.referenceMood, input.brand.lookInWords)
  const recipe = input.trend ? letterRecipe('E') : letterRecipe(input.letter)
  // A trend's layout is its format's; otherwise the recipe says whose layout the set keeps.
  const layout = input.trend || recipe.layout === 'example' ? input.layout : (input.brandLayout ?? [])
  const cover = paintColours({
    letter: lookLetter,
    role: 'cover',
    exampleBackgrounds: input.exampleBackgrounds ?? [],
    exampleSolid: input.exampleSolid,
    exampleColours: input.exampleColours,
    brand: input.brand,
  })
  const exampleFonts = recipe.fonts === 'example' ? input.exampleFonts : null
  const spec = brandStyleSpecSchema.parse({
    version: 1,
    safeZoneVersion: 1,
    roles: layout.length > 0 ? zonesFromLayout(layout) : DEFAULT_ZONES,
    palette: { background: cover.background, foreground: cover.text, accent: cover.accent },
    fonts: {
      headingCatalogId: exampleFonts?.headingCatalogId ?? input.brand.headingCatalogId,
      bodyCatalogId: exampleFonts?.bodyCatalogId ?? input.brand.bodyCatalogId,
    },
    mood,
  })
  return { letter: input.letter, name, description, lines, greyReference: axis.greyReference, spec, logoBox: logoBoxFor(input.brand.logoPlacement) }
}

function boxPixels(box: CarouselNormalizedBox): string {
  const { width, height } = carouselPaintSize()
  const x0 = Math.round(box.x * width)
  const y0 = Math.round(box.y * height)
  const x1 = Math.round((box.x + box.width) * width)
  const y1 = Math.round((box.y + box.height) * height)
  return `x ${x0} to ${x1} px and y ${y0} to ${y1} px`
}

/**
 * The painter's instructions for one slide. Approved lines are the only words. The example's
 * sentences are not quoted here, so naming them cannot make the painter copy them.
 */
// ─── The example's colours, worn by the brand ───

export interface PaintColours {
  background: string
  text: string
  accent: string
  /** ENG-1760 — whose colours these are, for the painter's wording. Absent: the brand's. */
  from?: 'example' | 'example_page' | 'brand'
}

function rgbOf(hex: string): [number, number, number] | null {
  const match = /^#?([0-9a-f]{6})$/i.exec(hex.trim())
  if (!match) return null
  const n = parseInt(match[1]!, 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

/** 0 is black, 1 is white (perceived lightness, good enough to sort brand colours). */
export function lightness(hex: string): number {
  const rgb = rgbOf(hex)
  if (!rgb) return 0.5
  return (0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]) / 255
}

function saturation(hex: string): number {
  const rgb = rgbOf(hex)
  if (!rgb) return 0
  const max = Math.max(...rgb)
  const min = Math.min(...rgb)
  return max === 0 ? 0 : (max - min) / max
}

export type BackgroundTone = 'dark' | 'light' | 'strong'

export function toneOf(hex: string): BackgroundTone {
  const value = lightness(hex)
  // A vivid colour reads as a colour even when it is dark by lightness (magenta #b90582 is 0.2).
  const rgb = rgbOf(hex)
  if (rgb && saturation(hex) >= 0.45 && Math.max(...rgb) > 90) return 'strong'
  if (value < 0.22) return 'dark'
  if (value > 0.85 && saturation(hex) < 0.25) return 'light'
  return 'strong'
}

/**
 * The brand colour that plays the part an example colour played: its darkest for a dark page,
 * its lightest for a pale one, its accent (else its most saturated colour) for a strong one.
 */
export function brandColourFor(exampleHex: string, brand: { colours: string[]; palette: { background: string; foreground: string; accent: string } }): string {
  const colours = [...new Set([...brand.colours, brand.palette.background, brand.palette.foreground, brand.palette.accent].filter((hex) => rgbOf(hex)))]
  if (colours.length === 0) return exampleHex
  const byLight = [...colours].sort((a, b) => lightness(a) - lightness(b))
  const tone = toneOf(exampleHex)
  if (tone === 'dark') return byLight[0]!
  if (tone === 'light') return byLight[byLight.length - 1]!
  if (toneOf(brand.palette.accent) === 'strong') return brand.palette.accent
  return [...colours].sort((a, b) => saturation(b) - saturation(a))[0]!
}

/** Whether one colour reads on another (WCAG 3:1, the large-text bar: these are headlines). */
function readsOn(text: string, background: string): boolean {
  const lum = (hex: string) => {
    const rgb = rgbOf(hex)
    if (!rgb) return 0.5
    const lin = (v: number) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4 }
    return 0.2126 * lin(rgb[0]) + 0.7152 * lin(rgb[1]) + 0.0722 * lin(rgb[2])
  }
  const [a, b] = [lum(text), lum(background)].sort((x, y) => y - x)
  return (a! + 0.05) / (b! + 0.05) >= 3
}

/**
 * The colours one slide is painted in, by the set's recipe (`letterRecipe`). A wears the example's
 * own colours (its page, its words' colour, its highlight, or none: a cover in greys stays in one
 * colour); B the example's page with the brand's words and highlight; C the example's colour
 * pattern in brand colours on its cover (a strong cover stays strong); D and E the brand's palette.
 * A page that is a photo has no one colour to wear, and a round planned before ENG-1760 has no
 * measured colours: A and B then take the pattern in brand colours, as before. Without a measured
 * example, every set uses the brand palette.
 */
export function paintColours(input: {
  letter: StyleLetter
  role: 'cover' | 'middle' | 'end'
  exampleBackgrounds: string[]
  /** ENG-1760 — whether each example page is one flat colour (`measureExamplePage`). */
  exampleSolid?: boolean[]
  /** ENG-1760 — the example's words and highlight colours, measured on its cover. */
  exampleColours?: { text?: string | null; accent?: string | null } | null
  brand: { colours: string[]; palette: { background: string; foreground: string; accent: string } }
}): PaintColours {
  const own = { background: input.brand.palette.background, text: input.brand.palette.foreground, accent: input.brand.palette.accent }
  const backgrounds = input.exampleBackgrounds
  const recipe = letterRecipe(input.letter).colours
  if (backgrounds.length === 0 || recipe === 'brand') return own
  const at = input.role === 'cover' ? 0 : input.role === 'end' ? backgrounds.length - 1 : (backgrounds[1] ? 1 : 0)
  const example = backgrounds[at]!
  const ink = (background: string) => (lightness(background) < 0.55 ? '#ffffff' : '#111111')
  const flatPage = input.exampleSolid?.[at] !== false
  if ((recipe === 'example' || recipe === 'mostly_example') && input.exampleColours && flatPage) {
    const measured = input.exampleColours.text
    const exampleText = measured && rgbOf(measured) && readsOn(measured, example) ? measured : ink(example)
    if (recipe === 'example') {
      const accent = input.exampleColours.accent
      return { background: example, text: exampleText, accent: accent && rgbOf(accent) && accent !== example ? accent : exampleText, from: 'example' }
    }
    const text = readsOn(own.text, example) ? own.text : exampleText
    const accent = own.accent !== example && own.accent !== text ? own.accent : text
    return { background: example, text, accent, from: 'example_page' }
  }
  if (recipe === 'half' && input.role !== 'cover') return own
  const background = brandColourFor(example, input.brand)
  const colours = [...new Set([...input.brand.colours, ...Object.values(own)].filter((hex) => rgbOf(hex)))]
  const byLight = [...colours].sort((a, b) => lightness(a) - lightness(b))
  const candidate = lightness(background) < 0.55 ? byLight[byLight.length - 1]! : byLight[0]!
  // An all-dark or all-light kit has no colour that reads on this background: fall back to white or ink.
  const text = Math.abs(lightness(candidate) - lightness(background)) >= 0.4 ? candidate : ink(background)
  const accent = [own.accent, ...colours].find((hex) => hex !== background && hex !== text) ?? own.accent
  return { background, text, accent }
}

/** What the example looks like, in words the painter can follow. Measured, not guessed. */
export function describeExample(input: { backgrounds: string[]; solid: boolean[] }): string {
  if (input.backgrounds.length === 0) return 'the example'
  const word: Record<BackgroundTone, string> = { dark: 'a dark', light: 'a white', strong: 'a strong-colour' }
  const cover = word[toneOf(input.backgrounds[0]!)]
  const inside = input.backgrounds[1] ? word[toneOf(input.backgrounds[1])] : null
  const flat = input.solid.filter(Boolean).length >= Math.ceil(input.solid.length / 2)
  return [
    flat ? 'flat, solid-colour pages with type set straight on the colour' : 'full pictures behind the type',
    `${cover} cover`,
    inside && inside !== cover ? `${inside.replace(/^a /, '')} inside pages` : null,
  ].filter(Boolean).join(', ')
}

/** ENG-1777 — a story without a photo: previews must never look like news pictures that do not exist. */
export const NO_PHOTO_NOTE = 'This story has no photo. Never paint a photo, a realistic scene, a person, a vehicle or any news picture. Where the layout has a picture, use a flat block of one of the colours above.'

export function slidePaintPrompt(input: {
  letter: StyleLetter
  plannedLine: string
  layoutNotes: string[]
  referenceMood: string
  brandLook: string
  palette: { background: string; foreground: string; accent: string }
  /** This slide's colours (`paintColours`). Without them the brand palette is used. */
  colours?: PaintColours
  fonts?: { heading: string; body: string }
  logoBox: CarouselNormalizedBox
  sameSeries: boolean
  greyReference: boolean
  /** ENG-1777 — false when the story has no photo to give: the painter must not invent one. */
  hasPhoto?: boolean
}): string {
  const size = carouselPaintSize()
  const hasPhoto = input.hasPhoto !== false
  const zone = resolveInstagramCarouselSafeZone({ enforcement: 'hard' })
  const look = describeLook(input.letter, input.referenceMood, input.brandLook)
  const notes = input.layoutNotes.filter(Boolean).slice(0, 8).join(' ')
  const colours = input.colours ?? { background: input.palette.background, text: input.palette.foreground, accent: input.palette.accent }
  // ENG-1760 — whose colours the painter is given (A: the example's; B: its page with the brand's words).
  const from = input.colours?.from ?? 'brand'
  const whose = from === 'example' ? "These are the example's own colours" : from === 'example_page' ? "The page is the example's colour; the words and highlight are the brand's" : "These are the brand's colours"
  const exampleColours = from !== 'brand'
  return [
    `Paint one Instagram carousel slide, ${size.width} by ${size.height} pixels, ${size.aspectRatio}. Fill the whole canvas. Do not add a border that would be cropped off.`,
    look,
    `Colours: background ${colours.background}, text ${colours.text}, highlight ${colours.accent}. ${whose}; use no others outside a picture.`,
    input.fonts?.heading ? `Type: headlines in the style of ${input.fonts.heading}${input.fonts.body ? `, other words in the style of ${input.fonts.body}` : ''}.` : '',
    input.greyReference
      ? 'The reference image is greyscale. Its words are replaced by plain bars that show where text sits. Use it for layout only, not for its colours or content. Do not draw bars: put the slide\'s own words where the bars are.'
      : `In the reference, plain bars show where its words sit and its pictures are blurred. Use it for layout and proportions${exampleColours ? ' and its feel' : ' only. Do not copy its colours'}, and do not draw bars: put the slide's own words where the bars are. ${hasPhoto ? "Where its pictures are blurred, place the story's photo there, sharp and in focus. Never blur a photo." : 'Where its pictures are blurred, use a flat block of one of the colours above.'}`,
    input.sameSeries
      ? `Match the cover you are shown. This slide is the same series: same type, same margins, same colour blocks.${hasPhoto ? " Keep the story's photo sharp — never copy a blur." : ''}`
      : 'This is the cover.',
    hasPhoto ? '' : NO_PHOTO_NOTE,
    notes ? `Layout to keep: ${notes}` : '',
    `The only words on the slide are: "${input.plannedLine}". Paint those words exactly. Paint no other words, labels, captions, or calls to action.`,
    formatInstagramSafeZonePrompt(zone),
    `The brand logo is added AFTER you paint, inside ${boxPixels(input.logoBox)} of your ${size.width} x ${size.height} canvas. Leave that rectangle empty: no text, no box, no frame, no outline, no placeholder, no badge. Do not draw any border there. Keep the background there calm so the logo will read.`,
  ].filter(Boolean).join('\n')
}

/**
 * ENG-1545 — turns pinned notes into one change per slide. The words on a slide come from the
 * approved piece and the logo file is laid by code, so the planner says so instead of changing them.
 */
export const REFINE_PLAN_SYSTEM = [
  'You turn an editor\'s notes on one Instagram carousel style set into a change for each slide.',
  'Each note is pinned to one slide and a part of it (logo, headline, body, photo, background, other).',
  'A note changes its own slide. Apply it to other slides only when its words say so ("on every slide", "all slides").',
  'The words on the slides come from the story and cannot change: refuse a note that rewrites, adds or removes words.',
  'The logo file is placed by the brand kit after painting: refuse a note that moves, resizes or recolours the logo, and say "The logo\'s place comes from Brand Setup".',
  'A change is one short instruction for a painter (at most 200 characters), naming only what to change.',
  'Reply as JSON: {"slides":[{"slide":1,"change":"…" or null}],"whatChanged":"one plain sentence, at most 200 characters, on what the new version changes and anything refused"}.',
].join('\n')

export function refinePlanUserPrompt(input: {
  slides: Array<{ label: string; line: string }>
  notes: Array<{ slide: number; zone: string; text: string }>
}): string {
  return [
    'Slides:',
    ...input.slides.map((slide, index) => `${index + 1}. ${slide.label}: "${slide.line}"`),
    'Notes:',
    ...input.notes.map((note) => `- slide ${note.slide}, ${note.zone}: ${note.text}`),
  ].join('\n')
}

/** The planner's reply as one change per slide (null keeps the slide). Throws on an unreadable reply. */
export function parseRefinePlan(raw: string, slideCount: number): { instructions: Array<string | null>; whatChanged: string } {
  const reply = JSON.parse(raw) as { slides?: Array<{ slide?: unknown; change?: unknown }>; whatChanged?: unknown }
  if (!Array.isArray(reply.slides)) throw new Error('the refine plan has no slides')
  const instructions: Array<string | null> = Array.from({ length: slideCount }, () => null)
  for (const item of reply.slides) {
    const index = typeof item.slide === 'number' ? item.slide - 1 : -1
    if (!Number.isInteger(index) || index < 0 || index >= slideCount) continue
    const change = typeof item.change === 'string' ? item.change.replace(/\s+/g, ' ').trim().slice(0, 200) : ''
    instructions[index] = change || null
  }
  const whatChanged = typeof reply.whatChanged === 'string' ? reply.whatChanged.replace(/\s+/g, ' ').trim().slice(0, 200) : ''
  return { instructions, whatChanged: whatChanged || 'Changed what the notes asked.' }
}

/** ENG-1545 — edit one painted slide: the earlier version is the picture, the change is all that moves. */
export function refineSlidePrompt(input: {
  change: string
  plannedLine: string
  logoBox: CarouselNormalizedBox
}): string {
  const size = carouselPaintSize()
  return [
    `Edit the slide you are shown, ${size.width} by ${size.height} pixels. Return the whole slide.`,
    `Change only this: ${input.change}`,
    'Keep everything else exactly as it is: layout, colours, type, photo, margins and every word.',
    // ENG-1732 — a navy page kept a navy accent line "as it was", and it vanished.
    'Every word must still read clearly against what is behind it. If the change puts words on a colour close to their own, give those words a colour that reads.',
    `The only words on the slide are: "${input.plannedLine}". Keep them exactly. Add no other words.`,
    `The blurred rectangle at ${boxPixels(input.logoBox)} is where the brand logo goes after you paint. Leave it empty and calm: no text, no box, no frame.`,
  ].join('\n')
}

/** A slide already stored from an earlier attempt: skip it so a re-run does not pay the vendor twice. */
export function slideAlreadyPainted(slide: { ready: boolean; assetId?: string | null }): boolean {
  return slide.ready === true && Boolean(slide.assetId)
}

export interface StyleWordCheckResult {
  words: StyleSlideCheck['words']
  unplanned: string[]
  misspelled: string[]
  missing: string[]
  repeated: string[]
}

export function wordCheckNeedsRepaint(check: Pick<StyleWordCheckResult, 'words'>): boolean {
  return check.words === 'flagged'
}

/**
 * The note for the one repaint. It names the kind of fault, never the words: a word written into an
 * image prompt is a word the painter may paint. The planned line is already in the prompt.
 */
export function wordCheckRepaintHint(check: Pick<StyleWordCheckResult, 'unplanned' | 'misspelled' | 'missing' | 'repeated'>): string {
  const faults = [
    check.misspelled.length > 0 ? 'misspelled a word' : '',
    check.missing.length > 0 ? 'left out part of the line' : '',
    check.unplanned.length > 0 ? 'added words that are not in the line' : '',
    check.repeated.length > 0 ? 'painted the line twice' : '',
  ].filter(Boolean)
  const what = faults.length > 0 ? faults.join(', ') : 'got the words wrong'
  return `The last paint ${what}. Paint the planned line exactly once, spelled exactly. Invent no words.`
}

/** ENG-1545 — the one repaint of an edited slide whose words still reach into the logo rectangle. */
export function logoAreaRepaintHint(logoBox: CarouselNormalizedBox): string {
  return `The last paint put words inside ${boxPixels(logoBox)}, where the logo goes. Move every word fully out of that rectangle, with a clear gap, and keep it empty. Change nothing else.`
}

/**
 * ENG-1732 — the one repaint of an edited slide whose words no longer read on their new ground. It
 * quotes only lines that are part of the planned line, which the prompt already holds: a fragment
 * the look misread ("HO") written into the prompt is a word the painter may paint.
 */
export function readableRepaintHint(hardToRead: string[], plannedLine: string): string {
  // Whole words only, quoted as the line spells them: "nge blo" is a fragment, not a line.
  const quoted = hardToRead.flatMap((item) => {
    const words = item.trim().split(/\s+/).filter(Boolean)
    if (words.join('').replace(/[^\p{L}\p{N}]/gu, '').length < 3) return []
    const pattern = words.map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s+')
    const found = new RegExp(`(?<![\\p{L}\\p{N}])${pattern}(?![\\p{L}\\p{N}])`, 'iu').exec(plannedLine)
    return found ? [found[0]] : []
  })
  const which = quoted.length > 0 ? `These words: ${quoted.map((item) => `"${item}"`).join(', ')}` : 'Some words'
  return `${which} now blend into the colour behind them. Give only those words a colour that reads clearly on their background, light on a dark ground or dark on a light one. Keep the requested change and everything else.`
}

/** Keep the redraw when it is a pass, or when it was read and names fewer faults. */
export function preferWordCheck(next: StyleWordCheckResult, previous: StyleWordCheckResult): boolean {
  // An unread redraw has no known faults, not zero faults: keep the flagged original and its warning.
  if (next.words === 'unread') return false
  if (next.words === 'pass' && previous.words !== 'pass') return true
  if (next.words !== 'pass' && previous.words === 'pass') return false
  const faults = (check: StyleWordCheckResult) => check.missing.length + check.misspelled.length + check.unplanned.length + check.repeated.length
  return faults(next) < faults(previous)
}

export function checkPlannedBoxes(boxes: CarouselNormalizedBox[], logo: CarouselNormalizedBox): Pick<StyleSlideCheck, 'safeZone' | 'overlaps'> {
  const zone = resolveInstagramCarouselSafeZone({ enforcement: 'hard' })
  const regions = [...boxes, logo]
  const outside = regions.some((box) => {
    const fitted = fitBoxInsideInstagramZone(box, zone)
    return Math.abs(fitted.x - box.x) > 0.002
      || Math.abs(fitted.y - box.y) > 0.002
      || carouselBoxesOverlap(box, zone.counter)
  })
  let overlaps = false
  for (let i = 0; i < regions.length; i += 1) {
    for (let j = i + 1; j < regions.length; j += 1) {
      if (carouselBoxesOverlap(regions[i]!, regions[j]!)) overlaps = true
    }
  }
  return { safeZone: outside ? 'flagged' : 'pass', overlaps: overlaps ? 'flagged' : 'pass' }
}

interface PieceShape {
  id: string
  carousel_copy?: unknown
  hero_image?: unknown
  content?: unknown
  generated_image_urls?: unknown
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null
}

function textOf(value: unknown): string {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : ''
}

function pushLine(lines: string[], value: unknown) {
  const text = textOf(value)
  if (text && text.length <= 220 && !lines.includes(text)) lines.push(text)
}

/** Where a brand's saved photos live, as a render snapshot names them (`brand-kit-assets/<path>`). */
const BRAND_PHOTO_PREFIX = 'brand-kit-assets/'

/**
 * ENG-2511 — the brand's own saved photo a slide's picture was made from, as a path in the brand-kit
 * bucket, read from the piece's render snapshot (painted `content_asset`, or layered `asset`). A
 * painted deck's slide pictures are all generated, so this record is the only place its real photo
 * is kept. A web photo's record names the page it was found on, not a picture: it is not taken.
 */
function brandPhotoOfSlide(slide: Record<string, unknown> | null): string | null {
  const painted = asRecord(slide?.content_asset)
  const layered = asRecord(slide?.asset)
  const asset = painted ?? layered
  const type = painted ? painted.asset_type : layered?.type
  const source = textOf(painted ? painted.source_url : layered?.sourceUrl)
  if (!asset || type !== 'real_photo' || asset.rendered === false) return null
  if (!source.startsWith(BRAND_PHOTO_PREFIX)) return null
  const path = source.slice(BRAND_PHOTO_PREFIX.length)
  return path && !path.includes('..') ? path : null
}

/**
 * Lines and photo URLs taken from a piece that is already approved. Generated pictures are not
 * photos; the brand's saved photo a painted slide was made from is (ENG-2511). Returns null when
 * the piece has no sentence to reuse.
 */
export function approvedPreviewFromPiece(piece: PieceShape): { title: string; lines: string[]; photos: string[] } | null {
  const lines: string[] = []
  const generated = new Set(
    (Array.isArray(piece.generated_image_urls) ? piece.generated_image_urls : []).filter((url): url is string => typeof url === 'string'),
  )
  const photos: string[] = []
  const copy = asRecord(piece.carousel_copy)
  const slides = Array.isArray(copy?.slides) ? copy.slides : []
  for (const slide of slides) {
    const row = asRecord(slide)
    const content = asRecord(row?.content)
    if (content) {
      for (const key of ['headline', 'eyebrow', 'body', 'cta', 'footer']) pushLine(lines, content[key])
    }
    const image = textOf(row?.image_url)
    if (image && !generated.has(image)) photos.push(image)
  }
  pushLine(lines, copy?.story_summary)
  const snapshot = asRecord(asRecord(copy?.render_metadata)?.qa_snapshot)
  for (const slide of Array.isArray(snapshot?.slides) ? snapshot.slides : []) {
    const photo = brandPhotoOfSlide(asRecord(slide))
    if (photo && !photos.includes(photo)) photos.push(photo)
  }
  const content = asRecord(piece.content)
  if (lines.length === 0 && content) {
    pushLine(lines, content.title)
    const body = textOf(content.body ?? content.markdown)
    const sentence = body.match(/^.{1,180}?[.!?]/)?.[0] ?? body.slice(0, 180)
    pushLine(lines, sentence)
  }
  const hero = asRecord(piece.hero_image)
  const heroUrl = textOf(hero?.image_url)
  if (heroUrl && !generated.has(heroUrl) && !photos.includes(heroUrl)) photos.push(heroUrl)
  if (lines.length === 0) return null
  return { title: lines[0]!, lines, photos }
}

/**
 * ENG-1777 — the piece a round previews on: the newest one with a photo the painter can be given,
 * else the newest with a sentence to reuse (rows arrive newest first). Only usable photos are kept.
 */
export function pickPreviewStory(rows: PieceShape[], usable: (photo: string) => boolean = () => true): { contentOutputId: string; title: string; lines: string[]; photos: string[] } | null {
  let fallback: ReturnType<typeof pickPreviewStory> = null
  for (const row of rows) {
    const preview = approvedPreviewFromPiece(row)
    if (!preview) continue
    const story = { contentOutputId: row.id, ...preview, photos: preview.photos.filter(usable) }
    if (story.photos.length > 0) return story
    fallback = fallback ?? story
  }
  return fallback
}

/** How a round splits a shared cost (reading, planning) across the five sets, then adds the set's own. */
export function setSettleCostUsd(input: { sharedUsd: number; setCount: number; ownUsd: number }): number {
  const share = input.setCount > 0 ? input.sharedUsd / input.setCount : 0
  return Math.max(0, share + input.ownUsd)
}
