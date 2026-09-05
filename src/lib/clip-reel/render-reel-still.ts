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
 *  - VARIABLE FONTS CRASH IT. `next/font/google`'s Fraunces (`src/app/fonts.ts`) is variable and
 *    satori's opentype parser throws on the `fvar` table. The face used here is a STATIC instance
 *    built by `scripts/build-fraunces-static.py` and embedded by `scripts/generate-overlay-fonts.ts`.
 *  - IT IS NOT REENTRANT ACROSS DIFFERENT FONT LISTS. Every render in the process must share ONE
 *    cached list, so Fraunces is pushed into the shared cache via `registerOverlayFonts` — there is
 *    no per-render font list here, and there must never be one.
 *  - AN UNREGISTERED GLYPH TRIGGERS A NETWORK FETCH. satori "helpfully" downloads a fallback from
 *    Google Fonts mid-render. Registering Fraunces at BOTH 400 and 700 (one set of bytes) keeps a
 *    bold request local; anything Fraunces cannot draw resolves down `OVERLAY_FONT_STACK` to the
 *    embedded Montserrat/Noto faces, which is why the credit line is sans by design and not by
 *    accident.
 *
 * ─── Pure with respect to I/O ───
 *
 * Buffers in, buffer out. This module never fetches, uploads, or reads the database; `make-clip-reel.ts`
 * does that. The returned `layout` is the measured geometry, so a test can assert the band height,
 * the logo's clear space and minimum size, and the 8% safe margin against what was actually painted
 * rather than against what the code intended.
 */
import sharp from 'sharp'
import { gunzipSync } from 'node:zlib'
import {
  OVERLAY_FONT_FAMILY,
  hasOverlayFont,
  registerOverlayFonts,
  renderAbsoluteTextLayer,
  type AbsoluteTextItem,
} from '@/lib/content/overlay-text-layer'
import { measureLineWidth, wrapTextToWidth } from '@/lib/content/text-metrics'
import { FRAUNCES_700_GZIP_B64 } from '@/lib/content/fonts/fraunces-data'

/** Instagram reel canvas. Fixed — Post for Me and Instagram both want 9:16 at 1080×1920. */
export const REEL_WIDTH = 1080
export const REEL_HEIGHT = 1920

/** The band the playbook allows (§9, T8: "top 62 to 70%"). Anything outside is clamped, not refused. */
export const MIN_TOP_BAND_RATIO = 0.62
export const MAX_TOP_BAND_RATIO = 0.70
export const DEFAULT_TOP_BAND_RATIO = 0.65

/** Review checklist item 6: "Nothing important inside the outer 8% of the frame." Applied per axis. */
export const SAFE_MARGIN_RATIO = 0.08

/** How hard the still is knocked back so white type reads over it. */
export const DEFAULT_DIM_OPACITY = 0.55

/** Charcoal #242424 — the ground when no still or clip frame was supplied. Never red. */
const BRAND_CHARCOAL = { r: 0x24, g: 0x24, b: 0x24 }

/** Headline copy limit (playbook §2.6: "at most eight words"). */
export const MAX_HEADLINE_WORDS = 8
export const MIN_HEADLINE_LINES = 2
export const MAX_HEADLINE_LINES = 4

/** Brand Book minimum for the HORIZONTAL lockup: never below 30px on screen. */
export const MIN_LOGO_HEIGHT_PX = 30

/**
 * Clear space, as a fraction of the lockup's rendered height.
 *
 * The Brand Book states the rule in the mark's own units — "1x on all four sides, where 1x is half
 * the height of the 'M' in 'Media'" — which cannot be measured from a workspace-uploaded PNG here:
 * we have the lockup's bounding box and nothing about its internal geometry. So the rule is carried
 * as a RATIO OF THE LOCKUP HEIGHT, derived by taking the "Media" cap height at half the horizontal
 * lockup's height (the wordmark occupies the lower band of the lockup beside the icon), which makes
 * 1x = 0.5 × 0.5 = 0.25 of the lockup height. It is a stated approximation of the book's rule, not a
 * measurement of the mark — if a future brand-kit asset carries measured cap-height metadata, that
 * measurement should replace this constant rather than sit beside it.
 */
export const LOGO_CLEAR_SPACE_RATIO = 0.25

/**
 * Fraunces measured through Montserrat's advance table, with a safety factor.
 *
 * `text-metrics.ts` measures with Montserrat's `hmtx` advances — the only advance table this repo
 * embeds. Measured on 2026-09-05 across `[A-Za-z0-9 .,'-:?!]`, Fraunces Bold is on average NARROWER
 * than Montserrat Bold (sum ratio 0.93; 0.88 on a realistic headline), so the default direction is
 * safe over-wrapping. Six glyphs are wider — `I` (1.23×), `1`, `T`, `r`, `!`, `K` — and a
 * pathological all-wide string measured 1.09× Montserrat. 1.12 clears that worst case with margin;
 * the cost is wrapping ~12% earlier than strictly necessary on ordinary copy.
 */
