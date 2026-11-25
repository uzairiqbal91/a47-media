/**
 * ENG-535 U4v — the "70/30" reel's top band, rendered as one 1080×1920 RGBA PNG.
 *
 * This is the T8 split-screen the playbook calls the reach engine (§9, §2.6): the top 62–70% is a
 * DIMMED press still or clip frame carrying the white brand mark and a white serif title-case
 * headline; the bottom 30–38% is left fully transparent so the undimmed clip plays through it when
 * ffmpeg overlays this PNG on the video. No red anywhere — the red band belongs to T3, the produced
 * video cover, and putting one here is the single most common way to draw the wrong reel family.
 *
 * ─── Satori landmines this file is built around (see `overlay-text-layer.tsx`) ───
 *
 *  - VARIABLE FONTS CRASH IT. The serif is a STATIC instance, declared once as
 *    `FRAUNCES_SERIF_FACE` and registered through the shared `ensureCarouselDisplayFonts` — there
 *    is no reel-private face list, and no second registration path to drift.
 *  - IT IS NOT REENTRANT ACROSS DIFFERENT FONT LISTS, so every render in the process shares ONE
 *    cached list. Nothing here builds a per-render list, and nothing may.
 *  - AN UNREGISTERED GLYPH TRIGGERS A NETWORK FETCH mid-render. Anything Fraunces cannot draw
 *    resolves down `OVERLAY_FONT_STACK` to the embedded Montserrat/Noto faces.
 *
 * ─── sharp does not auto-orient ───
 *
 * A press photo straight off a phone carries EXIF orientation 6 and `.resize()` alone lands it
 * sideways in the band. `.rotate()` with no argument applies the EXIF orientation and is called on
 * EVERY externally-supplied image here — the still and the brand mark both.
 *
 * ─── Pure with respect to I/O ───
 *
 * Buffers in, buffer out. This module never fetches, uploads, or reads the database. The returned
 * `layout` is the MEASURED geometry, so a test can assert the band height, the logo's clear space
 * and minimum size, and the 8% safe margin against what was actually painted.
 */
import sharp from 'sharp'
import {
  OVERLAY_FONT_FAMILY,
  renderAbsoluteTextLayer,
  type AbsoluteTextItem,
} from '@/lib/content/overlay-text-layer'
import { carouselFamilyFor } from '@/lib/content/carousel-satori-fonts'
import { FRAUNCES_SERIF_FACE } from '@/lib/content/carousel-font-registry'
import { paragraphLines } from '@/lib/content/rtl-text'
import { measureLineWidth, wrapAndClampLines, wrapTextToWidth } from '@/lib/content/text-metrics'
import { colorContrastRatio, isBrandHex } from '@/lib/brand/brand-color-overrides'
import {
  BRAND_CHARCOAL_HEX,
  DEFAULT_DIM_OPACITY,
  LOGO_CLEAR_SPACE_RATIO,
  MAX_HEADLINE_LINES,
  MAX_HEADLINE_WORDS,
  MIN_HEADLINE_LINES,
  REEL_HEIGHT,
  REEL_WIDTH,
  layoutLogo,
  reelBandHeight,
  reelSafeArea,
  type LayoutBox,
} from './reel-geometry'

export {
  BRAND_CHARCOAL_HEX,
  DEFAULT_DIM_OPACITY,
  DEFAULT_TOP_BAND_RATIO,
  LOGO_CLEAR_SPACE_RATIO,
  MAX_HEADLINE_LINES,
  MAX_HEADLINE_WORDS,
  MAX_TOP_BAND_RATIO,
  MIN_HEADLINE_LINES,
  MIN_LOGO_HEIGHT_PX,
  MIN_TOP_BAND_RATIO,
  REEL_HEIGHT,
  REEL_WIDTH,
  SAFE_MARGIN_RATIO,
  clampTopBandRatio,
  layoutLogo,
  reelBandHeight,
  reelSafeArea,
  type LayoutBox,
} from './reel-geometry'

/**
 * Fraunces measured through Montserrat's advance table, with a safety factor.
 *
 * `text-metrics.ts` measures with Montserrat's `hmtx` advances — the only advance table this repo
 * embeds. Measured on 2026-09-05 across `[A-Za-z0-9 .,'-:?!]`, Fraunces Bold is on average NARROWER
 * than Montserrat Bold (sum ratio 0.93; 0.88 on a realistic headline), so the default direction is
 * safe over-wrapping. Six glyphs are wider — `I` (1.23×), `1`, `T`, `r`, `!`, `K` — and a
 * pathological all-wide string measured 1.09× Montserrat. 1.12 clears that worst case with margin.
 */
