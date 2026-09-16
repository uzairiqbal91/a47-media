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
import type { CarouselSafeAreaContract } from '@/lib/content/carousel-safe-areas'
import type { CarouselOcrWorker } from '@/lib/content/eval/carousel-reference-analysis'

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
/** Enough offenders to explain a verdict; a slide with a whole paragraph past the edge has one cause. */
const MAX_REPORTED_OFFENDERS = 5

export type PaintedTextEdge = 'top' | 'right' | 'bottom' | 'left'

export interface PaintedTextOffender {
  text: string
  edge: PaintedTextEdge
  /** How far past the safe-area boundary the word reaches; ≥ the canvas margin means it was cut. */
  overshootPx: number
}

export interface PaintedTextVerdict {
  status: 'inside_safe_area' | 'outside_safe_area' | 'no_text_detected'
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
  params: { canvas: { width: number; height: number }; contract: CarouselSafeAreaContract; brandTokens: Set<string> },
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
 */
export function chooseCarouselCropWindow(params: {
  words: PaintedWordBox[]
  provider: { width: number; height: number }
  target: { width: number; height: number }
  contract: CarouselSafeAreaContract
  brandTokens?: Set<string>
}): CarouselCropWindow {
  const rangePx = Math.max(0, params.provider.height - params.target.height)
  const centrePx = Math.round(rangePx / 2)
  if (rangePx === 0 || params.words.length === 0) {
    return { offsetPx: centrePx, rangePx, slackPx: null, centrePx }
  }
  const brandTokens = params.brandTokens ?? new Set<string>()
  const marginTopPx = params.contract.margins.top * params.target.height
  const marginBottomPx = params.contract.margins.bottom * params.target.height

  let best: { offsetPx: number; score: number; slackPx: number } | null = null
  for (let offsetPx = 0; offsetPx <= rangePx; offsetPx += 1) {
    let slack = Number.POSITIVE_INFINITY
    let brandCut = false
    for (const word of params.words) {
      const top = word.y0 - offsetPx
      const bottom = offsetPx + params.target.height - word.y1
      // Brand-word membership is judged where the word would LAND in this window.
      const shifted = { ...word, y0: top, y1: word.y1 - offsetPx }
      if (isBrandWord(shifted, { canvas: params.target, contract: params.contract, brandTokens })) {
        if (top < 0 || bottom < 0) brandCut = true
        continue
      }
      slack = Math.min(slack, top - marginTopPx, bottom - marginBottomPx)
    }
    const slackPx = Number.isFinite(slack) ? slack : 0
    // A sliced brand mark ranks below any window that keeps it; nearer the centre breaks ties.
    const score = (brandCut ? -1_000_000 : 0) + slackPx - Math.abs(offsetPx - centrePx) / 1_000
    if (!best || score > best.score) best = { offsetPx, score, slackPx }
  }
  return {
    offsetPx: best?.offsetPx ?? centrePx,
    rangePx,
    slackPx: best ? Math.round(best.slackPx) : null,
    centrePx,
  }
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
  contract: CarouselSafeAreaContract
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
    const overshoot: Array<[PaintedTextEdge, number]> = [
      ['top', safe.top - word.y0],
      ['left', safe.left - word.x0],
      ['bottom', word.y1 - safe.bottom],
      ['right', word.x1 - safe.right],
    ]
    const worst = overshoot.reduce((a, b) => (b[1] > a[1] ? b : a))
    if (worst[1] > PAINTED_TEXT_TOLERANCE_PX) {
      offenders.push({ text: word.text, edge: worst[0], overshootPx: Math.round(worst[1]) })
    }
  }

  if (wordCount === 0) {
    return { status: 'no_text_detected', wordCount, brandWordCount, gapsPx: null, offenders: [] }
  }
  offenders.sort((a, b) => b.overshootPx - a.overshootPx)
  return {
    status: offenders.length > 0 ? 'outside_safe_area' : 'inside_safe_area',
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