export const FRAUNCES_WIDTH_SAFETY = 1.12

export const REEL_HEADLINE_FAMILY = 'Fraunces'

export interface LayoutBox {
  left: number
  top: number
  width: number
  height: number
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
  /** True when the headline was cut to {@link MAX_HEADLINE_WORDS}. */
  headlineTruncated: boolean
  /** How the brand mark was treated. `absent` = none supplied; `monotone_white` = recoloured from
   *  its own alpha (the Brand Book rule on photography); `as_supplied` = the asset carries no alpha
   *  channel, so recolouring it would paint a solid white block — it is composited unchanged and
   *  this value is the record that the monotone rule could not be applied. */
  logoTreatment: 'absent' | 'monotone_white' | 'as_supplied'
}

export interface RenderReelStillParams {
  headline: string
  /** The press still or a frame lifted from the clip. Null → the charcoal ground. */
  backgroundImage: Buffer | null
  /** The workspace brand mark. Null → no lockup is drawn (and `logoBox` is null). */
  brandMark: Buffer | null
  /** On-screen credit, e.g. "Video: @handle". Empty string draws nothing. */
  credit: string
  topBandRatio?: number
  dimOpacity?: number
}

export interface RenderReelStillResult {
  png: Buffer
  layout: ReelStillLayout
}

/* ────────────────────────────── fonts ────────────────────────────── */

function toArrayBuffer(b: Buffer): ArrayBuffer {
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer
}

let frauncesRegistered = false

/**
 * Decode + register the static Fraunces face into the ONE shared overlay font cache. Lazy (a ~22KB
 * gunzip on first render, never at import time) and idempotent. Registered at 400 AND 700 from the
 * same bytes so `overlayWeight`'s snap can never miss and send satori to the network.
 */
export function ensureReelHeadlineFont(): void {
  if (frauncesRegistered) return
  const data = toArrayBuffer(gunzipSync(Buffer.from(FRAUNCES_700_GZIP_B64, 'base64')))
  registerOverlayFonts([
    { name: REEL_HEADLINE_FAMILY, data, weight: 700 },
    { name: REEL_HEADLINE_FAMILY, data, weight: 400 },
  ])
  frauncesRegistered = true
}

/** True once the serif face is in the shared cache — lets a caller report an honest fallback. */
export function hasReelHeadlineFont(): boolean {
  ensureReelHeadlineFont()
  return hasOverlayFont(REEL_HEADLINE_FAMILY)
}

/* ────────────────────────────── pure layout ────────────────────────────── */

/** Words that stay lowercase inside a title unless they open or close it. */
const TITLE_CASE_MINOR = new Set([
  'a', 'an', 'and', 'as', 'at', 'but', 'by', 'for', 'from', 'in', 'into', 'nor', 'of', 'off',
  'on', 'or', 'over', 'per', 'the', 'to', 'up', 'via', 'vs', 'with',
])

/**
 * Acronyms that survive the normalisation of a WHOLLY all-caps headline.
 *
 * In "GCC banks and the new rule" the capitals carry information — one word is shouting and the
 * rest are not, so the shouting word is an acronym and is kept. In "UAE RAISES THE FUEL CAP" they
 * carry none, and lowercasing everything is the only rule available — which turns UAE into "Uae",
 * exactly the cover defect the review checklist's first item exists to catch. This short list is the
 * escape hatch for the beat this product actually covers. It is not a general solution and does not
 * pretend to be: an acronym that is not here, in a headline that is entirely capitals, will be
 * title-cased.
 */
const HOUSE_ACRONYMS = new Set([
  'uae', 'gcc', 'ksa', 'uk', 'us', 'usa', 'eu', 'un', 'ai', 'vat', 'ceo', 'cfo', 'ipo', 'gdp',
  'adnoc', 'difc', 'adgm', 'cbuae', 'rak', 'dxb', 'auh', 'atm', 'suv', 'gps', 'faq',
])

/**
 * Title Case, the playbook's T8 requirement.
 *
 * Two inputs, two rules, and the difference is whether the WHOLE headline is capitals:
 *  - mixed input ("GCC banks and the new rule") — an all-caps word is an acronym; leave it alone.
 *    Re-casing it is how a cover acquires a typo.
 *  - all-caps input ("UAE RAISES THE FUEL CAP") — the capitals mean nothing, so everything is
 *    normalised, and only {@link HOUSE_ACRONYMS} are restored.
 * A word that is already genuinely mixed-case ("iPhone") is never touched under either rule.
 */