export const FRAUNCES_WIDTH_SAFETY = 1.12

/** The reel's ground and type, resolved from the workspace's brand kit or the house palette. */
export interface ReelBrand {
  /** The band ground and the pillarbox. */
  groundHex: string
  /** The headline and credit colour, chosen for contrast against the ground. */
  inkHex: string
  /** Where the ground came from — recorded, so a client can be told which palette shipped. */
  source: 'workspace' | 'house'
}

export const HOUSE_REEL_BRAND: ReelBrand = {
  groundHex: BRAND_CHARCOAL_HEX,
  inkHex: '#FFFFFF',
  source: 'house',
}

export interface ReelStillLayout {
  /** Painted height of the top band, in px. The bottom `REEL_HEIGHT - bandHeight` is transparent. */
  bandHeight: number
  /** The wrapped headline, exactly as painted. */
  headlineLines: string[]
  /** Null when no brand mark was supplied. */
  logoBox: LayoutBox | null
  /** Clear space kept empty on all four sides of the lockup, in px. */
  logoClearSpace: number
  creditBox: LayoutBox
  /** The 8% safe rectangle every painted element is kept inside. */
  safeArea: LayoutBox
  headlineFontSizePx: number
  /** True when the headline was cut — by word count OR by line clamp. */
  headlineTruncated: boolean
  /**
   * How the brand mark was treated.
   *  - `absent`         — none supplied.
   *  - `monotone_white` — recoloured from its own alpha (the Brand Book rule on photography).
   *  - `as_supplied`    — the asset's alpha carries no SHAPE (no channel at all, or opaque
   *    everywhere, which is what a Canva/Figma PNG export on a solid ground looks like). Keeping
   *    only the alpha would paint a solid white rectangle, so the mark is composited unchanged and
   *    this value is the record that the monotone rule could not be applied.
   */
  logoTreatment: 'absent' | 'monotone_white' | 'as_supplied'
  /** The face that actually typeset the headline. */
  headlineFamily: string
  brandSource: ReelBrand['source']
  groundHex: string
  inkHex: string
}

export interface RenderReelStillParams {
  headline: string
  /** The press still or a frame lifted from the clip. Null → the ground colour. */
  backgroundImage: Buffer | null
  /** The workspace brand mark. Null → no lockup is drawn (and `logoBox` is null). */
  brandMark: Buffer | null
  /** On-screen credit, e.g. "Video: @handle". Empty string draws nothing. */
  credit: string
  topBandRatio?: number
  dimOpacity?: number
  /** Resolved brand tokens. Omitted → the house palette. */
  brand?: ReelBrand
}

export interface RenderReelStillResult {
  png: Buffer
  layout: ReelStillLayout
}

/* ────────────────────────────── brand ────────────────────────────── */

/**
 * Choose the ink colour for a ground.
 *
 * White on charcoal is the house look and the playbook's T8 spec, but a workspace ground can be
 * light — a cream or a pale brand colour — and white type on it is the "white logo lost on pale
 * images" defect the audit found. `colorContrastRatio` returns the WCAG ratio (1–21); below 4.5 the
 * ink flips to charcoal, which is the only other colour the Brand Book allows monotone.
 */
export function inkForGround(groundHex: string): string {
  const white = colorContrastRatio('#FFFFFF', groundHex)
  if (white == null) return '#FFFFFF'
  return white >= 4.5 ? '#FFFFFF' : BRAND_CHARCOAL_HEX
}

/**
 * Build the reel's palette from a workspace's stored brand colours.
 *
 * DELIBERATELY narrow. `brand_kits.visual_identity.palette` is `string[]` and `typography` is one
 * free-text sentence ("weights, serif/sans, character") — so a ground colour is recoverable and a
 * font family is NOT. Reading a family out of prose would be a guess dressed as a setting, and the
 * headline face stays the registered house serif until a workspace carries a real font asset.
 *
 * The ground is the DARKEST valid hex in the palette: the band is a dimmed photo behind type, so
 * the darkest brand colour is the one that behaves like charcoal. No valid hex → the house values.
 */
