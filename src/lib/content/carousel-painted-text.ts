/**
 * ENG-712 — did the words an image model PAINTED stay on the slide, inside the safe area?
 *
 * The AI whole-slide path has no layout of its own to audit: the model paints the typography, so
 * the only way to know where a word landed is to read it back. This module is the pure half of
 * that check — it takes OCR word boxes and the slide's safe-area contract and answers two
 * questions, in the order the renderer needs them:
 *
 *   1. {@link chooseCarouselCropWindow} — the provider paints a taller canvas than the slide (GPT
 *      Image has no 4:5 and returns 3:4), so some rows must go. Which ones is a choice, and a blind
 *      centre crop chose wrong 15% of the time (52 of 343 slides in the week of 2026-09-10 ended
 *      with a word sliced through). Simulated on the same 361 slides, picking the window from the
 *      word boxes takes that to 1% and lifts fully compliant slides from 57% to 78%, at no model
 *      cost — because the model keeps a margin of its own on its own canvas and does not follow
 *      the pixel numbers it is given (ENG-711, measured: told 54 px or 113 px, it painted 45–56).
 *   2. {@link auditPaintedText} — after the crop, does any word cross the contract's safe area?
 *      That verdict decides whether the painted slide ships or the compositor redraws it.
 *
 * Nothing here touches tesseract, sharp or storage; the renderer feeds it and acts on it.
 */
import {
  carouselBoxesOverlap,
  DEFAULT_CAROUSEL_SAFE_MARGINS,
  type CarouselSafeAreaContract,
  type InstagramCarouselSafeZone,
} from '@/lib/content/carousel-safe-areas'
import type { CarouselOcrWorker } from '@/lib/content/eval/carousel-reference-analysis'

/**
 * What the gate reads of a contract: the boundary and the regions a brand mark may occupy.
 * A `Pick`, so the renderer can hand it {@link paintedTextSafeArea} rather than the full contract.
 */
export type PaintedTextBoundary = Pick<CarouselSafeAreaContract, 'margins' | 'safeArea' | 'protectedRegions'> & {
  /** ENG-1539. Present when the caller resolved a carousel contract. Advisory does not move the floor. */
  instagram?: InstagramCarouselSafeZone
}

/**
 * The boundary painted text is held to: the app's 5% FLOOR, with the contract's protected regions.
 *
 * Not the contract's own margins. Those are the selected reference's COMPOSITION — where that
 * reference put its text block, clamped to 2.5%–15% — and they exist so the compositor lays copy
 * where the reference did. On andre-trungphan they resolve to 15% top, 10.6% bottom, 15% right.
 * Held to that, the first measured production run (2026-09-16 22:20 UTC) failed 10 of 10 painted
 * slides and redrew every one with the template: a painter composes its own slide, and "your text
 * is not where the reference's was" is not "your text is unsafe". The floor is the safety rule;
 * the reference inset is a layout instruction.
 */
export function paintedTextSafeArea(
  contract: Pick<CarouselSafeAreaContract, 'protectedRegions'> & { instagram?: InstagramCarouselSafeZone },
): PaintedTextBoundary {
  const floor = { ...DEFAULT_CAROUSEL_SAFE_MARGINS }
  // Generated sets: the floor is at least the Instagram zone (the 5% floor still wins where it is
  // already stricter, which is the image-slide bottom). Existing sets keep the 5% floor; holding
  // a painter to a reference inset failed every slide the first time it was tried.
  const zone = contract.instagram
  const margins = zone?.enforcement === 'hard'
    ? {
        top: Math.max(floor.top, zone.margins.top),
        right: Math.max(floor.right, zone.margins.right),
        bottom: Math.max(floor.bottom, zone.margins.bottom),
        left: Math.max(floor.left, zone.margins.left),
      }
    : floor
  return {
    margins,
    safeArea: {
      x: margins.left,
      y: margins.top,
      width: Number((1 - margins.left - margins.right).toFixed(6)),
      height: Number((1 - margins.top - margins.bottom).toFixed(6)),
    },
    protectedRegions: contract.protectedRegions,
    ...(zone ? { instagram: zone } : {}),
  }
}

/** A recognised word, in pixels on the image that was measured. */
export interface PaintedWordBox {
  text: string
  confidence: number
  x0: number
  y0: number
  x1: number
  y1: number
}

/** Below this tesseract is mostly reading texture as letters (decorative rules, halftone). */
export const PAINTED_WORD_MIN_CONFIDENCE = 55
/** One glyph is a bullet, a rule end or noise as often as a word; two is a word. */
const PAINTED_WORD_MIN_CHARS = 2
/**
 * OCR boxes hug the ink and wobble by a pixel or two at glyph edges; the compositor's own audit
 * works on layout boxes and needs no such allowance. Small on purpose — 54 px is the rule, and a
 * word 40 px from the edge is still a failure.
 */
export const PAINTED_TEXT_TOLERANCE_PX = 4
/**
 * Closer to the canvas edge than this and a word reads as cut, whether or not a pixel of it is
 * actually gone: at 20 px (1.5%) descenders touch the frame and Instagram's rounded corners bite.
 * Between here and the 5% margin the word is complete and merely tight — the slide keeps its
 * painted look and carries `text_inside_margin` for a reviewer, because the model paints its last
 * line 38–63 px above its own edge on most slides (measured 2026-09-16) and a template for each
 * of those is the painted product gone.
 */
export const PAINTED_TEXT_CUT_PX = 20
/** Enough offenders to explain a verdict; a slide with a whole paragraph past the edge has one cause. */
const MAX_REPORTED_OFFENDERS = 5

export type PaintedTextEdge = 'top' | 'right' | 'bottom' | 'left'

export interface PaintedTextOffender {
  text: string
  edge: PaintedTextEdge
  /** How far past the safe-area boundary the word reaches. */
  overshootPx: number
  /** How far the word's box is from the NEAREST canvas edge; ≤ 0 means part of it is off the slide. */
  edgeGapPx: number
  /** ENG-2387 — at the edge, but not a word (or a cut piece of a word) of the slide's copy: the paint is kept. */
  notCopy?: true
}

export interface PaintedTextVerdict {
  /**
   * `outside_safe_area` — a word is cut or within {@link PAINTED_TEXT_CUT_PX} of the edge: redraw.
   * `inside_margin` — every word is whole and clear of the edge, but one sits inside the 5% margin.
   * `inside_safe_area` — every word inside the boundary.
   */
  status: 'inside_safe_area' | 'inside_margin' | 'outside_safe_area' | 'no_text_detected'
  /** Words that took part in the verdict (brand-mark words are counted separately). */
  wordCount: number
  brandWordCount: number
  /** Distance from the outermost word to each canvas edge, in px; null when no words were read. */
  gapsPx: Record<PaintedTextEdge, number> | null
  offenders: PaintedTextOffender[]
}

