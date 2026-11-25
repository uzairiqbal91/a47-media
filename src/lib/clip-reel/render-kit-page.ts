/**
 * ENG-1266 (V2) — draw one page of a video style kit (`video-kit.ts`) as a PNG the clip or photo sits
 * UNDER: the background is cut away where the kit's media and still boxes are, so the compositor
 * (V3) lays the footage on a black canvas and this page on top. Scrims, borders, rules, the logo and
 * every text slot are drawn over the footage.
 *
 * Same engines as the reel overlay and the carousel compositor: shapes as an SVG rasterised by sharp,
 * text through the shared satori layer (`renderAbsoluteTextLayer`), so the fonts come from the ONE
 * shared cache (reentrancy rule, `overlay-text-layer.tsx`).
 *
 * Fitting is measured in the face that draws it: the only width tables in the repo are Montserrat's,
 * so each face (bundled or a brand's upload) is calibrated once per process by drawing a sample and
 * measuring its ink, and every width is scaled by that ratio. Text is wrapped at word boundaries and
 * shrunk until it fits; a word is NEVER cut. ENG-1664 — words a page writes that still overflow at
 * their smallest size are cut between words (a body by whole sentences) to what fits, never drawn
 * down over the footage, and named in `warnings`.
 */
import sharp from 'sharp'

import { renderAbsoluteTextLayer, type AbsoluteTextItem } from '@/lib/content/overlay-text-layer'
import { faceWidthScale, paragraphLines } from '@/lib/content/rtl-text'
import { lastWordAt, measureLineWidth } from '@/lib/content/text-metrics'
import { ensureCarouselDisplayFonts } from '@/lib/content/carousel-satori-fonts'
import { haloedLogoLayer } from '@/lib/content/logo-halo'

import { resolveKitColour, VIDEO_CANVAS, type KitBrandColours, type KitPage, type KitTextContent, type KitTextSlot, type VideoFormat } from './video-kit'
import { ensureVideoKitFonts, kitFontFace } from './video-kit-fonts'

/** The words for one page. Text slots whose content has no words here are left empty. */
export interface KitPageText {
  headline?: string
  body?: string
  dek?: string
  kicker?: string
  stat?: string
  cta_title?: string
  cta_body?: string
  /** A phrase inside the headline or end-card title to draw in the slot's highlight colour. */
  highlight?: string
  brandName?: string
  /** 1-based page number and the total, for `number` and `page_count` slots. */
  page?: { index: number; total: number }
  /**
   * ENG-1625 — a line of context drawn UNDER the headline, inside the headline's own space (never
   * anywhere the style did not put words): only when that space has room left for it.
   */
  context?: string
  /** ENG-1852 — a reel template's spots: the brand's @handle, the footage credit, the speaker. */
  handle?: string
  sourceCredit?: string
  speakerName?: string
  speakerRole?: string
}

export interface RenderKitPageParams {
  page: KitPage
  format: VideoFormat
  colours: KitBrandColours
  text: KitPageText
  /** The brand's logo (any size; fitted into the slot). Null leaves the slot empty. */
  logo: Buffer | null
  /** A registered brand heading face; it wins over the kit's family for headlines and end-card titles. */
  brandHeadingFont?: string
  /**
   * ENG-1602 — rows (canvas pixels) where the footage shows its own words (a headline card, a name
   * banner): the headline goes in the tallest part of its box clear of them, or is not drawn when it
   * cannot fit there.
   */
  keepHeadlineOff?: ReadonlyArray<{ top: number; bottom: number }>
}

export interface RenderKitPageResult {
  png: Buffer
  width: number
  height: number
  /** Pixel boxes the footage goes into, for the compositor. */
  mediaBox: PixelBox | null
  stillBox: PixelBox | null
  /** Where the page's words are, so subtitles never cover them (V3). */
  textBoxes: PixelBox[]
  /** Honest notes: a slot drawn smaller than asked, one that overflows, a style the renderer cannot draw. */
  warnings: string[]
  /** ENG-1625 — the context line went on the page (false when there was none, or no room for it). */
  contextDrawn: boolean
  /** ENG-2347 — the shades as drawn: none where a reel's words were left out, shorter behind short words. */
  scrims: KitPage['scrims']
  /** The style's own shades, without those left out: what a clip is framed around. */
  framingScrims: KitPage['scrims']
}

export interface PixelBox { x: number; y: number; width: number; height: number }

const FIT_FLOOR = 0.55
const WRAP_SAFETY = 0.97
const HEX = /^#[0-9a-f]{6}$/i
/** Ascent of a line's box above its baseline, as a share of the size (`overlay-text-layer.tsx`). */
const BASELINE_RATIO = 0.86

export function pixelBox(box: { x: number; y: number; width: number; height: number }, W: number, H: number): PixelBox {
  return { x: Math.round(box.x * W), y: Math.round(box.y * H), width: Math.round(box.width * W), height: Math.round(box.height * H) }
}

/** A kit colour in this brand, as a hex the SVG can hold (an unreadable brand colour falls back). PURE. */
function hexOf(colour: Parameters<typeof resolveKitColour>[0], colours: KitBrandColours, fallback = '#000000'): string {
  const hex = resolveKitColour(colour, colours)
  return HEX.test(hex) ? hex : fallback
}

function roundedRectPath(b: PixelBox, r: number): string {
  if (r <= 0) return `M${b.x} ${b.y}H${b.x + b.width}V${b.y + b.height}H${b.x}Z`
  const rr = Math.min(r, b.width / 2, b.height / 2)
  return `M${b.x + rr} ${b.y}H${b.x + b.width - rr}A${rr} ${rr} 0 0 1 ${b.x + b.width} ${b.y + rr}V${b.y + b.height - rr}`
    + `A${rr} ${rr} 0 0 1 ${b.x + b.width - rr} ${b.y + b.height}H${b.x + rr}A${rr} ${rr} 0 0 1 ${b.x} ${b.y + b.height - rr}`
    + `V${b.y + rr}A${rr} ${rr} 0 0 1 ${b.x + rr} ${b.y}Z`
}