export function resolveReelBrandFromPalette(palette: readonly unknown[] | null | undefined): ReelBrand {
  const hexes = (palette ?? []).filter(
    (value): value is string => typeof value === 'string' && isBrandHex(value),
  )
  if (!hexes.length) return HOUSE_REEL_BRAND
  const darkest = hexes.reduce((best, hex) => (luminanceOf(hex) < luminanceOf(best) ? hex : best))
  return { groundHex: darkest, inkHex: inkForGround(darkest), source: 'workspace' }
}

/** Rough relative luminance, for "which of these is darkest". Not a contrast calculation. */
function luminanceOf(hex: string): number {
  const value = hex.replace('#', '')
  const full = value.length === 3 ? value.split('').map((c) => c + c).join('') : value
  const r = parseInt(full.slice(0, 2), 16)
  const g = parseInt(full.slice(2, 4), 16)
  const b = parseInt(full.slice(4, 6), 16)
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

/* ────────────────────────────── copy ────────────────────────────── */

/** Words that stay lowercase inside a title unless they open or close it. */
const TITLE_CASE_MINOR = new Set([
  'a', 'an', 'and', 'as', 'at', 'but', 'by', 'for', 'from', 'in', 'into', 'nor', 'of', 'off',
  'on', 'or', 'over', 'per', 'the', 'to', 'up', 'via', 'vs', 'with',
])

/**
 * Acronyms restored whenever a word's LETTER STEM matches, whatever case it arrived in.
 *
 * Two failure modes this closes, both measured:
 *  - `UAE'S NEW RULE` → the apostrophe-S made the stem `UAES`, which is not on the list, so the
 *    house acronym became "Uae's". The lookup now strips a possessive/plural tail.
 *  - `5g rollout in the uae` → lowercase input never reached the restore at all, so a headline
 *    written in sentence case shipped "the Uae".
 *
 * Not a general solution and it does not pretend to be: an acronym outside this list, in a headline
 * that gives no case signal, is title-cased.
 */
const HOUSE_ACRONYMS = new Set([
  'uae', 'gcc', 'ksa', 'uk', 'us', 'usa', 'eu', 'un', 'ai', 'vat', 'ceo', 'cfo', 'ipo', 'gdp',
  'adnoc', 'difc', 'adgm', 'cbuae', 'rak', 'dxb', 'auh', 'atm', 'suv', 'gps', 'faq', 'nasa',
  '5g', '4g', 'ev', 'hr', 'it', 'pr', 'gdpr', 'esg',
])

/** The letters-and-digits stem of a word, minus a possessive/plural tail. */
function acronymStem(word: string): string {
  const bare = word.replace(/[^A-Za-z0-9]/g, '').toLowerCase()
  const withoutPossessive = word.toLowerCase().replace(/[^a-z0-9]*s$/, '').replace(/[^a-z0-9]/g, '')
  if (HOUSE_ACRONYMS.has(bare)) return bare
  if (withoutPossessive && HOUSE_ACRONYMS.has(withoutPossessive)) return withoutPossessive
  return bare
}

/** Re-case one word to its house acronym, preserving whatever punctuation it carried. */
function restoreAcronym(word: string, stem: string): string {
  const upper = stem.toUpperCase()
  let index = 0
  return word.replace(/[A-Za-z0-9]/g, (char) => {
    if (index < upper.length && char.toLowerCase() === upper[index].toLowerCase()) {
      return upper[index++]
    }
    // Past the acronym: a possessive/plural tail stays lowercase ("UAE's", not "UAE'S").
    return char.toLowerCase()
  })
}

/**
 * Title Case, the playbook's T8 requirement.
 *
 * Three rules, and which applies depends on what the input's capitals mean:
 *  - a mixed-case headline ("GCC banks and the new rule") — an all-caps word is an acronym, keep it;
 *  - a wholly SHOUTING headline — the capitals carry no information, so normalise everything;
 *  - either way, a word whose stem is a HOUSE ACRONYM is restored to its proper casing, which is
 *    what makes lowercase input ("5g rollout in the uae") come out right too.
 * A word that is already genuinely mixed-case ("iPhone") is never touched.
 */
export function toTitleCase(text: string): string {
  const clean = text.trim().replace(/\s+/g, ' ')
  const words = clean.split(' ')
  const shouting = /[A-Za-z]/.test(clean) && clean === clean.toUpperCase()

  return words
    .map((word, index) => {
      const bare = word.replace(/[^A-Za-z]/g, '')
      const isAcronym = bare.length > 1 && bare === bare.toUpperCase()
      // A capital anywhere but the first letter — "iPhone", "eSIM". "Dubai" has none, and neither
      // does a lone "A", which must fall through and become the minor word "a".
      const isIntercapped = /[A-Z]/.test(bare.slice(1))

      const stem = acronymStem(word)
      if (HOUSE_ACRONYMS.has(stem)) return restoreAcronym(word, stem)

      if (isAcronym && !shouting) return word
      if (isIntercapped && !isAcronym) return word

      const lower = word.toLowerCase()
      const isEdge = index === 0 || index === words.length - 1
      if (!isEdge && TITLE_CASE_MINOR.has(lower.replace(/[^a-z]/g, ''))) return lower
      return lower.replace(/[a-z]/, (c) => c.toUpperCase())
    })
    .join(' ')
}

/** Cut to at most {@link MAX_HEADLINE_WORDS} words, reporting whether anything was dropped. */
export function clampHeadlineWords(headline: string): { text: string; truncated: boolean } {
  const words = headline.trim().replace(/\s+/g, ' ').split(' ').filter(Boolean)
  if (words.length <= MAX_HEADLINE_WORDS) return { text: words.join(' '), truncated: false }
  return { text: words.slice(0, MAX_HEADLINE_WORDS).join(' '), truncated: true }
}

/**
 * Split a headline that fits on one line into two balanced lines. The spec is 2–4 lines: a single
 * wide line reads as a subtitle, not a T8 headline.
 */
export function balanceIntoTwoLines(text: string, fontSize: number, letterSpacing = 0): string[] {
  const words = text.split(' ')
  if (words.length < 2) return [text]
  let best: { lines: string[]; delta: number } | null = null
  for (let cut = 1; cut < words.length; cut++) {
    const a = words.slice(0, cut).join(' ')
    const b = words.slice(cut).join(' ')
    const delta = Math.abs(
      measureLineWidth(a, fontSize, 700, letterSpacing) - measureLineWidth(b, fontSize, 700, letterSpacing),
    )
    if (!best || delta < best.delta) best = { lines: [a, b], delta }
  }
  return best!.lines
}

export interface HeadlineFit {
  lines: string[]
  fontSizePx: number
  /** True when the copy did not fit and an ellipsis was painted. */
  truncated: boolean
}

/**
 * Fit the headline into 2–4 lines inside `maxWidth`, shrinking from `maxFontSize` in 6% steps.
 *
 * When it still will not fit at the floor, the overflow is ELLIPSIZED by `wrapAndClampLines` and
 * reported. The earlier version sliced the extra lines off silently and left `headlineTruncated`
 * false, so a cut headline looked deliberate on the card and in the QA record — a truncation nobody
 * is told about is the one that ships.
 */
export function fitHeadline(
  text: string,
  maxWidth: number,
  options?: { maxFontSize?: number; minFontSize?: number; letterSpacing?: number },
): HeadlineFit {
  const letterSpacing = options?.letterSpacing ?? 0
  const maxFontSize = options?.maxFontSize ?? 92
  const minFontSize = options?.minFontSize ?? 44
  const budget = maxWidth / FRAUNCES_WIDTH_SAFETY

  let fontSize = maxFontSize
  let lines = wrapTextToWidth(text, budget, fontSize, 700, letterSpacing)
  while (lines.length > MAX_HEADLINE_LINES && fontSize > minFontSize) {
    fontSize = Math.max(minFontSize, Math.round(fontSize * 0.94))
    lines = wrapTextToWidth(text, budget, fontSize, 700, letterSpacing)
  }

  let truncated = false
  if (lines.length > MAX_HEADLINE_LINES) {
    const clamped = wrapAndClampLines(text, budget, fontSize, 700, MAX_HEADLINE_LINES, letterSpacing)
    truncated = clamped.join(' ') !== lines.join(' ')
    lines = clamped
  }
  if (lines.length < MIN_HEADLINE_LINES) {
    lines = balanceIntoTwoLines(lines.join(' '), fontSize, letterSpacing)
  }
  return { lines, fontSizePx: fontSize, truncated }
}

/* ────────────────────────────── render ────────────────────────────── */

/**
 * Recolour the lockup to monotone white by keeping only its alpha channel.
 *
 * The Brand Book forbids the two-tone red/charcoal lockup on photography — over a dimmed press
 * still it must be monotone. Two assets cannot be recoloured this way, and BOTH have to be caught:
 * one with no alpha channel at all, and — the common Canva/Figma export — an RGBA PNG whose alpha
 * is 255 everywhere. The second is the dangerous one, because `hasAlpha` is true and the result is a
 * solid white rectangle reported as a correct monotone lockup. So the test is whether the alpha
 * carries SHAPE, read from the channel's own min value.
 */
async function toMonotoneWhite(
  mark: Buffer,
): Promise<{ buffer: Buffer; width: number; height: number; treatment: 'monotone_white' | 'as_supplied' } | null> {
  // `.rotate()` first: EXIF orientation must be applied before anything reads the dimensions.
  const oriented = await sharp(mark).rotate().png().toBuffer()
  const meta = await sharp(oriented).metadata()
  if (!meta.width || !meta.height) return null
  if (!meta.hasAlpha) {
    return { buffer: oriented, width: meta.width, height: meta.height, treatment: 'as_supplied' }
  }

  // `stats()` reports the INPUT image's channels, not the pipeline's — chaining
  // `.extractChannel('alpha')` before it returns the original four channels and channel 0's min,
  // which is the RED minimum. Read the alpha channel from the input's own stats instead.
  const stats = await sharp(oriented).stats()
  const alphaMin = stats.channels[3]?.min ?? 255
  // Fully opaque everywhere = no shape to keep. Recolouring would paint a filled rectangle.
  if (alphaMin > 250) {
    return { buffer: oriented, width: meta.width, height: meta.height, treatment: 'as_supplied' }
  }

  const alpha = await sharp(oriented).ensureAlpha().extractChannel('alpha').toColourspace('b-w').raw().toBuffer()
  const white = await sharp({
    create: { width: meta.width, height: meta.height, channels: 3, background: { r: 255, g: 255, b: 255 } },
  })
    .joinChannel(alpha, { raw: { width: meta.width, height: meta.height, channels: 1 } })
    .png()
    .toBuffer()
  return { buffer: white, width: meta.width, height: meta.height, treatment: 'monotone_white' }
}

/** `#RRGGBB` → sharp's channel object. */
function rgbOf(hex: string): { r: number; g: number; b: number } {
  const value = hex.replace('#', '')
  const full = value.length === 3 ? value.split('').map((c) => c + c).join('') : value
  return {
    r: parseInt(full.slice(0, 2), 16),
    g: parseInt(full.slice(2, 4), 16),
    b: parseInt(full.slice(4, 6), 16),
  }
}

/**
 * Render the 1080×1920 top-band still.
 *
 * Paint order: transparent canvas → still (cover-cropped into the band) → dim → lockup → satori
 * text (headline + credit). The bottom band receives no background and no dim; only the credit
 * line's glyphs are drawn there, so the clip shows through everywhere else — that is the split.
 */
export async function renderReelStill(params: RenderReelStillParams): Promise<RenderReelStillResult> {
  const brand = params.brand ?? HOUSE_REEL_BRAND
  const headlineFamily = carouselFamilyFor('serif')

  const bandHeight = reelBandHeight(params.topBandRatio)
  const dimOpacity = Math.min(0.9, Math.max(0, params.dimOpacity ?? DEFAULT_DIM_OPACITY))
  const safe = reelSafeArea()

  const clamped = clampHeadlineWords(params.headline ?? '')
  const headlineText = toTitleCase(clamped.text)

  const layers: sharp.OverlayOptions[] = []

  // 1. The still, cover-cropped to the band. `.rotate()` applies EXIF orientation — sharp does not
  //    auto-orient, and a phone photo lands sideways without it.
  if (params.backgroundImage) {
    layers.push({
      input: await sharp(params.backgroundImage)
        .rotate()
        .resize(REEL_WIDTH, bandHeight, { fit: 'cover', position: 'centre' })
        .png()
        .toBuffer(),
      left: 0,
      top: 0,
    })
  } else {
    layers.push({
      input: await sharp({
        create: { width: REEL_WIDTH, height: bandHeight, channels: 4, background: { ...rgbOf(brand.groundHex), alpha: 1 } },
      }).png().toBuffer(),
      left: 0,
      top: 0,
    })
  }

  // 2. The dim, over the band only.
  if (dimOpacity > 0) {
    layers.push({
      input: await sharp({
        create: { width: REEL_WIDTH, height: bandHeight, channels: 4, background: { r: 0, g: 0, b: 0, alpha: dimOpacity } },
      }).png().toBuffer(),
      left: 0,
      top: 0,
    })
  }

  // 3. The lockup, monotone where the asset allows it, mid-left, clear space kept empty.
  let logoBox: LayoutBox | null = null
  let logoClearSpace = 0
  let logoTreatment: ReelStillLayout['logoTreatment'] = 'absent'
  if (params.brandMark) {
    const mark = await toMonotoneWhite(params.brandMark)
    if (mark) {
      const placed = layoutLogo(mark.width, mark.height, bandHeight, safe)
      logoBox = placed.box
      logoClearSpace = placed.clearSpace
      logoTreatment = mark.treatment
      layers.push({
        input: await sharp(mark.buffer)
          .resize(placed.box.width, placed.box.height, { fit: 'inside', withoutEnlargement: false })
          .png()
          .toBuffer(),
        left: placed.box.left,
        top: placed.box.top,
      })
    }
  }

  // 4. Type. The headline is bottom-anchored inside the band, kept clear of the lockup; the credit
  //    sits in the lower frame, over the clip, where the playbook puts it — but INSIDE the 8% safe
  //    margin, because the credit is the licence and Instagram's chrome sits over the frame edge.
  const headlineGapBelow = Math.round(REEL_HEIGHT * 0.055)
  const lineHeightRatio = 1.16
  const headlineFloor = bandHeight - headlineGapBelow
  const headlineCeiling = logoBox ? logoBox.top + logoBox.height + logoClearSpace : safe.top
  let fit = fitHeadline(headlineText, safe.width)
  while (
    fit.fontSizePx > 44 &&
    headlineFloor - fit.lines.length * fit.fontSizePx * lineHeightRatio < headlineCeiling
  ) {
    fit = fitHeadline(headlineText, safe.width, { maxFontSize: Math.round(fit.fontSizePx * 0.94) })
  }

  const items: AbsoluteTextItem[] = []
  const blockHeight = fit.lines.length * fit.fontSizePx * lineHeightRatio
  const blockTop = Math.max(headlineCeiling, headlineFloor - blockHeight)
  const bidi = paragraphLines(fit.lines)
  fit.lines.forEach((line, index) => {
    items.push({
      text: line,
      ...bidi[index],
      x: safe.left,
      baseline: Math.round(blockTop + (index + 0.86) * fit.fontSizePx * lineHeightRatio),
      fontSize: fit.fontSizePx,
      fontWeight: 700,
      color: brand.inkHex,
      fontFamily: headlineFamily,
      align: 'left',
    })
  })

  const creditFontSize = 30
  const creditBoxHeight = Math.round(creditFontSize * 1.4)
  const creditBoxTop = REEL_HEIGHT - safe.top - creditBoxHeight
  const creditBox: LayoutBox = {
    left: safe.left,
    top: creditBoxTop,
    width: safe.width,
    height: creditBoxHeight,
  }
  const creditText = (params.credit ?? '').trim()
  if (creditText) {
    items.push({
      text: creditText,
      x: safe.left,
      baseline: creditBoxTop + creditFontSize,
      fontSize: creditFontSize,
      fontWeight: 400,
      color: brand.inkHex,
      // Sans by design: the credit is a label, and Montserrat is the registered sans face.
      fontFamily: OVERLAY_FONT_FAMILY,
      align: 'left',
    })
  }

  const textLayer = await renderAbsoluteTextLayer(REEL_WIDTH, REEL_HEIGHT, items)
  if (textLayer) layers.push({ input: textLayer, left: 0, top: 0 })

  const png = await sharp({
    create: { width: REEL_WIDTH, height: REEL_HEIGHT, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } },
  })
    .composite(layers)
    .png()
    .toBuffer()

  return {
    png,
    layout: {
      bandHeight,
      headlineLines: fit.lines,
      logoBox,
      logoClearSpace,
      creditBox,
      safeArea: safe,
      headlineFontSizePx: fit.fontSizePx,
      headlineTruncated: clamped.truncated || fit.truncated,
      logoTreatment,
      headlineFamily,
      brandSource: brand.source,
      groundHex: brand.groundHex,
      inkHex: brand.inkHex,
    },
  }
}

export { FRAUNCES_SERIF_FACE }