export interface CarouselCropWindow {
  /** Rows dropped from the top of the scaled provider image; the rest come off the bottom. */
  offsetPx: number
  /** How many rows the window could slide across (0 when the provider painted 4:5 exactly). */
  rangePx: number
  /** The smaller of the top and bottom margin slacks at this offset, in px; negative = a word past. */
  slackPx: number | null
  /** Where a blind centre crop would have started; recorded so the choice is visible. */
  centrePx: number
  /**
   * ENG-993 — how many rows of the brand mark's band ({@link PAINTED_MARK_DRIFT_PX} around the box
   * the painter was told) this window leaves out; 0 when it keeps the band. Absent with no mark.
   */
  markShortPx?: number
}

/**
 * ENG-993 — how far from the box it was told a painter sets the brand mark, in provider rows. Measured
 * on the 2 Oct staging A47 decks (12 slides, GPT Image at 1080x1440): the painted mark's top sat 14–51 px
 * ABOVE the box the prompt named, and ran ~30 px taller than it. A window that keeps the box alone still
 * slices that mark, so the band kept is the box plus this many rows each way (clamped to the canvas).
 * A mark in the top (bottom) third also keeps every row the prompt promised: at most the centre crop's
 * rows go off that end — the first staging proof painted one ~76 px above a lower box.
 */
export const PAINTED_MARK_DRIFT_PX = 64

/** ENG-993 — a painted brand mark's rows on the provider canvas: where the painter was told to put it. */
export interface PaintedMarkRows {
  y0: number
  y1: number
}

/** Read every usable word out of a `{ blocks: true }` recognition. */
export function collectPaintedWords(
  result: Awaited<ReturnType<CarouselOcrWorker['recognize']>>,
): PaintedWordBox[] {
  const words: PaintedWordBox[] = []
  for (const block of result.data.blocks ?? []) {
    for (const paragraph of block.paragraphs) {
      for (const line of paragraph.lines) {
        for (const word of line.words ?? []) {
          if (word.confidence < PAINTED_WORD_MIN_CONFIDENCE) continue
          if (word.text.replace(/[^\p{L}\p{N}]/gu, '').length < PAINTED_WORD_MIN_CHARS) continue
          const { x0, y0, x1, y1 } = word.bbox
          if (!(x1 > x0 && y1 > y0)) continue
          words.push({ text: word.text, confidence: word.confidence, x0, y0, x1, y1 })
        }
      }
    }
  }
  return words
}

/**
 * Words the contract lets past the margin: the brand mark. "Decorative rules, pills, underlines,
 * gradients and the brand mark may extend past the text safe area. Text may not." A word is a
 * brand word when it sits inside the contract's logo region, or when it IS the brand name — the
 * model does not always put the mark where the reference had it.
 */
function isBrandWord(
  word: PaintedWordBox,
  params: { canvas: { width: number; height: number }; contract: PaintedTextBoundary; brandTokens: Set<string> },
): boolean {
  if (params.brandTokens.has(normalizeToken(word.text))) return true
  const cx = (word.x0 + word.x1) / 2 / params.canvas.width
  const cy = (word.y0 + word.y1) / 2 / params.canvas.height
  return params.contract.protectedRegions.some((region) =>
    region.kind === 'logo'
    && cx >= region.box.x && cx <= region.box.x + region.box.width
    && cy >= region.box.y && cy <= region.box.y + region.box.height,
  )
}

function normalizeToken(value: string): string {
  return value.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
}

/** ENG-2133 — letters that hang below the baseline, and marks that do: a word holding one is taller than its capitals. */
const DESCENDS = /[gjpqyQJ,;()[\]{}]/u
/** ENG-2133 — a letter as tall as a capital: a word of lowercase letters with none of these is only x-height tall. */
const CAP_TALL = /[\p{Lu}\p{N}bdfhklt]/u

/**
 * ENG-2133 (A47 News, prod: painted slides set much smaller than their siblings) — the median capital
 * height, in slide px, of a painted slide's HEADLINE as OCR read it: words of the headline that are not
 * also in the rest of the copy, with no descender (so the box is the capitals' height, not more) and with a
 * capital, digit or ascender (so it is not the x-height). Null with fewer than two such words: no measure.
 * PURE.
 */
export function paintedHeadlineCapHeightPx(
  words: readonly PaintedWordBox[],
  copy: { headline: string; other: string },
): number | null {
  const tokens = (text: string) => new Set(text.split(/\s+/).map(normalizeToken).filter(Boolean))
  const headline = tokens(copy.headline)
  const other = tokens(copy.other)
  const heights = words
    .filter((word) => {
      const token = normalizeToken(word.text)
      return token.length > 0 && headline.has(token) && !other.has(token) && !DESCENDS.test(word.text) && CAP_TALL.test(word.text)
    })
    .map((word) => word.y1 - word.y0)
    .filter((height) => height > 0)
  return heights.length < 2 ? null : medianOf(heights)
}

/**
 * ENG-2208 — where a painted slide's copy block starts: the top and the left edge (slide px) of the copy's
 * words OCR read. A word counts only as part of a run of the copy: it and the word OCR read next to it (in
 * reading order) are next to each other in `copy` too. A copy word standing alone — the photo's own lettering
 * ("THE BANK" on a sign), a stray token — is left out. Null with no such run. What a template slide's copy
 * block is compared with. PURE.
 */
export function paintedCopyBlockEdgesPx(words: readonly PaintedWordBox[], copy: string): { top: number; left: number } | null {
  const tokens = copy.split(/\s+/).map(normalizeToken).filter(Boolean)
  const pairs = new Set(tokens.slice(1).map((token, index) => `${tokens[index]} ${token}`))
  const read = words.map((word) => normalizeToken(word.text))
  const inRun = (index: number) => (index > 0 && pairs.has(`${read[index - 1]} ${read[index]}`))
    || (index + 1 < read.length && pairs.has(`${read[index]} ${read[index + 1]}`))
  const copyWords = words.filter((_, index) => read[index] && inRun(index))
  if (copyWords.length < 2) return null
  return { top: Math.round(Math.min(...copyWords.map((word) => word.y0))), left: Math.round(Math.min(...copyWords.map((word) => word.x0))) }
}