export function toTitleCase(text: string): string {
  const clean = text.trim().replace(/\s+/g, ' ')
  const words = clean.split(' ')
  const shouting = /[A-Za-z]/.test(clean) && clean === clean.toUpperCase()

  return words
    .map((word, index) => {
      const bare = word.replace(/[^A-Za-z]/g, '')
      const isAcronym = bare.length > 1 && bare === bare.toUpperCase()
      // A capital anywhere but the first letter — "iPhone", "eSIM". An ordinary "Dubai" has none,
      // and neither does a lone "A", which must fall through and become the minor word "a".
      const isIntercapped = /[A-Z]/.test(bare.slice(1))
      // An acronym inside an otherwise ordinary headline: the capitals are the signal, keep them.
      if (isAcronym && !shouting) return word
      // Genuine mixed case: never re-cased.
      if (isIntercapped && !isAcronym) return word

      const lower = word.toLowerCase()
      if (shouting && HOUSE_ACRONYMS.has(lower.replace(/[^a-z]/g, ''))) return word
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
 * Split a headline that fits on one line into two balanced lines.
 *
 * The spec is 2–4 lines: a single wide line reads as a subtitle, not a T8 headline. Chooses the
 * break that minimises the difference between the two halves' measured widths.
 */
export function balanceIntoTwoLines(
  text: string,
  fontSize: number,
  letterSpacing = 0,
): string[] {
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
}

/**
 * Fit the headline into 2–4 lines inside `maxWidth`, shrinking from `maxFontSize` in 6% steps.
 *
 * Widths are measured through Montserrat's advances and divided by {@link FRAUNCES_WIDTH_SAFETY};
 * see that constant for the measurement behind the number.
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
  // Still over budget at the floor: keep the first MAX lines rather than paint off-frame.
  if (lines.length > MAX_HEADLINE_LINES) lines = lines.slice(0, MAX_HEADLINE_LINES)
  if (lines.length < MIN_HEADLINE_LINES) {
    lines = balanceIntoTwoLines(lines.join(' '), fontSize, letterSpacing)
  }
  return { lines, fontSizePx: fontSize }
}

/** The 8% safe rectangle, per axis. */
export function reelSafeArea(): LayoutBox {
  const insetX = Math.round(REEL_WIDTH * SAFE_MARGIN_RATIO)
  const insetY = Math.round(REEL_HEIGHT * SAFE_MARGIN_RATIO)
  return { left: insetX, top: insetY, width: REEL_WIDTH - insetX * 2, height: REEL_HEIGHT - insetY * 2 }
}

export function clampTopBandRatio(ratio: number | undefined): number {
  const value = Number.isFinite(ratio) ? (ratio as number) : DEFAULT_TOP_BAND_RATIO
  return Math.min(MAX_TOP_BAND_RATIO, Math.max(MIN_TOP_BAND_RATIO, value))
}

/**
 * Size and place the horizontal lockup: left-aligned on the safe margin, vertically centred in the
 * top band ("mid-left"), never below the Brand Book's 30px minimum, never taller than a tenth of
 * the frame.
 */
export function layoutLogo(
  markWidth: number,
  markHeight: number,
  bandHeight: number,
  safe: LayoutBox,
): { box: LayoutBox; clearSpace: number } {
  const targetWidth = Math.min(Math.round(REEL_WIDTH * 0.24), safe.width)
  const aspect = markWidth / markHeight
  let height = Math.round(targetWidth / aspect)
  const maxHeight = Math.round(REEL_HEIGHT * 0.10)
  if (height > maxHeight) height = maxHeight
  if (height < MIN_LOGO_HEIGHT_PX) height = MIN_LOGO_HEIGHT_PX
  const width = Math.min(Math.round(height * aspect), safe.width)
  const clearSpace = Math.max(Math.round(height * LOGO_CLEAR_SPACE_RATIO), 1)
  const top = Math.max(safe.top + clearSpace, Math.round(bandHeight * 0.5 - height / 2))
  return { box: { left: safe.left, top, width, height }, clearSpace }
}

/* ────────────────────────────── render ────────────────────────────── */

/**
 * Recolour the lockup to monotone white by keeping only its alpha channel.
 *
 * The Brand Book forbids the two-tone red/charcoal lockup on photography — over a dimmed press
 * still it must be monotone white. An asset with NO alpha channel (a flat JPEG on white) cannot be
 * recoloured this way: every pixel would become white and the lockup would vanish into a block. In
 * that case the mark is composited unchanged and the caller is told through `logoTreatment`.
 */
async function toMonotoneWhite(
  mark: Buffer,
): Promise<{ buffer: Buffer; width: number; height: number; treatment: 'monotone_white' | 'as_supplied' } | null> {
  const meta = await sharp(mark).metadata()
  if (!meta.width || !meta.height) return null
  if (!meta.hasAlpha) {
    return { buffer: mark, width: meta.width, height: meta.height, treatment: 'as_supplied' }
  }
  const alpha = await sharp(mark).ensureAlpha().extractChannel('alpha').toColourspace('b-w').raw().toBuffer()
  const white = await sharp({
    create: { width: meta.width, height: meta.height, channels: 3, background: { r: 255, g: 255, b: 255 } },
  })
    .joinChannel(alpha, { raw: { width: meta.width, height: meta.height, channels: 1 } })
    .png()
    .toBuffer()
  return { buffer: white, width: meta.width, height: meta.height, treatment: 'monotone_white' }
}

/**
 * Render the 1080×1920 top-band still.
 *
 * Paint order: transparent canvas → still (cover-cropped into the band) → dim → white lockup →
 * satori text (headline + credit). The bottom band receives no background and no dim; only the
 * credit line's glyphs are drawn there, so the clip shows through everywhere else — that is the
 * "70/30" split.
 */
export async function renderReelStill(params: RenderReelStillParams): Promise<RenderReelStillResult> {
  ensureReelHeadlineFont()

  const topBandRatio = clampTopBandRatio(params.topBandRatio)
  const bandHeight = Math.round(REEL_HEIGHT * topBandRatio)
  const dimOpacity = Math.min(0.9, Math.max(0, params.dimOpacity ?? DEFAULT_DIM_OPACITY))
  const safe = reelSafeArea()

  const clamped = clampHeadlineWords(params.headline ?? '')
  const headlineText = toTitleCase(clamped.text)

  const layers: sharp.OverlayOptions[] = []

  // 1. The still, cover-cropped to the band. No image → the charcoal ground (never red).
  if (params.backgroundImage) {
    layers.push({
      input: await sharp(params.backgroundImage)
        .resize(REEL_WIDTH, bandHeight, { fit: 'cover', position: 'centre' })
        .png()
        .toBuffer(),
      left: 0,
      top: 0,
    })
  } else {
    layers.push({
      input: await sharp({
        create: { width: REEL_WIDTH, height: bandHeight, channels: 4, background: { ...BRAND_CHARCOAL, alpha: 1 } },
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

  // 3. The lockup, monotone white, mid-left, with its clear space kept empty.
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
  //    sits in the lower frame, over the clip, where the playbook puts it.
  const headlineGapBelow = Math.round(REEL_HEIGHT * 0.055)
  const lineHeightRatio = 1.16
  const headlineFloor = bandHeight - headlineGapBelow
  const headlineCeiling = logoBox ? logoBox.top + logoBox.height + logoClearSpace : safe.top
  let fit = fitHeadline(headlineText, safe.width)
  // Shrink further if the block cannot clear the lockup's clear space.
  while (
    fit.fontSizePx > 44 &&
    headlineFloor - fit.lines.length * fit.fontSizePx * lineHeightRatio < headlineCeiling
  ) {
    fit = fitHeadline(headlineText, safe.width, { maxFontSize: Math.round(fit.fontSizePx * 0.94) })
  }

  const items: AbsoluteTextItem[] = []
  const blockHeight = fit.lines.length * fit.fontSizePx * lineHeightRatio
  const blockTop = Math.max(headlineCeiling, headlineFloor - blockHeight)
  fit.lines.forEach((line, index) => {
    items.push({
      text: line,
      x: safe.left,
      // `AbsoluteTextItem.baseline` is an SVG-style baseline; the layer converts it to a box top.
      baseline: Math.round(blockTop + (index + 0.86) * fit.fontSizePx * lineHeightRatio),
      fontSize: fit.fontSizePx,
      fontWeight: 700,
      color: '#FFFFFF',
      fontFamily: REEL_HEADLINE_FAMILY,
      align: 'left',
    })
  })

  const creditFontSize = 30
  const creditBoxHeight = Math.round(creditFontSize * 1.4)
  // Bottom-anchored INSIDE the safe area, not against the frame edge. The credit is the licence —
  // checklist item 6's "nothing important inside the outer 8%" is about exactly this kind of
  // element, and Instagram's own UI chrome sits over the bottom of a reel. The box's BOTTOM edge is
  // what must clear the margin, so the baseline is derived from it rather than from the frame.
  const creditBoxTop = REEL_HEIGHT - safe.top - creditBoxHeight
  const creditBaseline = creditBoxTop + creditFontSize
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
      baseline: creditBaseline,
      fontSize: creditFontSize,
      fontWeight: 400,
      color: '#FFFFFF',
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
      headlineTruncated: clamped.truncated,
      logoTreatment,
    },
  }
}