/** The page's ground (whole canvas, no holes): background and streaks. PURE. */
export function kitGroundSvg(page: KitPage, format: VideoFormat, colours: KitBrandColours): string {
  const { width: W, height: H } = VIDEO_CANVAS[format]
  const bg = page.background
  const defs: string[] = []
  let fill = hexOf(bg.colours[0], colours)
  if (bg.kind === 'vertical_gradient' && bg.colours.length > 1) {
    const stops = bg.colours.map((c, i) => `<stop offset="${(i / (bg.colours.length - 1)).toFixed(3)}" stop-color="${hexOf(c, colours)}"/>`).join('')
    defs.push(`<linearGradient id="bg" x1="0" y1="0" x2="0" y2="1">${stops}</linearGradient>`)
    fill = 'url(#bg)'
  }
  const parts = [`<rect x="0" y="0" width="${W}" height="${H}" fill="${fill}"/>`]
  if (bg.kind === 'streaks') {
    // Two soft diagonal light bands over the ground (the Evolving AI page).
    defs.push('<linearGradient id="streak" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#ffffff" stop-opacity="0"/><stop offset="0.5" stop-color="#ffffff" stop-opacity="0.07"/><stop offset="1" stop-color="#ffffff" stop-opacity="0"/></linearGradient>')
    const band = (x: number, w: number) => `<rect x="${x}" y="${-H}" width="${w}" height="${H * 3}" fill="url(#streak)" transform="rotate(28 ${x + w / 2} ${H / 2})"/>`
    parts.push(band(-0.18 * W, 0.39 * W), band(0.7 * W, 0.35 * W))
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><defs>${defs.join('')}</defs>${parts.join('')}</svg>`
}

/** The media and still boxes as opaque shapes, to punch out of the ground ('dest-out'): overlaps stay holes. PURE. */
export function kitHolesSvg(page: KitPage, format: VideoFormat): string | null {
  const { width: W, height: H } = VIDEO_CANVAS[format]
  const holes = [page.media, page.still].filter(Boolean).map((m) => `<path d="${roundedRectPath(pixelBox(m!.box, W, H), m!.radiusPx)}" fill="#000000"/>`)
  return holes.length ? `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">${holes.join('')}</svg>` : null
}

/** A scrim's fade: clear at its light edge, 85% of its opacity just past the middle, full at its dark edge. */
const SCRIM_MID_STOP = 0.55
const SCRIM_MID_SHARE = 0.85

/** How dark one scrim is a share `t` of the way from its light edge to its dark edge. PURE. */
function scrimOpacityAt(opacity: number, t: number): number {
  if (t <= 0) return 0
  if (t >= 1) return opacity
  return t < SCRIM_MID_STOP
    ? (t / SCRIM_MID_STOP) * opacity * SCRIM_MID_SHARE
    : opacity * (SCRIM_MID_SHARE + ((t - SCRIM_MID_STOP) / (1 - SCRIM_MID_STOP)) * (1 - SCRIM_MID_SHARE))
}

/**
 * ENG-1337 — how much the page's scrims cover row `y` of the canvas over `span` (0 = untouched,
 * 1 = hidden). Only scrims across at least half of the span count: a narrow card does not hide a row. PURE.
 */
export function scrimDarknessAt(page: KitPage, format: VideoFormat, y: number, span: { x: number; width: number }): number {
  const { width: W, height: H } = VIDEO_CANVAS[format]
  let through = 1
  for (const scrim of page.scrims) {
    const b = pixelBox(scrim.box, W, H)
    const overlap = Math.min(b.x + b.width, span.x + span.width) - Math.max(b.x, span.x)
    if (b.height <= 0 || overlap < span.width / 2 || y < b.y || y >= b.y + b.height) continue
    const t = scrim.toward === 'bottom' ? (y - b.y) / b.height : (b.y + b.height - y) / b.height
    through *= 1 - scrimOpacityAt(scrim.opacity, t)
  }
  return 1 - through
}

/** The words a page drew, by its text slot: the rows they take. */
export interface DrawnWords { slot: number; top: number; bottom: number }

/** Only a shade at least this dark is fitted to its words: a light one is for the whole foot of the frame. */
const FITTED_SHADE_MIN_OPACITY = 0.8
/** How far into a fitted shade (from its clear edge) its words start: about 60% of its darkness. */
const FITTED_SHADE_WORDS_AT = 0.4
/** The longest a shade runs on past its words once fitted (a share of the page). */
const FITTED_SHADE_RUN_ON = 0.07
const EDGE = 0.01

/**
 * ENG-2347 (Asad, 24 Nov) — a reel's shade belongs to its words. Three of four A47 News reels drew no
 * headline (the clip shows its own), yet kept the shade meant for it, over faces and graphics. A shade
 * whose words are all left out is not drawn (null), nor the fade that runs on from it (ENG-1906); a dark
 * one starts just above its words. A shade behind no text slot (for subtitles or a logo) is kept. One per
 * scrim of the page, in order. PURE.
 */
export function fitScrimsToWords(page: KitPage, format: VideoFormat, drawn: readonly DrawnWords[]): Array<KitPage['scrims'][number] | null> {
  type Scrim = KitPage['scrims'][number]
  if (format !== 'reel' || !page.scrims.length) return [...page.scrims]
  const H = VIDEO_CANVAS[format].height
  const behindSlots = (scrim: Scrim) => page.texts.some((slot) => {
    const overlap = Math.min(scrim.box.y + scrim.box.height, slot.box.y + slot.box.height) - Math.max(scrim.box.y, slot.box.y)
    const across = Math.min(scrim.box.x + scrim.box.width, slot.box.x + slot.box.width) - Math.max(scrim.box.x, slot.box.x)
    return overlap > slot.box.height / 2 && across > 0
  })
  // The words really on it: by the rows they were drawn at, not by their slot's box.
  const wordsOn = (scrim: Scrim) => drawn.filter((d) => {
    const overlap = Math.min((scrim.box.y + scrim.box.height) * H, d.bottom) - Math.max(scrim.box.y * H, d.top)
    return overlap > (d.bottom - d.top) / 2
  })
  const logo = page.logo?.box
  const behindLogo = (scrim: Scrim) => Boolean(logo)
    && logo!.y + logo!.height / 2 > scrim.box.y && logo!.y + logo!.height / 2 < scrim.box.y + scrim.box.height
  const darkEdge = (scrim: Scrim) => scrim.toward === 'bottom' ? scrim.box.y + scrim.box.height : scrim.box.y
  const forWords = page.scrims.map((scrim) => behindSlots(scrim) && !behindLogo(scrim))
  // A coloured word needs the whole shade to read.
  const highlighted = (words: readonly DrawnWords[]) => words.some((d) => Boolean(page.texts[d.slot]?.highlight))
  return page.scrims.map((scrim, i) => {
    if (!forWords[i]) {
      // The fade that runs on from a words' shade, dark edge to dark edge.
      const lead = page.scrims.find((other, k) => k !== i && forWords[k] && other.toward !== scrim.toward && Math.abs(darkEdge(other) - darkEdge(scrim)) < EDGE)
      if (!lead || behindLogo(scrim)) return scrim
      if (!wordsOn(lead).length) return null
      if (scrim.opacity < FITTED_SHADE_MIN_OPACITY || scrim.box.height <= FITTED_SHADE_RUN_ON) return scrim
      const y = scrim.toward === 'top' ? scrim.box.y : scrim.box.y + scrim.box.height - FITTED_SHADE_RUN_ON
      return { ...scrim, box: { ...scrim.box, y, height: FITTED_SHADE_RUN_ON } }
    }
    const words = wordsOn(scrim)
    if (!words.length) return null
    if (scrim.opacity < FITTED_SHADE_MIN_OPACITY || highlighted(words)) return scrim
    const dark = darkEdge(scrim)
    // The line the words start at, seen from the clear edge.
    const near = scrim.toward === 'bottom' ? Math.min(...words.map((d) => d.top)) / H : Math.max(...words.map((d) => d.bottom)) / H
    const clear = (near - FITTED_SHADE_WORDS_AT * dark) / (1 - FITTED_SHADE_WORDS_AT)
    if (scrim.toward === 'bottom') {
      const y = Math.max(scrim.box.y, clear)
      return dark - y > EDGE ? { ...scrim, box: { ...scrim.box, y, height: dark - y } } : scrim
    }
    const foot = Math.min(scrim.box.y + scrim.box.height, clear)
    return foot - dark > EDGE ? { ...scrim, box: { ...scrim.box, height: foot - dark } } : scrim
  })
}

/**
 * What is drawn over the footage: scrims, borders and rules. PURE. ENG-2035 — never a tile or circle
 * behind the logo, whatever the style says (Andre, 10 Nov, every brand): the logo gets a soft halo.
 */
export function kitOverlaySvg(page: KitPage, format: VideoFormat, colours: KitBrandColours): string {
  const { width: W, height: H } = VIDEO_CANVAS[format]
  const defs: string[] = []
  const parts: string[] = []
  page.scrims.forEach((scrim, i) => {
    const b = pixelBox(scrim.box, W, H)
    const [from, to] = scrim.toward === 'bottom' ? ['0', '1'] : ['1', '0']
    const c = hexOf(scrim.colour, colours)
    defs.push(`<linearGradient id="s${i}" x1="0" y1="${from}" x2="0" y2="${to}"><stop offset="0" stop-color="${c}" stop-opacity="0"/><stop offset="${SCRIM_MID_STOP}" stop-color="${c}" stop-opacity="${(scrim.opacity * SCRIM_MID_SHARE).toFixed(3)}"/><stop offset="1" stop-color="${c}" stop-opacity="${scrim.opacity}"/></linearGradient>`)
    parts.push(`<rect x="${b.x}" y="${b.y}" width="${b.width}" height="${b.height}" fill="url(#s${i})"/>`)
  })
  for (const m of [page.media, page.still]) {
    if (!m?.border) continue
    parts.push(`<path d="${roundedRectPath(pixelBox(m.box, W, H), m.radiusPx)}" fill="none" stroke="${hexOf(m.border, colours)}" stroke-width="2"/>`)
  }
  for (const rule of page.rules) {
    const b = pixelBox(rule.box, W, H)
    parts.push(`<rect x="${b.x}" y="${b.y}" width="${b.width}" height="${Math.max(1, b.height)}" fill="${hexOf(rule.colour, colours)}"/>`)
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><defs>${defs.join('')}</defs>${parts.join('')}</svg>`
}

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

/** The words a slot shows, cased and prefixed; '' when the page has none. PURE. */
export function slotWords(slot: KitTextSlot, text: KitPageText): string {
  const from: Record<KitTextContent, string | undefined> = {
    headline: text.headline,
    body: text.body,
    dek: text.dek,
    kicker: text.kicker,
    stat: text.stat,
    number: text.page ? pad2(text.page.index - 1) : undefined,
    page_count: text.page ? `${pad2(text.page.index)} / ${pad2(text.page.total)}` : undefined,
    brand_name: text.brandName,
    cta_title: text.cta_title,
    cta_body: text.cta_body,
    static: slot.text,
    handle: text.handle,
    source_credit: text.sourceCredit,
    speaker_name: text.speakerName,
    speaker_role: text.speakerRole,
  }
  let words = (from[slot.content] ?? '').replace(/\s+/g, ' ').trim()
  if (!words) return ''
  if (slot.content === 'headline' && slot.prefix === 'number_dot' && text.page) words = `${pad2(text.page.index - 1)}. ${words}`
  if (slot.content === 'headline' && slot.prefix === 'dash') words = `– ${words}`
  if (slot.case === 'upper') words = words.toUpperCase()
  if (slot.case === 'lower') words = words.toLowerCase()
  return words
}

// ── Measuring in the face that draws ────────────────────────────────────────────────────────────

const CALIBRATION_TEXT = 'The quick brown fox jumps over the lazy dog, 0123456789 Muse AI'
const CALIBRATION_PX = 100
const faceRatio = new Map<string, number>()

/** Width of the ink in a transparent PNG (alpha above a faint threshold). */
async function inkWidth(png: Buffer): Promise<number> {
  const { data, info } = await sharp(png).ensureAlpha().extractChannel('alpha').raw().toBuffer({ resolveWithObject: true })
  let min = info.width; let max = -1
  for (let y = 0; y < info.height; y++) {
    const row = y * info.width
    for (let x = 0; x < info.width; x++) {
      if (data[row + x] > 24) { if (x < min) min = x; if (x > max) max = x }
    }
  }
  return max >= min ? max - min + 1 : 0
}

/**
 * How much wider (>1) or narrower (<1) a face draws than the Montserrat tables say, measured once per
 * face and weight by drawing a sample. 1 when it cannot be measured (the Montserrat estimate stands).
 */
export async function measuredFaceRatio(face: string | undefined, weight: 400 | 700): Promise<number> {
  const key = `${face ?? ''}|${weight}`
  const known = faceRatio.get(key)
  if (known) return known
  // ENG-1664 review — the faces are registered before any is measured: a face measured in the fallback
  // would keep its wrong width for the whole process (every caller, not only the renderer).
  ensureCarouselDisplayFonts()
  ensureVideoKitFonts()
  let ratio = 1
  try {
    const estimate = measureLineWidth(CALIBRATION_TEXT, CALIBRATION_PX, weight)
    const png = await renderAbsoluteTextLayer(Math.ceil(estimate * 2.2), Math.ceil(CALIBRATION_PX * 1.6), [{
      text: CALIBRATION_TEXT, x: 10, baseline: CALIBRATION_PX * 1.1, fontSize: CALIBRATION_PX, fontWeight: weight, color: '#000000', ...(face ? { fontFamily: face } : {}),
    }])
    const drawn = png ? await inkWidth(png) : 0
    if (drawn > 0 && estimate > 0) ratio = Math.min(2.5, Math.max(0.4, drawn / estimate))
  } catch {
    ratio = 1
  }
  faceRatio.set(key, ratio)
  return ratio
}

/**
 * Greedy word wrap that never cuts a word: a word wider than the line takes a line of its own (and
 * `overflow` says so). Widths are the Montserrat estimate times the face's measured ratio. PURE.
 */
export function wrapWords(words: string, maxWidth: number, size: number, weight: 400 | 700, spacing: number, ratio: number): { lines: string[]; overflow: boolean } {
  const width = (s: string) => measureLineWidth(s, size, weight, spacing) * faceWidthScale(ratio, s)
  const lines: string[] = []
  let overflow = false
  let current = ''
  for (const word of words.split(' ').filter(Boolean)) {
    const candidate = current ? `${current} ${word}` : word
    if (width(candidate) <= maxWidth) { current = candidate; continue }
    if (current) lines.push(current)
    current = word
    if (width(word) > maxWidth) overflow = true
  }
  if (current) lines.push(current)
  return { lines, overflow }
}

interface FittedSlot { lines: string[]; size: number; fitted: boolean }

/** How far a moved headline stays from the footage's own words (canvas pixels). */
const OWN_WORDS_GAP = 12

/**
 * ENG-1602 — a text box kept off rows of the footage's own words: `[box]` when none crosses it, else
 * its stretches clear of them (and a small gap), top to bottom — none when nothing is left. PURE.
 */
export function boxClearOfRows(box: PixelBox, rows: ReadonlyArray<{ top: number; bottom: number }>): PixelBox[] {
  const end = box.y + box.height
  // Only rows that cross the box move it; the gap keeps the words off the rows that do.
  const crossing = rows
    .filter((r) => r.bottom > box.y && r.top < end)
    .map((r) => ({ top: r.top - OWN_WORDS_GAP, bottom: r.bottom + OWN_WORDS_GAP }))
    .sort((a, b) => a.top - b.top)
  if (!crossing.length) return [box]
  const stretches: PixelBox[] = []
  let from = box.y
  for (const r of [...crossing, { top: end, bottom: end }]) {
    const top = Math.ceil(from)
    const height = Math.floor(Math.min(r.top, end)) - top
    if (height > 0) stretches.push({ x: box.x, y: top, width: box.width, height })
    from = Math.max(from, r.bottom)
  }
  return stretches
}

/** ENG-1625 — the context line's size against the headline's, its smallest, lines, line height and gap. */
const CONTEXT_SIZE_SHARE = 0.6
const CONTEXT_MIN_PX = 26
const CONTEXT_MAX_LINES = 2
const CONTEXT_LINE_HEIGHT = 1.22
const CONTEXT_GAP_SHARE = 0.35
/** Below this the line is not readable on a phone: no line. */
const CONTEXT_FLOOR_PX = 18

/**
 * ENG-1625 — the context line under a fitted headline, when the headline's box has room left for it
 * (every word kept, at most two lines; the line's size steps down to {@link CONTEXT_MIN_PX}). Null when
 * it does not fit: the headline is then drawn exactly as without it. PURE.
 */
export function fitContextUnder(words: string, headline: { size: number; blockHeight: number }, box: PixelBox, ratio = 1, spacingEm = 0): { lines: string[]; size: number; gap: number; height: number } | null {
  const clean = words.replace(/\s+/g, ' ').trim()
  if (!clean) return null
  const gap = Math.round(headline.size * CONTEXT_GAP_SHARE)
  // No slack (review): the line must not push the group past the box, or a moved headline's stretch.
  const room = box.height - headline.blockHeight - gap
  // Always smaller than the headline (review: a shrunk 20 px headline must not get a 26 px line under it).
  const largest = Math.min(Math.max(CONTEXT_MIN_PX, Math.round(headline.size * CONTEXT_SIZE_SHARE)), headline.size - 4)
  const smallest = Math.min(CONTEXT_MIN_PX, largest)
  if (largest < CONTEXT_FLOOR_PX) return null
  for (let size = largest; size >= smallest; size -= 2) {
    const { lines, overflow } = wrapWords(clean, box.width * WRAP_SAFETY, size, 400, spacingEm * size, ratio)
    const height = lines.length * size * CONTEXT_LINE_HEIGHT
    if (!overflow && lines.length <= CONTEXT_MAX_LINES && height <= room) return { lines, size, gap, height }
  }
  return null
}

/**
 * ENG-1625 review — whether a line could go under this page's headline at all, measured with the house
 * metrics (a wider brand face can still refuse it when drawn): refused up front, so a reviewer's line that
 * plainly cannot fit never takes the video's approval back or pays for a render. PURE.
 */
export function contextCanFitUnderHeadline(page: KitPage, format: VideoFormat, headline: string, line: string): boolean {
  const { width: W, height: H } = VIDEO_CANVAS[format]
  const text: KitPageText = { headline, context: line }
  if (page.texts.some((s) => (s.content === 'body' || s.content === 'dek') && slotWords(s, text))) return false
  const slot = page.texts.find((s) => s.content === 'headline')
  const words = slot ? slotWords(slot, text) : ''
  if (!slot || !words) return false
  const box = pixelBox(slot.box, W, H)
  const fit = fitSlot(words, slot, box)
  return fit.fitted && fitContextUnder(line, { size: fit.size, blockHeight: fit.lines.length * fit.size * slot.lineHeight }, box, 1, slot.letterSpacingEm) !== null
}

// ── ENG-1664: words cut to their space ──────────────────────────────────────────────────────────

/** Slots whose words the page writes (a static line, a page number or the brand's name is the style's own). */
const WRITTEN_SLOTS: ReadonlySet<KitTextContent> = new Set(['headline', 'body', 'dek', 'kicker', 'stat', 'cta_title', 'cta_body'])
/** Slots of running sentences: cut by whole sentences, never inside one. */
const SENTENCE_SLOTS: ReadonlySet<KitTextContent> = new Set(['body', 'dek', 'cta_body'])
/** Words a cut line never ends on ("…somewhere between Chanel and"). */
const DANGLING_WORDS = new Set(['a', 'an', 'the', 'and', 'or', 'but', 'nor', 'so', 'of', 'to', 'in', 'on', 'at', 'for', 'with', 'by', 'from', 'as', 'into', 'than', 'that', 'which', 'who', 'is', 'are', 'was', 'were', 'be', 'her', 'his', 'its', 'their', 'your', 'my', 'our', 'this', 'these', 'those', 'after', 'before', 'while', 'when', 'if'])

/**
 * Words that flip, soften or attribute a claim (as `onlyCutWords` keeps, reel-copy): a cut that drops
 * one changes what the words assert ("…next season, reports say" → "…next season").
 */
const CLAIM_WORDS = new Set([
  'not', 'no', 'never', 'without', 'nor', 'cannot', 'appears', 'appear', 'apparently', 'allegedly', 'alleged', 'reportedly',
  'may', 'might', 'could', 'seems', 'claims', 'claimed', 'unconfirmed', 'unverified', 'says', 'say', 'said', 'according',
  'reports', 'reported', 'suspected', 'accused', 'denies', 'denied',
])
/** The ones that colour a whole headline, wherever they stand ("…, reports say"; "…, allegedly"). */
const ATTRIBUTION_WORDS = new Set([
  'says', 'say', 'said', 'according', 'reports', 'reported', 'reportedly', 'allegedly', 'alleged', 'claims', 'claimed',
  'appears', 'apparently', 'unconfirmed', 'unverified', 'suspected', 'accused',
])
const bareWord = (w: string) => w.toLowerCase().replace(/’/g, "'").replace(/[^\p{L}\p{N}']/gu, '')
/** A claim word as written ("May" past the first word is the month, never a hedge). */
const claimKey = (w: string, i: number): string | null => {
  const bare = bareWord(w)
  // Exactly "May": an upper-case style's "MAY" stays a hedge.
  if (bare === 'may' && i > 0 && /^\W*May\W*$/.test(w)) return null
  return CLAIM_WORDS.has(bare) || bare.endsWith("n't") ? bare : null
}
/** `words` sit at `from` in the text: only the month test needs where. */
const carriesClaim = (words: readonly string[], from = 1) => words.some((w, i) => claimKey(w, from + i) !== null)
const attributes = (words: readonly string[]) => words.some((w) => ATTRIBUTION_WORDS.has(bareWord(w)))

/**
 * ENG-1664 review — `short` keeps every word of `long` that negates, hedges or attributes its claim, as
 * often as `long` has it ("…, reports say" → "…" is refused; `onlyCutWords` does not count "says"). PURE.
 */
export function keepsClaimWords(short: string, long: string): boolean {
  const count = (text: string) => {
    const seen = new Map<string, number>()
    text.split(/\s+/).filter(Boolean).forEach((w, i) => { const key = claimKey(w, i); if (key) seen.set(key, (seen.get(key) ?? 0) + 1) })
    return seen
  }
  const kept = count(short)
  return [...count(long)].every(([word, n]) => (kept.get(word) ?? 0) >= n)
}
/** A full stop that ends a short form, not a sentence ("Dr. Smith", "the U.S. Senate"). */
const ABBREVIATIONS = new Set(['mr', 'mrs', 'ms', 'dr', 'prof', 'st', 'no', 'vs', 'etc', 'jr', 'sr', 'inc', 'ltd', 'co', 'gen', 'gov', 'sen', 'rep', 'mt', 'fig', 'approx'])

/**
 * The text's sentences, each with its closing punctuation (and any closing quote), as slices of the
 * text: a sentence ends at . ! or ? followed by a space and a capital, a digit or an opening quote, so
 * "3.5%" and "the U.S. hit" are never split. Joined with single spaces they give the text back. PURE.
 */
export function sentencesOf(text: string): string[] {
  const s = text.replace(/\s+/g, ' ').trim()
  const out: string[] = []
  let start = 0
  for (const m of s.matchAll(/[.!?]+["”’)]*(?= ["“‘(]?[\p{Lu}\p{N}])/gu)) {
    const before = s.slice(start, m.index).split(' ').pop() ?? ''
    if (m[0] === '.' && (/^(\p{L}\.)*\p{L}$/u.test(before) || ABBREVIATIONS.has(before.toLowerCase()))) continue
    const end = m.index + m[0].length
    out.push(s.slice(start, end).trim())
    start = end
  }
  if (start < s.length) out.push(s.slice(start).trim())
  return out.filter(Boolean)
}

/** An opening quote with no closing one is taken off (a cut quote is never left hanging open). PURE. */
function balanceQuotes(text: string): string {
  let out = text
  if ((out.match(/"/g) ?? []).length % 2 === 1) {
    const at = out.lastIndexOf('"')
    out = `${out.slice(0, at)}${out.slice(at + 1)}`
  }
  if ((out.match(/“/g) ?? []).length > (out.match(/”/g) ?? []).length) {
    const at = out.lastIndexOf('“')
    out = `${out.slice(0, at)}${out.slice(at + 1)}`
  }
  return out.replace(/\s+/g, ' ').trim()
}

/** A cut line's loose end tidied: no trailing comma or dash, no joining word, no lone opening quote. PURE. */
function tidyCut(words: readonly string[]): string {
  const kept = [...words]
  while (kept.length > 1 && (/^[—–\-·|/]+$/.test(kept[kept.length - 1]) || DANGLING_WORDS.has(bareWord(kept[kept.length - 1])))) kept.pop()
  if (kept.length) kept[kept.length - 1] = kept[kept.length - 1].replace(/[,;:—–\-·|/]+$/, '')
  return balanceQuotes(kept.join(' '))
}

/**
 * ENG-1664 — the longest start of `words` that `fits`, so nothing is drawn past its space:
 *  - sentences (a body): whole sentences only, never one cut inside; '' when not even the first fits;
 *  - otherwise (a headline): cut between words, never inside one, at a clause break (a comma, a dash,
 *    a full stop) when that keeps at least half, with no dangling joining word, and never dropping a
 *    word that negates, hedges or attributes the claim (then ''); '' when no word fits.
 * `skip`: leading words that are not the text's own (a "03." number prefix), never a clause break.
 * PURE.
 */
export function cutToFit(words: string, fits: (candidate: string) => boolean, opts: { sentences?: boolean; skip?: number } = {}): string {
  const text = words.replace(/\s+/g, ' ').trim()
  if (!text || fits(text)) return text
  if (opts.sentences) {
    const sentences = sentencesOf(text)
    for (let n = sentences.length - 1; n >= 1; n--) {
      const candidate = sentences.slice(0, n).join(' ')
      if (fits(candidate)) return candidate
    }
    return ''
  }
  const all = text.split(' ')
  const skip = opts.skip ?? 0
  let count = 0
  for (let n = all.length - 1; n > skip; n--) {
    const candidate = tidyCut(all.slice(0, n))
    if (candidate && fits(candidate)) { count = n; break }
  }
  if (!count) return ''
  const kept = all.slice(0, count)
  // A clause break inside what fits: end there when it keeps at least half. Whole clauses may go (a
  // "not" in a later clause does not flip this one), but never an attribution that colours them all.
  for (let i = kept.length - 1; i >= Math.max(skip, Math.ceil(count / 2) - 1); i--) {
    const breaks = /^[—–]$/.test(all[i + 1] ?? '') || /[,;:.!?]["”’)]*$/.test(kept[i])
    const at = breaks && !attributes(all.slice(i + 1)) ? tidyCut(kept.slice(0, i + 1)) : ''
    if (at && fits(at)) return at
  }
  // Cut inside a clause: never one dropping a negation, hedge or attribution ("did not lie" → "did").
  return carriesClaim(all.slice(count), count) ? '' : tidyCut(kept)
}

/** Ordinary words, to measure how many characters a slot holds. */
const CAPACITY_SAMPLE = 'She came for a dinner with friends and now she cannot find the way out of the mall again, so she asks every person who walks past her for help getting home tonight before the doors close'

/**
 * ENG-1664 — about how many characters of ordinary words the page's first slot of this kind holds at
 * its smallest size, in the face that draws it (what a writer is told to stay under); null when the
 * page has no such slot.
 */
export async function kitSlotCapacity(page: KitPage, format: VideoFormat, content: KitTextContent, brandHeadingFont?: string): Promise<number | null> {
  const slot = page.texts.find((s) => s.content === content)
  if (!slot) return null
  ensureCarouselDisplayFonts()
  ensureVideoKitFonts()
  const { width: W, height: H } = VIDEO_CANVAS[format]
  const box = pixelBox(slot.box, W, H)
  const ratio = await measuredFaceRatio(kitFontFace(slot, brandHeadingFont), slot.weight >= 600 ? 700 : 400)
  const cased = (s: string) => (slot.case === 'upper' ? s.toUpperCase() : slot.case === 'lower' ? s.toLowerCase() : s)
  const sample = `${CAPACITY_SAMPLE} ${CAPACITY_SAMPLE}`.split(' ')
  let held = 0
  for (let n = 1; n <= sample.length; n++) {
    const words = cased(sample.slice(0, n).join(' '))
    if (!fitSlot(words, slot, box, ratio).fitted) break
    held = words.length
  }
  // A little under what the sample held: real words run longer than these.
  return Math.floor(held * 0.9)
}

/** The largest size, from the kit's size down to {@link FIT_FLOOR} of it (inclusive), at which every word fits the box. PURE. */
export function fitSlot(words: string, slot: KitTextSlot, box: PixelBox, ratio = 1): FittedSlot {
  const weight = slot.weight >= 600 ? 700 : 400
  const floor = Math.max(10, Math.floor(slot.sizePx * FIT_FLOOR))
  const sizes: number[] = []
  for (let size = Math.round(slot.sizePx); size > floor; size -= 2) sizes.push(size)
  sizes.push(floor)
  let last: { lines: string[]; size: number } = { lines: [words], size: floor }
  for (const size of sizes) {
    const { lines, overflow } = wrapWords(words, box.width * WRAP_SAFETY, size, weight, slot.letterSpacingEm * size, ratio)
    last = { lines, size }
    if (!overflow && lines.length <= slot.maxLines && lines.length * size * slot.lineHeight <= box.height * 1.04) return { lines, size, fitted: true }
  }
  return { ...last, fitted: false }
}

/**
 * Which words of the text belong to the highlight PHRASE (the whole phrase, in order, wherever it
 * first appears; matched without case or punctuation). Indices into the text's space-split words. PURE.
 */
export function highlightWordIndices(text: string, phrase: string | undefined): Set<number> {
  const norm = (w: string) => w.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
  const words = text.split(' ').map(norm)
  const target = (phrase ?? '').split(/\s+/).map(norm).filter(Boolean)
  const marked = new Set<number>()
  if (!target.length) return marked
  for (let i = 0; i + target.length <= words.length; i++) {
    if (target.every((t, k) => words[i + k] === t)) {
      for (let k = 0; k < target.length; k++) marked.add(i + k)
      break
    }
  }
  return marked
}

/** A line as coloured runs, given the global index of its first word. PURE. */
export function lineRuns(line: string, firstWord: number, marked: ReadonlySet<number>, base: string, accent: string): Array<{ text: string; color: string }> | undefined {
  const words = line.split(' ')
  if (!words.some((_, k) => marked.has(firstWord + k))) return undefined
  const runs: Array<{ text: string; color: string }> = []
  words.forEach((word, k) => {
    const color = marked.has(firstWord + k) ? accent : base
    const text = k < words.length - 1 ? `${word} ` : word
    const last = runs[runs.length - 1]
    if (last && last.color === color) last.text += text
    else runs.push({ text, color })
  })
  return runs
}

export async function renderKitPage(params: RenderKitPageParams): Promise<RenderKitPageResult> {
  const { page, format, colours, text } = params
  const { width: W, height: H } = VIDEO_CANVAS[format]
  const warnings: string[] = []
  ensureCarouselDisplayFonts()
  ensureVideoKitFonts()

  // Ground with the media and still boxes punched out (dest-out: overlapping boxes stay holes).
  const ground = await sharp(Buffer.from(kitGroundSvg(page, format, colours))).png().toBuffer()
  const holes = kitHolesSvg(page, format)
  const layers: sharp.OverlayOptions[] = []
  if (holes) layers.push({ input: Buffer.from(holes), left: 0, top: 0, blend: 'dest-out' })
  // The shades are drawn under the logo and the words, once it is known which words go on the page.
  const overlayAt = layers.length

  if (page.logo && params.logo) {
    const b = pixelBox(page.logo.box, W, H)
    // The size the logo had inside the style's tile or circle (a circle holds a square logo whole only
    // inside its inscribed square), so dropping the shape (ENG-2035) doesn't make the logo jump in size.
    const inset = page.logo.shape === 'none' ? 1 : page.logo.shape === 'circle' ? 0.66 : 0.78
    const fitted = await sharp(params.logo).resize({ width: Math.max(1, Math.round(b.width * inset)), height: Math.max(1, Math.round(b.height * inset)), fit: 'inside' }).png().toBuffer({ resolveWithObject: true })
    const left = b.x + Math.round((b.width - fitted.info.width) / 2)
    const top = b.y + Math.round((b.height - fitted.info.height) / 2)
    layers.push(await haloedLogoLayer(fitted.data, left, top, { width: W, height: H }))
  }

  const items: AbsoluteTextItem[] = []
  const blocks: string[] = []
  const textBoxes: PixelBox[] = []
  const drawnWords: DrawnWords[] = []
  // A style that already shows the body (or a dek) under its headline takes no line: the same words twice (review).
  let contextDrawn = false
  const contextWanted = Boolean(text.context) && !page.texts.some((s) => (s.content === 'body' || s.content === 'dek') && slotWords(s, text))
  for (const [slotIndex, slot] of page.texts.entries()) {
    const words = slotWords(slot, text)
    if (!words) continue
    const label = slot.content.replace('_', ' ')
    const slotBox = pixelBox(slot.box, W, H)
    // ENG-1602 — never over the footage's own headline: kept off its rows, or not drawn at all (as a
    // reel on a clip with its own headline, ENG-1504). Shorter words never grow back onto them.
    const clear = slot.content === 'headline' && params.keepHeadlineOff?.length ? boxClearOfRows(slotBox, params.keepHeadlineOff) : [slotBox]
    const moved = clear[0] !== slotBox
    const face = kitFontFace(slot, params.brandHeadingFont)
    const weight = slot.weight >= 600 ? 700 : 400
    const ratio = await measuredFaceRatio(face, weight)
    // A moved headline goes in the clear stretch nearest the slot's anchor (where its fade is) that holds it.
    const order = !moved ? clear
      : slot.verticalAlign === 'bottom' ? [...clear].reverse()
        : slot.verticalAlign === 'center' ? [...clear].sort((a, b) => b.height - a.height) : clear
    const tried = order.map((b) => ({ box: b, fit: fitSlot(words, slot, b, ratio) }))
    const placed = moved ? tried.find((p) => p.fit.fitted) : tried[0]
    if (!placed) { warnings.push(`The ${label} is not drawn: the clip shows its own words where it would go.`); continue }
    const { box } = placed
    let fit = placed.fit
    // ENG-1664 — words that still overflow at the smallest size are cut to their space, never drawn
    // down over the footage (a body by whole sentences). The warning keeps its "longer than its space" start.
    if (!fit.fitted && WRITTEN_SLOTS.has(slot.content)) {
      // A "03." or "–" the style puts before the headline is never cut to, nor taken for a clause break.
      const prefixed = slot.content === 'headline' && text.headline && words !== slotWords({ ...slot, prefix: 'none' }, text) ? 1 : 0
      const cut = cutToFit(words, (candidate) => fitSlot(candidate, slot, box, ratio).fitted, { sentences: SENTENCE_SLOTS.has(slot.content), skip: prefixed })
      if (!cut) { warnings.push(`The ${label} is longer than its space even at ${fit.size}px; it is not drawn.`); continue }
      warnings.push(`The ${label} is longer than its space even at ${fit.size}px; it was cut to fit: "${cut}".`)
      fit = fitSlot(cut, slot, box, ratio)
    }
    if (slot.italic || slot.skewDeg !== 0) warnings.push(`The ${label}'s ${slot.italic ? 'italic' : 'slant'} is not drawn yet.`)
    textBoxes.push(box)
    if (!fit.fitted) warnings.push(`The ${label} is longer than its space even at ${fit.size}px; it is drawn whole.`)
    else if (fit.size < slot.sizePx) warnings.push(`The ${label} was drawn at ${fit.size}px to fit.`)
    const lineH = fit.size * slot.lineHeight
    const blockH = fit.lines.length * lineH
    // ENG-1625 — the context line rides under the (first) headline, in the same box, when there is room.
    const wantsLine = slot.content === 'headline' && contextWanted && !contextDrawn && fit.fitted
    const contextRatio = wantsLine ? await measuredFaceRatio(face, 400) : 1
    const context = wantsLine ? fitContextUnder(text.context!, { size: fit.size, blockHeight: blockH }, box, contextRatio, slot.letterSpacingEm) : null
    const groupH = blockH + (context ? context.gap + context.height : 0)
    const top = slot.verticalAlign === 'bottom' ? box.y + box.height - groupH : slot.verticalAlign === 'center' ? box.y + (box.height - groupH) / 2 : box.y
    drawnWords.push({ slot: slotIndex, top, bottom: top + groupH })
    const color = hexOf(slot.colour, colours, '#ffffff')
    const accent = slot.highlight ? hexOf(slot.highlight.colour, colours, color) : color
    const spacing = slot.letterSpacingEm * fit.size
    const width = (s: string) => measureLineWidth(s, fit.size, weight, spacing) * faceWidthScale(ratio, s)
    const bidi = paragraphLines(fit.lines)
    const marked = slot.highlight?.style === 'text' && (slot.content === 'headline' || slot.content === 'cta_title')
      ? highlightWordIndices(fit.lines.join(' '), text.highlight)
      : new Set<number>()
    let firstWord = 0
    fit.lines.forEach((line, i) => {
      const baseline = top + i * lineH + (lineH - fit.size) / 2 + BASELINE_RATIO * fit.size
      const anchorX = slot.align === 'left' ? box.x : slot.align === 'center' ? box.x + box.width / 2 : box.x + box.width
      const runs = lineRuns(line, firstWord, marked, color, accent)
      firstWord += line.split(' ').length
      if (slot.highlight?.style === 'block') {
        // The last word sits on a filled block in the highlight colour ("TORCHLIGHT [10]").
        const parts = line.split(' ')
        const tail = parts.pop() ?? ''
        const head = parts.length ? `${parts.join(' ')} ` : ''
        const tailW = width(tail)
        // ENG-2337 — in a right-to-left line the last word is drawn on the left.
        const { tail: tailAt, line: lineW } = lastWordAt(head, tail, bidi[i].bidi, { size: fit.size, weight, spacing, ratio })
        const left = slot.align === 'left' ? box.x : slot.align === 'center' ? anchorX - lineW / 2 : anchorX - lineW
        const pad = fit.size * 0.25
        blocks.push(`<rect x="${(left + tailAt - pad).toFixed(1)}" y="${(baseline - fit.size * BASELINE_RATIO - pad * 0.4).toFixed(1)}" width="${(tailW + pad * 2).toFixed(1)}" height="${(fit.size * 1.05 + pad * 0.6).toFixed(1)}" rx="${(fit.size * 0.15).toFixed(1)}" fill="${accent}"/>`)
      }
      const item: AbsoluteTextItem = {
        text: line,
        ...(runs ? { runs } : {}),
        ...bidi[i],
        x: anchorX,
        baseline,
        fontSize: fit.size,
        fontWeight: weight,
        color,
        letterSpacing: spacing || undefined,
        align: slot.align,
        boxWidth: slot.align === 'left' ? undefined : box.width,
        ...(face ? { fontFamily: face } : {}),
      }
      // A soft shadow under words set over footage.
      if (slot.shadow) items.push({ ...item, runs: undefined, x: anchorX + 2, baseline: baseline + 3, color: 'rgba(0,0,0,0.55)' })
      items.push(item)
    })
    if (context) {
      contextDrawn = true
      const contextLineH = context.size * CONTEXT_LINE_HEIGHT
      const anchorX = slot.align === 'left' ? box.x : slot.align === 'center' ? box.x + box.width / 2 : box.x + box.width
      const contextBidi = paragraphLines(context.lines)
      context.lines.forEach((line, i) => {
        const baseline = top + blockH + context.gap + i * contextLineH + (contextLineH - context.size) / 2 + BASELINE_RATIO * context.size
        // The line keeps its own case (an UPPERCASE style shouts the headline only) and is never highlighted.
        const item: AbsoluteTextItem = {
          text: line, ...contextBidi[i], x: anchorX, baseline, fontSize: context.size, fontWeight: 400, color,
          letterSpacing: slot.letterSpacingEm * context.size || undefined, align: slot.align,
          boxWidth: slot.align === 'left' ? undefined : box.width, ...(face ? { fontFamily: face } : {}),
        }
        if (slot.shadow) items.push({ ...item, x: anchorX + 2, baseline: baseline + 3, color: 'rgba(0,0,0,0.55)' })
        items.push(item)
      })
    }
  }

  if (blocks.length) layers.push({ input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">${blocks.join('')}</svg>`), left: 0, top: 0 })
  const textPng = await renderAbsoluteTextLayer(W, H, items)
  if (textPng) layers.push({ input: textPng, left: 0, top: 0 })
  const fitted = fitScrimsToWords(page, format, drawnWords)
  const scrims = fitted.filter((scrim) => scrim !== null)
  layers.splice(overlayAt, 0, { input: Buffer.from(kitOverlaySvg({ ...page, scrims }, format, colours)), left: 0, top: 0 })
  // One composite pass over the ground.
  const png = await sharp(ground).composite(layers).png().toBuffer()

  return {
    png,
    width: W,
    height: H,
    mediaBox: page.media ? pixelBox(page.media.box, W, H) : null,
    stillBox: page.still ? pixelBox(page.still.box, W, H) : null,
    textBoxes,
    warnings: [...new Set(warnings)],
    contextDrawn,
    scrims,
    framingScrims: page.scrims.filter((_, i) => fitted[i] !== null),
  }
}
