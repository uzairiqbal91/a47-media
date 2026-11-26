/**
 * Exact text measurement for the infographic layout engine (U1 of the on-brand-visual plan).
 *
 * The old wrap used a flat `charFactor` (~0.5–0.56em) as "average glyph width". Real Montserrat
 * Bold averages ~0.63em on mixed-case prose and >0.9em on wide caps (`W` = 1.16em), so wrapped
 * lines ran 10–25% wider than budgeted and satori (`whiteSpace: 'pre'`) painted the overflow
 * straight past the card's right edge — the verified clipping defect. This module measures with
 * the font's own `hmtx` advances (baked at build time into `fonts/montserrat-metrics.ts`), so a
 * wrapped line CANNOT exceed its budget by more than the fallback-codepoint margin — and every
 * emitted line is additionally hard-clamped (ellipsis) to the budget as a belt-and-braces guard.
 *
 * Codepoints Montserrat doesn't cover resolve through conservative class defaults (the satori
 * layer falls back to the embedded Noto faces for those glyphs): CJK/fullwidth = 1.0em (exact
 * for Noto CJK), combining marks = 0, everything unknown = 0.8em — deliberately HIGH, because
 * over-wrapping is safe and under-wrapping is the clip.
 */
import { MONTSERRAT_ADVANCES } from './fonts/montserrat-metrics'
import { hasRtl, layoutRtlLine, rtlAdvance, type LineBidi } from './rtl-text'

export type OverlayTextWeight = 400 | 700

const ELLIPSIS = '…'

/** Advance (font units, UPM 1000) for one codepoint: exact from the face when covered, else a
 *  conservative class default. Exported for tests. */
export function advanceUnits(cp: number, weight: OverlayTextWeight): number {
  const known = MONTSERRAT_ADVANCES[weight][cp]
  if (known != null) return known
  // Combining / zero-width marks — no advance.
  if (
    (cp >= 0x0300 && cp <= 0x036f) || // combining diacriticals
    (cp >= 0x0483 && cp <= 0x0489) ||
    (cp >= 0x0610 && cp <= 0x061a) || // Arabic marks
    (cp >= 0x064b && cp <= 0x065f) ||
    cp === 0x0670 ||
    (cp >= 0x2000 && cp <= 0x200f) || // zero-width spaces/joiners subset handled below too
    cp === 0x200b || cp === 0x200c || cp === 0x200d ||
    (cp >= 0x20d0 && cp <= 0x20ff) ||
    (cp >= 0xfe00 && cp <= 0xfe0f) // variation selectors
  ) {
    return 0
  }
  // CJK ideographs, kana, hangul, fullwidth forms — Noto faces use a full-em advance.
  if (
    (cp >= 0x1100 && cp <= 0x11ff) || // Hangul Jamo
    (cp >= 0x2e80 && cp <= 0x303e) || // CJK radicals + punctuation
    (cp >= 0x3041 && cp <= 0x33ff) || // kana + CJK compatibility
    (cp >= 0x3400 && cp <= 0x4dbf) || // CJK ext A
    (cp >= 0x4e00 && cp <= 0x9fff) || // CJK unified
    (cp >= 0xac00 && cp <= 0xd7af) || // Hangul syllables
    (cp >= 0xf900 && cp <= 0xfaff) || // CJK compat ideographs
    (cp >= 0xff00 && cp <= 0xff60) // fullwidth forms
  ) {
    return 1000
  }
  // Unknown: assume wide (p95-ish of Latin faces). Overestimation wraps early — safe.
  return 800
}

/** Rendered width (px) of one single-line string: exact advances + letter-spacing. */
export function measureLineWidth(
  text: string,
  fontSize: number,
  weight: OverlayTextWeight,
  letterSpacing = 0,
): number {
  if (hasRtl(text)) {
    // ENG-2337 — Arabic letters are measured in the joined forms they are drawn in, at Noto Sans Arabic's own advances.
    const { units, spaced } = rtlAdvance(text, weight, (codePoint) => advanceUnits(codePoint, weight))
    return (units / 1000) * fontSize + letterSpacing * spaced
  }
  let units = 0
  for (const ch of text) {
    units += advanceUnits(ch.codePointAt(0)!, weight)
  }
  // CSS letter-spacing grows each character's advance (incl. the last — a slight overestimate,
  // which is the safe direction for a fit guarantee).
  return (units / 1000) * fontSize + letterSpacing * text.length
}

/**
 * ENG-2337 — where a line's last word is drawn (`tail`, px from the line's left edge) and how wide the line is: left to
 * right, after the rest of it; with right-to-left words, wherever the bidi order puts it. `ratio`: the face's width against
 * Montserrat, which Arabic letters (drawn in their own face) never take.
 */
export function lastWordAt(
  head: string,
  tail: string,
  bidi: LineBidi | undefined,
  face: { size: number; weight: OverlayTextWeight; spacing: number; ratio: number },
): { tail: number; line: number } {
  const width = (text: string, ratio = face.ratio) => measureLineWidth(text, face.size, face.weight, face.spacing) * ratio
  if (!bidi) return { tail: width(head), line: width(head) + width(tail) }
  const segments = layoutRtlLine({ runs: [{ text: head, color: 'head' }, { text: tail, color: 'tail' }], weight: face.weight, ...bidi })
  const widths = segments.map((segment) => width(segment.text, segment.arabic ? 1 : face.ratio))
  const at = Math.max(0, segments.findIndex((segment) => segment.color === 'tail'))
  const sum = (values: readonly number[]) => values.reduce((total, value) => total + value, 0)
  return { tail: sum(widths.slice(0, at)), line: sum(widths) }
}

