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
  DEFAULT_CAROUSEL_SAFE_MARGINS,
  type CarouselSafeAreaContract,
} from '@/lib/content/carousel-safe-areas'
import type { CarouselOcrWorker } from '@/lib/content/eval/carousel-reference-analysis'

/**
 * What the gate reads of a contract: the boundary and the regions a brand mark may occupy.
 * A `Pick`, so the renderer can hand it {@link paintedTextSafeArea} rather than the full contract.
 */
export type PaintedTextBoundary = Pick<CarouselSafeAreaContract, 'margins' | 'safeArea' | 'protectedRegions'>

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
export function paintedTextSafeArea(contract: Pick<CarouselSafeAreaContract, 'protectedRegions'>): PaintedTextBoundary {
  const margins = { ...DEFAULT_CAROUSEL_SAFE_MARGINS }
  return {
    margins,
    safeArea: {
      x: margins.left,
      y: margins.top,
      width: Number((1 - margins.left - margins.right).toFixed(6)),
      height: Number((1 - margins.top - margins.bottom).toFixed(6)),
    },
    protectedRegions: contract.protectedRegions,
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

/**
 * The verdict on the delivered slide. Every non-brand word must sit inside the contract's safe
 * area (tolerance {@link PAINTED_TEXT_TOLERANCE_PX}); a word that crossed the canvas edge itself
 * was cut, and its overshoot says by how much.
 */
export function auditPaintedText(params: {
  words: PaintedWordBox[]
  canvas: { width: number; height: number }
  contract: PaintedTextBoundary
  brandTokens?: Set<string>
}): PaintedTextVerdict {
  const { canvas, contract } = params
  const brandTokens = params.brandTokens ?? new Set<string>()
  const safe = {
    left: contract.safeArea.x * canvas.width,
    top: contract.safeArea.y * canvas.height,
    right: (contract.safeArea.x + contract.safeArea.width) * canvas.width,
    bottom: (contract.safeArea.y + contract.safeArea.height) * canvas.height,
  }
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
    if (worst[1] > PAINTED_TEXT_TOLERANCE_PX) {
      offenders.push({
        text: word.text,
        edge: worst[0],
        overshootPx: Math.round(worst[1]),
        // The NEAREST edge, not the worst-overshoot one: the top/bottom margin is wider than the
        // sides, so a word 14 px from the right edge can overshoot the bottom by more and would
        // otherwise report a comfortable bottom gap and slip past the cut line.
        edgeGapPx: Math.round(Math.min(...overshoot.map(([, , gap]) => gap))),
      })
    }
  }

  if (wordCount === 0) {
    return { status: 'no_text_detected', wordCount, brandWordCount, gapsPx: null, offenders: [] }
  }
  offenders.sort((a, b) => b.overshootPx - a.overshootPx)
  const cut = offenders.some((offender) => offender.edgeGapPx < PAINTED_TEXT_CUT_PX)
  return {
    status: cut ? 'outside_safe_area' : offenders.length > 0 ? 'inside_margin' : 'inside_safe_area',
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