/** The median of some numbers; null for none. PURE. */
export function medianOf(values: readonly number[]): number | null {
  if (values.length === 0) return null
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

export function brandTokensFor(brandName: string | undefined): Set<string> {
  const tokens = new Set<string>()
  for (const part of (brandName ?? '').split(/\s+/)) {
    const token = normalizeToken(part)
    if (token.length >= PAINTED_WORD_MIN_CHARS) tokens.add(token)
  }
  const whole = normalizeToken(brandName ?? '')
  if (whole.length >= PAINTED_WORD_MIN_CHARS) tokens.add(whole)
  return tokens
}

/**
 * Pick the rows to keep. `words` are measured on the scaled provider image (`provider`), of which a
 * `target`-sized window will be kept. The window that leaves the text the most room on BOTH ends —
 * the larger of the minimum top-slack and bottom-slack against the contract's margins — wins; a tie
 * goes to the window nearest the centre, so a slide with no text at all crops exactly as before.
 *
 * Brand words only have to stay VISIBLE (they may sit in the margin), so a window that would slice
 * the mark is ranked below every window that keeps it whole.
 *
 * ENG-993 — the painted LOGO is rarely read as words (a stylised mark: `brand_words: 0` on every one
 * of the 7 sliced staging slides of 2 Oct), so the box the painter was told to put it in comes as
 * `marks`. The prompt promised the painter only `cropPx` rows go off its top; a deck whose copy sits
 * low took all 90 from the top and sliced the mark. The ranking is now, in order:
 *   1. an OCR-read brand word sliced (as before);
 *   2. a word left within {@link PAINTED_TEXT_CUT_PX} of the top or bottom edge — that slide goes to the
 *      template, a bigger loss than a tight mark, so a mark never pushes copy over the cut line;
 *   3. the mark's band ({@link PAINTED_MARK_DRIFT_PX}) left out — the fewer rows of it lost, the better;
 *   4. the text's room, as before, then the window nearest the centre — a mark whose band is kept
 *      moves nothing.
 * Without marks, 2 never decides anything the old slack ranking did not already decide (the top and
 * bottom margins are equal, so the window with the most slack is the one furthest from the cut line).
 */
export function chooseCarouselCropWindow(params: {
  words: PaintedWordBox[]
  provider: { width: number; height: number }
  target: { width: number; height: number }
  contract: PaintedTextBoundary
  brandTokens?: Set<string>
  /** ENG-993 — the painted logo's rows on the provider canvas, where the prompt told the painter. */
  marks?: PaintedMarkRows[]
}): CarouselCropWindow {
  const rangePx = Math.max(0, params.provider.height - params.target.height)
  const centrePx = Math.round(rangePx / 2)
  // No words read: the centre crop, as before, mark or not — a window moved for the mark could cut
  // copy the OCR missed (a stylised or low-contrast line), and nothing would say so.
  if (rangePx === 0 || params.words.length === 0) {
    return { offsetPx: centrePx, rangePx, slackPx: null, centrePx }
  }
  // ENG-993 fix-up (staging deck 249a549c slide 5) — a mark asked for in the top third can be painted
  // far above its box (there: at row ~78 for a box starting at row 154 or lower), so its band also
  // keeps every row the prompt promised stays (all but the top `centrePx`); the bottom third likewise.
  const third = params.provider.height / 3
  const bands = (params.marks ?? []).map((mark) => {
    const middle = (mark.y0 + mark.y1) / 2
    const top = mark.y0 - PAINTED_MARK_DRIFT_PX
    const bottom = mark.y1 + PAINTED_MARK_DRIFT_PX
    return {
      top: Math.max(0, middle < third ? Math.min(top, centrePx) : top),
      bottom: Math.min(params.provider.height, middle > 2 * third ? Math.max(bottom, params.provider.height - centrePx) : bottom),
    }
  })
  const brandTokens = params.brandTokens ?? new Set<string>()
  const marginTopPx = params.contract.margins.top * params.target.height
  const marginBottomPx = params.contract.margins.bottom * params.target.height

  let best: { offsetPx: number; score: number; slackPx: number; markShortPx: number } | null = null
  for (let offsetPx = 0; offsetPx <= rangePx; offsetPx += 1) {
    let slack = Number.POSITIVE_INFINITY
    let brandCut = false
    let textCut = false
    for (const word of params.words) {
      const top = word.y0 - offsetPx
      const bottom = offsetPx + params.target.height - word.y1
      // Brand-word membership is judged where the word would LAND in this window.
      const shifted = { ...word, y0: top, y1: word.y1 - offsetPx }
      if (isBrandWord(shifted, { canvas: params.target, contract: params.contract, brandTokens })) {
        if (top < 0 || bottom < 0) brandCut = true
        continue
      }
      if (top < PAINTED_TEXT_CUT_PX || bottom < PAINTED_TEXT_CUT_PX) textCut = true
      slack = Math.min(slack, top - marginTopPx, bottom - marginBottomPx)
    }
    let markShortPx = 0
    for (const band of bands) {
      markShortPx += Math.max(0, offsetPx - band.top) + Math.max(0, band.bottom - (offsetPx + params.target.height))
    }
    const slackPx = Number.isFinite(slack) ? slack : 0
    // Tiers (see the doc above), then the text's room; nearer the centre breaks ties.
    const score = (brandCut ? -100_000_000 : 0)
      + (textCut ? -1_000_000 : 0)
      + (markShortPx > 0 ? -10_000 - markShortPx * 10 : 0)
      + slackPx
      - Math.abs(offsetPx - centrePx) / 1_000
    if (!best || score > best.score) {
      best = { offsetPx, score, slackPx, markShortPx }
    }
  }
  return {
    offsetPx: best?.offsetPx ?? centrePx,
    rangePx,
    slackPx: best ? Math.round(best.slackPx) : null,
    centrePx,
    ...(bands.length > 0 ? { markShortPx: best?.markShortPx ?? 0 } : {}),
  }
}

/**
 * ENG-847 — the painted words a stamped logo must not cover, as normalized boxes on the delivered
 * slide: every word the OCR kept that is on the canvas, except the brand's own name (a stamp over
 * a painted brand name covers nothing the reader needs). Unlike the safe-area verdict, a word
 * inside the logo's corner counts: that is exactly the word the stamp would hide.
 */
export function paintedTextBoxes(params: {
  words: PaintedWordBox[]
  canvas: { width: number; height: number }
  brandTokens?: Set<string>
}): Array<{ x: number; y: number; width: number; height: number }> {
  const brandTokens = params.brandTokens ?? new Set<string>()
  const { width, height } = params.canvas
  return params.words.flatMap((word) => {
    if (brandTokens.has(normalizeToken(word.text))) return []
    const x0 = Math.max(0, word.x0)
    const y0 = Math.max(0, word.y0)
    const x1 = Math.min(width, word.x1)
    const y1 = Math.min(height, word.y1)
    if (!(x1 > x0 && y1 > y0)) return []
    return [{ x: x0 / width, y: y0 / height, width: (x1 - x0) / width, height: (y1 - y0) / height }]
  })
}

/**
 * ENG-889 — the words a painter fills a label with when the copy gave it nothing: the Archive
 * Editorial set's eyebrow pill came back reading "HEADLINE". None may ever ship.
 */
export const PAINTED_PLACEHOLDER_WORDS = [
  'headline', 'subheadline', 'title', 'subtitle', 'eyebrow', 'category', 'label', 'caption',
  'placeholder', 'lorem', 'ipsum', 'text here', 'your text',
] as const

/**
 * ENG-889 — the placeholder words painted on a slide (read by the ENG-712 OCR pass, in reading
 * order) that neither the slide's own copy nor the brand's own text contains. The backstop behind
 * the vision word check: a deterministic list, so "HEADLINE" on a pill fails the slide even when
 * the judge let it pass — but "Headline Media" painting its own name, or "The Label" its own, does not.
 */
export function placeholderWordsIn(paintedWords: string[], copyLines: string[], brandTokens: Set<string> = new Set()): string[] {
  const tokens = paintedWords.map((word) => normalizeToken(word)).filter(Boolean)
  const painted = ` ${tokens.join(' ')} `
  const copy = ` ${copyLines.join(' ').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ')} `
  return PAINTED_PLACEHOLDER_WORDS.filter((placeholder) => painted.includes(` ${placeholder} `)
    && !copy.includes(` ${placeholder} `)
    && !placeholder.split(' ').every((word) => brandTokens.has(word)))
}

/**
 * ENG-889 — the brand's own words a painted slide may carry, as comparison tokens: each word of its
 * name and the whole name run together ({@link brandTokensFor} — so "@a47media" is "A47 Media"'s
 * handle), and each word the workspace logo's wordmark reads. Never unexpected, never a placeholder.
 */
export function brandTextTokens(params: { brandName?: string; logoWords?: string[] }): Set<string> {
  const tokens = brandTokensFor(params.brandName)
  for (const word of params.logoWords ?? []) {
    const token = normalizeToken(word)
    if (token.length >= PAINTED_WORD_MIN_CHARS) tokens.add(token)
  }
  return tokens
}

/** ENG-889 — the brand text the word judge is told it may see: the name and its handle. */
export function brandJudgeAllowedText(brandName: string | undefined): string[] {
  const name = brandName?.trim() ?? ''
  const handle = normalizeToken(name)
  return [name, handle.length >= PAINTED_WORD_MIN_CHARS ? `@${handle}` : ''].filter(Boolean)
}

/**
 * ENG-889 — is this painted string the brand's own text: every word of it one of the brand's
 * tokens ({@link brandTextTokens})? Word by word, never a substring: "The Label"'s "the" does not
 * make "THE WALL STREET JOURNAL" brand text.
 */
export function isBrandText(text: string, brandTokens: Set<string>): boolean {
  const words = text.split(/\s+/).map(normalizeToken).filter(Boolean)
  return words.length > 0 && words.every((word) => brandTokens.has(word))
}

/** A run of digits, with thousands commas and one decimal part: "5,785", "347.10", "2026". */
const NUMBER_PATTERN = /\d[\d,]*(?:\.\d+)?/g

/**
 * ENG-996 — the numbers in a text, as comparable values: commas dropped, an integer's leading zeros
 * and a decimal part's trailing zeros dropped ("Dh5,785.00" and "Dh5,785" are both 5785; "347.10" is
 * 347.1; "01" is 1).
 */
export function numberValuesIn(text: string): string[] {
  return (text.match(NUMBER_PATTERN) ?? []).map((raw) => {
    const value = raw.replace(/,/g, '').replace(/^0+(?=\d)/, '')
    return value.includes('.') ? value.replace(/\.?0+$/, '') || '0' : value
  })
}

/** The digits of a figure's consecutive separator groups, joined: "7,289.10" → 728910, 7289, 28910, 7, 289, 10 … */
function groupRunsOf(figure: string): string[] {
  const groups = figure.split(/[,.]/).filter(Boolean)
  const runs: string[] = []
  for (let start = 0; start < groups.length; start += 1) {
    for (let end = start + 1; end <= groups.length; end += 1) runs.push(groups.slice(start, end).join(''))
  }
  return runs
}

/** Every digit of a text in order: "Dh7.289.10" (a comma OCR read as a point) and "Dh7,289.10" agree. */
function digitsOf(text: string): string {
  return text.replace(/\D/g, '')
}

/**
 * The words of a text with its numbers taken out, as comparison tokens. Single letters are dropped:
 * "20g" leaves nothing, and "News's" leaves "news", so a stray "s" or "a" is never a copy word.
 */
function letterWordsIn(text: string): string[] {
  return text.replace(NUMBER_PATTERN, ' ').toLowerCase().split(/[^\p{L}]+/u).filter((word) => word.length >= 2)
}

/** The slide copy's words (line by line, in order) and numbers, to hold painted text against. */
export interface PaintedCopyVocabulary {
  lines: string[][]
  numbers: Set<string>
  /** Each copy figure's digits, and each run of its comma / point groups ("1,157" → 1157, 1, 157). */
  digitRuns: Set<string>
}

export function paintedCopyVocabulary(copyLines: string[]): PaintedCopyVocabulary {
  const numbers = copyLines.flatMap((line) => line.match(NUMBER_PATTERN) ?? [])
  return {
    lines: copyLines.map(letterWordsIn),
    numbers: new Set(numberValuesIn(copyLines.join(' '))),
    digitRuns: new Set(numbers.flatMap(groupRunsOf)),
  }
}

/** The same word, or its singular / plural. */
function sameWord(a: string, b: string): boolean {
  return a === b || `${a}s` === b || a === `${b}s`
}

/** Do these words appear, in this order and side by side, in one line of the copy? */
function isCopyRun(words: string[], vocabulary: PaintedCopyVocabulary): boolean {
  return vocabulary.lines.some((line) => {
    for (let start = 0; start + words.length <= line.length; start += 1) {
      if (words.every((word, index) => sameWord(word, line[start + index]))) return true
    }
    return false
  })
}

/**
 * ENG-994 / ENG-996 — is this painted string the slide's own copy, painted again? Words alone must
 * be a run of one copy line, in order (singular or plural): the headline repeated on a prop, a label
 * "Making charges" for copy about the "making charge". A string with numbers must carry only the
 * copy's numbers, by value ("Dh5,785.00" for "Dh5,785"), and only copy words beside them: the receipt
 * label "Gold (20g, 22K)" for copy about "20g, 22K" gold. Brand words count as copy. A word or a
 * number the copy never says — "APPROVED", "$1,250.00", "lorem" — is not copy; nor is reference
 * filler that happens to reuse copy words out of order.
 */
export function isPaintedCopyText(text: string, vocabulary: PaintedCopyVocabulary, brandTokens: Set<string>): boolean {
  const words = letterWordsIn(text).filter((word) => !brandTokens.has(word))
  const numbers = numberValuesIn(text)
  if (numbers.length === 0) return words.length > 0 && isCopyRun(words, vocabulary)
  const copyWords = new Set(vocabulary.lines.flat())
  return numbers.every((value) => vocabulary.numbers.has(value))
    && words.every((word) => copyWords.has(word) || copyWords.has(`${word}s`) || (word.endsWith('s') && copyWords.has(word.slice(0, -1))))
}

/**
 * ENG-996 — OCR is surer of a word than this before a number it reads can fail a slide. Measured
 * offline on 115 stored production slides (2 Oct): every misread that would have failed a clean slide
 * ("T0", "v4", a logo read as "L47" / "1.47") but one sat at 81–86, and the painted figures that were
 * really there (a departure board's "15:10", a ticket's "15:13") at 92–95.
 */
export const PAINTED_NUMBER_MIN_CONFIDENCE = 80
/** A figure has at least two digits; one digit beside a letter ("T0", "v4") is texture as often as not. */
const PAINTED_NUMBER_MIN_DIGITS = 2

/**
 * ENG-996 — the OCR words on the delivered slide that carry a figure and may fail it: read with at
 * least {@link PAINTED_NUMBER_MIN_CONFIDENCE}, with at least two digits, on the slide, and not the
 * brand mark — its own word as written, a word inside the contract's logo region, or a short mark
 * re-lettered (the painter re-letters the logo: "A47" comes back read as "L47" or "1.47", anywhere).
 */
export function paintedNumberWords(params: {
  words: PaintedWordBox[]
  canvas: { width: number; height: number }
  contract: PaintedTextBoundary
  brandTokens: Set<string>
}): string[] {
  // Only a short mark that is mostly digits with a letter ("a47") is one the painter re-letters; a brand
  // word with a number in it ("Torchlight 10", run together "torchlight10") is matched exactly, below.
  const brandDigits = [...params.brandTokens]
    .filter((token) => /\p{L}/u.test(token) && digitsOf(token).length * 2 >= token.length)
    .map(digitsOf)
    .filter((digits) => digits.length >= PAINTED_NUMBER_MIN_DIGITS)
  return params.words.flatMap((word) => {
    const middle = (word.y0 + word.y1) / 2
    const digits = digitsOf(word.text)
    if (word.confidence < PAINTED_NUMBER_MIN_CONFIDENCE || digits.length < PAINTED_NUMBER_MIN_DIGITS) return []
    if (middle < 0 || middle > params.canvas.height) return []
    // The mark re-lettered: its digits, maybe behind one misread letter ("L47", "1.47" for "A47").
    const relettered = brandDigits.some((brand) => digits === brand || (digits.length === brand.length + 1 && digits.endsWith(brand)))
    // The brand word itself, exactly as written ("10" of "Torchlight 10" — never "10%"), or a word in the logo region.
    const brandWord = params.brandTokens.has(word.text.trim().toLowerCase())
      || isBrandWord(word, { canvas: params.canvas, contract: params.contract, brandTokens: new Set() })
    if (brandWord || relettered) return []
    return [word.text]
  })
}

/**
 * ENG-996 — the words OCR read on a painted slide that carry a number the slide's copy does not
 * (a painted receipt's "$1,250.00", a phone screen's total, a chart's invented axis). Read by the
 * ENG-712 OCR pass, so deterministic: it fails the paint even when the vision judge let the slide
 * pass. A number the copy has, however it is written or read ("Dh5,785.00"; "Dh7.289.10" with the
 * comma read as a point; "Dh1" and "157", one figure split in two), is not one; nor is the brand's
 * own word. A number painted twice is reported once.
 */
export function paintedNumbersNotInCopy(paintedWords: string[], copyLines: string[], brandTokens: Set<string> = new Set()): string[] {
  const vocabulary = paintedCopyVocabulary(copyLines)
  const found: string[] = []
  for (const word of paintedWords) {
    // The brand word exactly as written ("A47"); "10%" is never "Torchlight 10"'s "10".
    if (brandTokens.has(word.trim().toLowerCase())) continue
    const values = numberValuesIn(word)
    if (values.length === 0 || values.every((value) => vocabulary.numbers.has(value))) continue
    // OCR splits a figure at its separator ("Dh1,157" read as "Dh1" and "157"), or reads a comma as a
    // point: digits that are whole groups of one of the copy's figures are that figure — never any
    // digits inside it ("78" is not "Dh5,785").
    if (vocabulary.digitRuns.has(digitsOf(word))) continue
    const text = word.trim()
    if (!found.includes(text)) found.push(text)
  }
  return found
}

/** ENG-995 — a word shorter than this ("for", "you") repeats in honest copy too; it never decides. */
const REPEATED_LINE_MIN_LETTERS = 4

/**
 * ENG-995 — the copy lines painted more often than the copy says them (OCR words, in reading order).
 * Production dca6e9d0: an end card's two-card Ending carried "Who's watching with you?" in both cards.
 * A line counts as repeated when every one of its words of four or more letters (the brand's aside) was
 * read more times than the slide's whole copy contains it; a line with no such word is never judged.
 */
export function copyLinesPaintedTwice(paintedWords: string[], copyLines: string[], brandTokens: Set<string> = new Set(), options: { minWords?: number } = {}): string[] {
  const count = (tokens: string[]) => tokens.reduce((counts, token) => counts.set(token, (counts.get(token) ?? 0) + 1), new Map<string, number>())
  const tokensOf = (text: string) => text.split(/\s+/).map(normalizeToken).filter(Boolean)
  const painted = count(paintedWords.flatMap(tokensOf))
  const copy = count(copyLines.flatMap(tokensOf))
  return copyLines.filter((line) => {
    const words = tokensOf(line).filter((token) => token.length >= REPEATED_LINE_MIN_LETTERS && !brandTokens.has(token))
    return words.length >= Math.max(1, options.minWords ?? 1) && words.every((token) => (painted.get(token) ?? 0) > (copy.get(token) ?? 0))
  }).map((line) => line.trim())
}

/** ENG-1949 follow-up — a word of this many letters or more also counts as read when OCR read it with one letter swapped. */
const MISREAD_MIN_LETTERS = 5

/**
 * ENG-1949 follow-up — OCR read this copy word with one letter wrong ("reglstration", "0WNERS").
 * Same length only: an added or dropped letter is a different word ("year" is not "years").
 */
export function misreadOf(part: string, paintedTokens: string[]): boolean {
  if (part.length < MISREAD_MIN_LETTERS) return false
  return paintedTokens.some((token) => {
    if (token.length !== part.length) return false
    let differences = 0
    for (let i = 0; i < token.length && differences <= 1; i++) if (token[i] !== part[i]) differences++
    return differences <= 1
  })
}

/** ENG-1949 follow-up — "don't" / "you're": OCR often reads only the part before the apostrophe. */
function readAsContraction(word: string, read: Set<string>): boolean {
  if (!/['’‘`]/u.test(word)) return false
  const stem = normalizeToken(word.split(/['’‘`]/u)[0] ?? '')
  return stem.length >= 2 && read.has(stem)
}

/** ENG-1949 follow-up — "42:32", "1.5", "3,200": read when OCR read every group of digits, however it split them. */
function readAsDigitGroups(word: string, read: Set<string>): boolean {
  const groups = word.match(/\p{N}+/gu) ?? []
  if (groups.length < 2 || /\p{L}/u.test(word)) return false
  return groups.every((group) => read.has(group))
}

/** ENG-1949 — this many copy words of four or more letters in a row that OCR never read are a painted line it lost. */
export const UNREAD_COPY_RUN_MIN_WORDS = 3

/** Copy words split the way OCR splits them: hyphens and slashes split both sides. */
export const copyTokensOf = (text: string) => text.split(/[\s\-‐-―/]+/u).map(normalizeToken).filter(Boolean)

/** How many times each OCR token was read, two adjacent tokens also counting as one ("LIGHT-" "VEHICLE"). */
function readCounts(paintedTokens: string[]): Map<string, number> {
  const counts = new Map<string, number>()
  const add = (token: string) => counts.set(token, (counts.get(token) ?? 0) + 1)
  paintedTokens.forEach(add)
  for (let i = 0; i + 1 < paintedTokens.length; i++) add(paintedTokens[i] + paintedTokens[i + 1])
  return counts
}

/**
 * ENG-1949 (production a69e3372, 6 Nov) — the copy OCR never read: the first run of `minRun` (by default
 * {@link UNREAD_COPY_RUN_MIN_WORDS}) or more copy words of four or more letters in a row, none of them
 * among the OCR words. The full-bleed composite lifts only the words OCR boxed back over the photo, so
 * a painted line OCR lost (small caps on a busy paint) is drawn over: the cover's second subtitle line
 * shipped cut in half. One misread word is OCR's noise; a run of them is a line. Lenient on how OCR
 * splits words: hyphens and slashes split both sides, and two adjacent OCR words also count as one
 * ("LIGHT-" "VEHICLE"). The brand's own words never decide. Returns the run's words, or [] when none.
 *
 * ENG-2060 (production 56924e02, 12 Nov) — `countRepeats`: each time a copy word appears it needs its
 * own read. The headline "West Terminal links…" counted as read because the body says "West Terminal"
 * too, and the headline's pair shipped half-covered by the photo.
 */
export function copyWordsUnread(
  paintedWords: string[],
  copyLines: string[],
  brandTokens: Set<string> = new Set(),
  options: { minRun?: number; countRepeats?: boolean; minLetters?: number } = {},
): string[] {
  const minRun = Math.max(1, options.minRun ?? UNREAD_COPY_RUN_MIN_WORDS)
  const minLetters = options.minLetters ?? REPEATED_LINE_MIN_LETTERS
  const paintedTokens = paintedWords.flatMap(copyTokensOf)
  const left = readCounts(paintedTokens)
  const read = (token: string) => (left.get(token) ?? 0) > 0
  const spend = (tokens: string[]) => {
    if (options.countRepeats) for (const token of tokens) left.set(token, (left.get(token) ?? 0) - 1)
  }
  const asSet = new Set(left.keys())
  for (const line of copyLines) {
    let run: string[] = []
    for (const word of line.split(/\s+/)) {
      const parts = copyTokensOf(word)
      const joined = normalizeToken(word)
      const meaningful = parts.filter((part) => part.length >= minLetters && !brandTokens.has(part))
      if (meaningful.length === 0) continue
      const asWhole = read(joined)
      const asParts = !asWhole && meaningful.every((part) => read(part))
      // Counted: an exact read already spent on another appearance is not a misread of this one.
      const misread = (part: string) => misreadOf(part, options.countRepeats ? paintedTokens.filter((token) => token !== part) : paintedTokens)
      if (asWhole || asParts || meaningful.every((part) => read(part) || misread(part)) || readAsContraction(word, asSet) || readAsDigitGroups(word, asSet)) {
        if (asWhole) spend([joined])
        else if (asParts) spend(meaningful)
        if (run.length >= minRun) return run
        run = []
        continue
      }
      run.push(word.replace(/[^\p{L}\p{N}\-‐-―/]+/gu, ''))
    }
    if (run.length >= minRun) return run
  }
  return []
}

/** ENG-2376 — a copy word shorter than this ("on", "a") never decides: the picture's texture can read as one. */
export const COPY_WORD_MIN_LETTERS = 3

/** ENG-2376 — the copy's words OCR read fewer times than the copy says them, as comparison tokens. PURE. */
export function copyTokensUnread(paintedWords: readonly string[], copyLines: readonly string[]): Set<string> {
  const left = readCounts(paintedWords.flatMap(copyTokensOf))
  const unread = new Set<string>()
  for (const token of copyLines.flatMap(copyTokensOf)) {
    if (token.length < COPY_WORD_MIN_LETTERS) continue
    const times = left.get(token) ?? 0
    if (times > 0) left.set(token, times - 1)
    else unread.add(token)
  }
  return unread
}

/**
 * ENG-2239 — the painted appearances of a copy token that the composite's whole-slide read did NOT find again: where to
 * look close up. An appearance the composite still reads (a word box of the same token overlapping it) is not lost, so
 * a word written twice, clear in one place and faded in the other, is only re-read where it faded. PURE.
 */
export function missingAppearancesOf(token: string, painted: PaintedWordBox[], composite: PaintedWordBox[]): PaintedWordBox[] {
  const overlaps = (a: PaintedWordBox, b: PaintedWordBox) =>
    Math.min(a.x1, b.x1) > Math.max(a.x0, b.x0) && Math.min(a.y1, b.y1) > Math.max(a.y0, b.y0)
  const stillRead = composite.filter((word) => copyTokensOf(word.text).includes(token))
  return painted.filter((word) => copyTokensOf(word.text).includes(token) && !stillRead.some((read) => overlaps(read, word)))
}

/** ENG-2239 — whether a close-up read shows exactly `token` (no misread allowed: a close-up must be clear). PURE. */
export function closeUpReadsAs(token: string, texts: string[]): boolean {
  return texts.flatMap(copyTokensOf).includes(token)
}

/**
 * ENG-2060 (production 56924e02, 12 Nov, Dubai Metro slide 4) — the copy words OCR read on the paint
 * but no longer reads once the photo is pasted under the copy: a word the composite covered, or lifted
 * so faintly it ghosts over the photo ("West Terminal" shipped half-erased, and the vision word check,
 * told the expected words, read it as a match). Counted per appearance, copy words of four or more
 * letters only (the photo's own texture can read as short words), the brand's never. PURE.
 */
export function copyWordsLostInPaste(
  paintedWords: string[],
  pastedWords: string[],
  copyLines: string[],
  brandTokens: Set<string> = new Set(),
): string[] {
  const copy = new Set(copyLines.flatMap(copyTokensOf).filter((token) => token.length >= REPEATED_LINE_MIN_LETTERS && !brandTokens.has(token)))
  // Lenient on how OCR splits a word, as `copyWordsUnread` is: two adjacent OCR words count as one.
  const count = (words: string[]) => new Map([...readCounts(words.flatMap(copyTokensOf))].filter(([token]) => copy.has(token)))
  const before = count(paintedWords)
  const after = count(pastedWords)
  const pastedTokens = pastedWords.flatMap(copyTokensOf)
  const lost: string[] = []
  for (const [token, times] of before) {
    const missing = times - (after.get(token) ?? 0)
    // A word the composite reads with one letter swapped is still there.
    if (missing > 0 && !misreadOf(token, pastedTokens.filter((candidate) => candidate !== token))) {
      for (let i = 0; i < missing; i++) lost.push(token)
    }
  }
  return lost
}

/** Shift measured words into the kept window's coordinates. Words that left the window stay
 *  (with negative or overflowing coordinates) so the audit can name them as cut. */
export function shiftPaintedWords(words: PaintedWordBox[], offset: { x: number; y: number }): PaintedWordBox[] {
  return words.map((word) => ({
    ...word,
    x0: word.x0 - offset.x,
    x1: word.x1 - offset.x,
    y0: word.y0 - offset.y,
    y1: word.y1 - offset.y,
  }))
}

/** How far each side of a word's box is from the canvas edge it faces; ≤ 0 is off the slide. */
function edgeGapsOf(word: PaintedWordBox, canvas: { width: number; height: number }): Record<PaintedTextEdge, number> {
  return { top: word.y0, left: word.x0, bottom: canvas.height - word.y1, right: canvas.width - word.x1 }
}

/** ENG-2387 — an edge reading this long that sits inside a copy word (or holds one) is that word, whatever the edge. */
const COPY_PIECE_MIN_LETTERS = 3
/** ENG-2387 — a cut word keeps the letters away from the edge: this many of them alike make it a piece of that word. */
const COPY_CUT_MIN_LETTERS = 2

/** How many letters two tokens share from the start (or, `fromEnd`, from the end). */
function sharedLetters(a: string, b: string, fromEnd = false): number {
  const at = (token: string, index: number) => token[fromEnd ? token.length - 1 - index : index]
  let shared = 0
  while (shared < a.length && shared < b.length && at(a, shared) === at(b, shared)) shared += 1
  return shared
}

/**
 * ENG-2387 — could this reading at the canvas edge be a word of the copy, whole, misread or cut there?
 * The right edge takes a word's last letters, so what is left is how the word STARTS ("th" of "the"); the
 * left edge leaves how it ENDS ("he" of "the"). A word that only comes near the edge, or meets the top or
 * the bottom, can lose either.
 */
function couldBeCopyWord(word: PaintedWordBox, canvas: { width: number; height: number }, copyTokens: readonly string[]): boolean {
  const gaps = edgeGapsOf(word, canvas)
  const cutBy = (Object.keys(gaps) as PaintedTextEdge[]).filter((edge) => gaps[edge] < PAINTED_TEXT_CUT_PX)
  const onlyEdge = cutBy.length === 1 && gaps[cutBy[0]] <= PAINTED_TEXT_TOLERANCE_PX ? cutBy[0] : null
  return copyTokensOf(word.text).some((read) => copyTokens.some((copy) =>
    sameWord(read, copy)
    // A one-letter word ("a"): any reading that holds its letter.
    || (copy.length < PAINTED_WORD_MIN_CHARS && read.includes(copy))
    || misreadOf(copy, [read])
    || (Math.min(read.length, copy.length) >= COPY_PIECE_MIN_LETTERS && (copy.includes(read) || read.includes(copy)))
    || (onlyEdge !== 'left' && sharedLetters(read, copy) >= COPY_CUT_MIN_LETTERS)
    || (onlyEdge !== 'right' && sharedLetters(read, copy, true) >= COPY_CUT_MIN_LETTERS)))
}

/**
 * ENG-2387 review — can OCR's reads of this copy word be counted? It reads Latin letters and digits, and a single glyph is
 * never kept as a word (`collectPaintedWords`): "$5", "I", "5%" or letter-spaced Chinese cut at the edge would not be
 * missed inside. The article "a" is let through (most English copy has one): a reading holding an "a" counts as copy instead.
 */
function copyCanBeCounted(token: string): boolean {
  return !/[^\p{Script=Latin}0-9]/u.test(token) && (token.length >= PAINTED_WORD_MIN_CHARS || token === 'a')
}

/**
 * ENG-2387 (staging 58907d16, 25 Nov) — OCR read "he" in a shop window at the right edge, and a good cover
 * went to the template. Returns whether a reading at the edge is NOT the slide's copy: it fits no copy word
 * there ({@link couldBeCopyWord}), AND every copy word of two or more letters, each time the copy says it, was
 * read clear of every edge. A cut copy word is not read clear anywhere, so while one is missing (a garbled
 * read) the reading counts as it always did; so it does on copy whose words can't be counted
 * ({@link copyCanBeCounted}). PURE.
 */
function notCopyReader(params: {
  words: readonly PaintedWordBox[]
  canvas: { width: number; height: number }
  copyLines: readonly string[]
}): (word: PaintedWordBox) => boolean {
  const { canvas } = params
  const copyTokens = params.copyLines.flatMap(copyTokensOf)
  if (copyTokens.length === 0 || !copyTokens.every(copyCanBeCounted)) return () => false
  const clear = params.words.filter((word) => Object.values(edgeGapsOf(word, canvas)).every((gap) => gap >= PAINTED_TEXT_CUT_PX))
  // OCR can run two words of the copy together ("withthe"): read as the two it is.
  const pairs = new Map(copyTokens.slice(1).map((token, index) => [`${copyTokens[index]}${token}`, `${copyTokens[index]} ${token}`]))
  const single = new Set(copyTokens)
  const readClear = clear.map((word) => {
    const token = normalizeToken(word.text)
    return single.has(token) ? word.text : pairs.get(token) ?? word.text
  })
  const copyIsWhole = copyWordsUnread(readClear, [...params.copyLines], new Set(), { minRun: 1, countRepeats: true, minLetters: PAINTED_WORD_MIN_CHARS }).length === 0
  return (word) => copyIsWhole && !couldBeCopyWord(word, canvas, copyTokens)
}

/**
 * The verdict on the delivered slide. Every non-brand word must sit inside the contract's safe
 * area (tolerance {@link PAINTED_TEXT_TOLERANCE_PX}); a word that crossed the canvas edge itself
 * was cut, and its overshoot says by how much.
 *
 * ENG-2387 — with the slide's `copyLines`, a reading at the canvas edge that is not the copy's
 * ({@link notCopyReader}) is still reported, and never fails the slide.
 */
export function auditPaintedText(params: {
  words: PaintedWordBox[]
  canvas: { width: number; height: number }
  contract: PaintedTextBoundary
  brandTokens?: Set<string>
  /** ENG-2387 — the slide's copy, as the painter was handed it. Without it every word counts. */
  copyLines?: readonly string[]
}): PaintedTextVerdict {
  const { canvas, contract } = params
  const brandTokens = params.brandTokens ?? new Set<string>()
  const safe = {
    left: contract.safeArea.x * canvas.width,
    top: contract.safeArea.y * canvas.height,
    right: (contract.safeArea.x + contract.safeArea.width) * canvas.width,
    bottom: (contract.safeArea.y + contract.safeArea.height) * canvas.height,
  }
  const notCopy = notCopyReader({ words: params.words, canvas, copyLines: params.copyLines ?? [] })
  const offenders: PaintedTextOffender[] = []
  let wordCount = 0
  let brandWordCount = 0
  let minTop = Number.POSITIVE_INFINITY
  let minLeft = Number.POSITIVE_INFINITY
  let maxBottom = Number.NEGATIVE_INFINITY
  let maxRight = Number.NEGATIVE_INFINITY

  for (const word of params.words) {
    if (isBrandWord(word, { canvas, contract, brandTokens })) {
      brandWordCount += 1
      continue
    }
    wordCount += 1
    minTop = Math.min(minTop, word.y0)
    minLeft = Math.min(minLeft, word.x0)
    maxBottom = Math.max(maxBottom, word.y1)
    maxRight = Math.max(maxRight, word.x1)
    const overshoot: Array<[PaintedTextEdge, number, number]> = [
      ['top', safe.top - word.y0, word.y0],
      ['left', safe.left - word.x0, word.x0],
      ['bottom', word.y1 - safe.bottom, canvas.height - word.y1],
      ['right', word.x1 - safe.right, canvas.width - word.x1],
    ]
    const worst = overshoot.reduce((a, b) => (b[1] > a[1] ? b : a))
    const edgeGapPx = Math.round(Math.min(...overshoot.map(([, , gap]) => gap)))
    const inCounter = contract.instagram?.enforcement === 'hard'
      && carouselBoxesOverlap(
        {
          x: word.x0 / canvas.width,
          y: word.y0 / canvas.height,
          width: (word.x1 - word.x0) / canvas.width,
          height: (word.y1 - word.y0) / canvas.height,
        },
        contract.instagram.counter,
      )
    if (worst[1] > PAINTED_TEXT_TOLERANCE_PX || inCounter) {
      offenders.push({
        text: word.text,
        edge: worst[0],
        overshootPx: Math.round(Math.max(worst[1], inCounter ? PAINTED_TEXT_TOLERANCE_PX + 1 : 0)),
        // The NEAREST edge, not the worst-overshoot one: the top/bottom margin is wider than the
        // sides, so a word 14 px from the right edge can overshoot the bottom by more and would
        // otherwise report a comfortable bottom gap and slip past the cut line.
        // A word in the slide counter is a hard miss even when it is clear of the canvas edge.
        edgeGapPx: inCounter ? 0 : edgeGapPx,
        ...(!inCounter && edgeGapPx < PAINTED_TEXT_CUT_PX && notCopy(word) ? { notCopy: true as const } : {}),
      })
    }
  }

  if (wordCount === 0) {
    return { status: 'no_text_detected', wordCount, brandWordCount, gapsPx: null, offenders: [] }
  }
  offenders.sort((a, b) => b.overshootPx - a.overshootPx)
  const copyOffenders = offenders.filter((offender) => !offender.notCopy)
  const cut = copyOffenders.some((offender) => offender.edgeGapPx < PAINTED_TEXT_CUT_PX)
  // Generated sets: any word inside the Instagram zone fails the slide, not only a word cut at the
  // edge. Existing sets keep the old split (inside the margin is a review note, a cut is a redraw).
  const hardZone = contract.instagram?.enforcement === 'hard' && copyOffenders.length > 0
  return {
    status: cut || hardZone ? 'outside_safe_area' : offenders.length > 0 ? 'inside_margin' : 'inside_safe_area',
    wordCount,
    brandWordCount,
    gapsPx: {
      top: Math.round(minTop),
      left: Math.round(minLeft),
      bottom: Math.round(canvas.height - maxBottom),
      right: Math.round(canvas.width - maxRight),
    },
    offenders: offenders.slice(0, MAX_REPORTED_OFFENDERS),
  }
}