/**
 * Greedy word-wrap against EXACT measured widths: every returned line is guaranteed ≤ maxWidth.
 * A single word wider than maxWidth is hard-clamped with an ellipsis (never returned whole —
 * that is the overflow path this module exists to close).
 */
export function wrapTextToWidth(
  text: string,
  maxWidth: number,
  fontSize: number,
  weight: OverlayTextWeight,
  letterSpacing = 0,
): string[] {
  const clean = text.trim().replace(/\s+/g, ' ')
  if (!clean) return []
  const words = clean.split(' ')
  const lines: string[] = []
  let current = ''
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word
    if (measureLineWidth(candidate, fontSize, weight, letterSpacing) <= maxWidth) {
      current = candidate
      continue
    }
    if (current) {
      lines.push(current)
      current = ''
    }
    // The word alone may still be too wide (CJK runs without spaces, hyphen-less compounds).
    if (measureLineWidth(word, fontSize, weight, letterSpacing) <= maxWidth) {
      current = word
    } else {
      lines.push(ellipsizeToWidth(word, maxWidth, fontSize, weight, letterSpacing))
    }
  }
  if (current) lines.push(current)
  return lines
}

/** Longest prefix of `text` that fits `maxWidth`, closed with an ellipsis when truncated.
 *  Text that already fits is returned UNCHANGED (no spurious ellipsis). `…` alone is the
 *  degenerate floor (a one-char string always "fits" any sane budget). */
export function ellipsizeToWidth(
  text: string,
  maxWidth: number,
  fontSize: number,
  weight: OverlayTextWeight,
  letterSpacing = 0,
): string {
  if (measureLineWidth(text, fontSize, weight, letterSpacing) <= maxWidth) return text
  const chars = [...text]
  let lo = 0
  let hi = chars.length
  // Binary search the longest fitting prefix (measure is monotonic in prefix length).
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2)
    if (measureLineWidth(chars.slice(0, mid).join('') + ELLIPSIS, fontSize, weight, letterSpacing) <= maxWidth) {
      lo = mid
    } else {
      hi = mid - 1
    }
  }
  return chars.slice(0, lo).join('') + ELLIPSIS
}

/**
 * ENG-2434 — the most whole (space-separated) words of `text` that fit `maxWidth` with "…" after them;
 * '' when not even the first does. A trailing comma, dash or stop goes before the "…", and a word that
 * already ends on "…" (one `wrapTextToWidth` clipped) gets no second one.
 */
function ellipsizeAtWord(
  text: string,
  maxWidth: number,
  fontSize: number,
  weight: OverlayTextWeight,
  letterSpacing: number,
): string {
  const words = text.split(' ')
  let fitted = ''
  for (let count = 1; count <= words.length; count++) {
    const kept = words.slice(0, count).join(' ').replace(/[\s,;:.–—-]+$/u, '')
    if (!kept.replace(/…+$/u, '').trim()) continue
    const candidate = kept.endsWith(ELLIPSIS) ? kept : kept + ELLIPSIS
    if (measureLineWidth(candidate, fontSize, weight, letterSpacing) > maxWidth) break
    fitted = candidate
  }
  return fitted
}

/**
 * Wrap + clamp to `maxLines`: content that would overflow the line budget is folded into a
 * trailing ellipsis on the last line (visible truncation beats silent loss — the old `.slice()`
 * dropped it invisibly). The remainder re-wraps into the last slot, so the ellipsis carries as
 * much of the tail as fits.
 *
 * ENG-2434 — the cut falls between words: staging Disco Jazz `ec2c2fdf` showed "Beyond / traditiona…".
 * 1. The last line ends on the most whole words of the rest that fit beside the "…".
 * 2. When not one does, the line before ends on the "…" instead ("Beyond…"): one line is given up
 *    to keep the words whole, never more.
 * 3. Failing both (a run with no spaces, as in Chinese or Japanese, or a word near the box's whole
 *    width), the last line is cut by character as before, so the cut always shows.
 */
export function wrapAndClampLines(
  text: string,
  maxWidth: number,
  fontSize: number,
  weight: OverlayTextWeight,
  maxLines: number,
  letterSpacing = 0,
): string[] {
  if (maxLines <= 0) return []
  const lines = wrapTextToWidth(text, maxWidth, fontSize, weight, letterSpacing)
  if (lines.length <= maxLines) return lines
  const kept = lines.slice(0, maxLines - 1)
  // The rest as the copy's own words: a wrapped line may hold a word `wrapTextToWidth` clipped to fit
  // ("traditio…"), and that clip is not a cut between words.
  const words = text.trim().replace(/\s+/g, ' ').split(' ')
  const tail = words.slice(kept.length ? kept.join(' ').split(' ').length : 0).join(' ')
  const last = ellipsizeAtWord(tail, maxWidth, fontSize, weight, letterSpacing)
  if (last) return [...kept, last]
  if (kept.length > 0) {
    const closing = ellipsizeAtWord(`${kept.at(-1)} ${tail}`, maxWidth, fontSize, weight, letterSpacing)
    if (closing) return [...kept.slice(0, -1), closing]
  }
  return [...kept, ellipsizeToWidth(tail, maxWidth, fontSize, weight, letterSpacing)]
}
