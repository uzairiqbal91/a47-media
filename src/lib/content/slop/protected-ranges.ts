/**
 * ENG-126 U2 — protected regions, computed once (R7, KTD3).
 *
 * WHY MASKING RATHER THAN PER-RULE PARENT CHECKS (KTD3)
 * ----------------------------------------------------
 * The alternative is every rule remembering to ask "am I inside a block quote?" — 27 rules, 27
 * chances to forget, and block quotes are the trap because their text nodes are indistinguishable
 * from prose to a naive visitor. Here the protected set is computed ONCE and no rule can opt out of
 * it, because no rule ever sees the protected characters.
 *
 * THE TWO INVARIANTS THE SAFETY ARGUMENT RESTS ON — both stated, both tested
 * -------------------------------------------------------------------------
 *   1. MASKING IS LENGTH-PRESERVING. A shorter placeholder shifts every downstream offset and
 *      writes edits into the wrong characters. Silently.
 *   2. ANY MATCH INTERSECTING A PROTECTED RANGE IS DISCARDED, not spliced. The fill is a character
 *      no catalogue rule can match, but masking still FUSES the prose on either side of a protected
 *      region — a rule with a `[^.!?]{0,80}` bridge can match across the gap, and splicing that
 *      match would overwrite the protected text between them.
 *
 * Both are needed. Neither is sufficient.
 *
 * OFFSET ARITHMETIC IS VERIFIED, NOT ASSUMED
 * ------------------------------------------
 * Block ranges come from `marked`'s lexer by accumulating top-level `raw` lengths. That is exact on
 * this version — but if it ever stops being exact the offsets are wrong and a splice corrupts the
 * body. So the accumulation is checked against the source length and, on a mismatch, the WHOLE text
 * becomes one protected range: the filter then edits nothing rather than editing blind.
 */

import { marked } from 'marked'

import { STRUCTURAL_SOURCES_MARKER } from '../sources'

export type ProtectedRegionKind =
  | 'code-block'
  | 'inline-code'
  | 'block-quote'
  | 'quotation'
  | 'outlet-name'
  | 'link-target'
  | 'markup'
  | 'structural-sources'
  | 'compliance-disclaimer'
  | 'lexer-desync'

export interface ProtectedRange {
  readonly start: number
  readonly end: number
  readonly kind: ProtectedRegionKind
}

/**
 * The mask fill. NUL is not a word character, not whitespace, not punctuation any rule matches, and
 * not an em dash, curly quote, asterisk or hash — so no catalogue rule can match ON it. It can
 * still be matched THROUGH by a rule with a wildcard bridge, which is what invariant 2 is for.
 */
export const MASK_FILL = '\u0000'

export interface ProtectedRangeInput {
  readonly text: string
  /**
   * R10 — the compliance disclaimer's exact strings, from `extractDisclaimerBlock(content)`.
   *
   * REQUIRED, not optional, and that is the enforcement. R10 is unconditional and no House Lens
   * declaration reaches it, so a caller must not be able to lose the protection by forgetting an
   * argument. Passing `[]` is a statement that this piece carries no disclaimer; omitting it is a
   * type error.
   */
  readonly disclaimerTexts: readonly string[]
  /**
   * R7 — source and outlet names from the piece's cited sources. Required for the same reason:
   * "Reuters", "The Edge" and "Berita Harian" are entities, and a rule that edits one has changed
   * an attribution.
   */
  readonly outletNames: readonly string[]
}

function push(out: ProtectedRange[], start: number, end: number, kind: ProtectedRegionKind): void {
  if (end > start) out.push({ start, end, kind })
}

/** Escape a literal for use inside a RegExp. */
function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function eachMatch(re: RegExp, text: string, fn: (m: RegExpExecArray) => void): void {
  const rx = new RegExp(re.source, re.flags.includes('g') ? re.flags : `${re.flags}g`)
  rx.lastIndex = 0
  let m: RegExpExecArray | null
  while ((m = rx.exec(text)) !== null) {
    fn(m)
    if (m.index === rx.lastIndex) rx.lastIndex++
  }
}

/** Block-level ranges from the lexer: fenced/indented code and block quotes. */
function blockRanges(text: string): ProtectedRange[] {
  const out: ProtectedRange[] = []
  let tokens: ReturnType<typeof marked.lexer>
  try {
    tokens = marked.lexer(text)
  } catch {
    // A lexer failure means we cannot say where the protected regions are. Fail closed.
    return [{ start: 0, end: text.length, kind: 'lexer-desync' }]
  }

  let offset = 0
  for (const token of tokens) {
    const raw = (token as { raw?: string }).raw ?? ''
    if (token.type === 'code' || token.type === 'blockquote') {
      push(out, offset, offset + raw.length, token.type === 'code' ? 'code-block' : 'block-quote')
    }
    offset += raw.length
  }

  // The accumulation must land exactly on the end of the source. If it does not, every offset above
  // is suspect and a splice would write into the wrong characters.
  if (offset !== text.length) {
    return [{ start: 0, end: text.length, kind: 'lexer-desync' }]
  }
  return out
}

/**
 * Compute every region R7 names.
 *
 * Ranges may overlap and are returned unsorted-by-kind but sorted by start; callers ask
 * `intersectsProtected`, never "which range am I in".
 */
export function computeProtectedRanges(input: ProtectedRangeInput): ProtectedRange[] {
  const { text } = input
  const out: ProtectedRange[] = []

  const blocks = blockRanges(text)
  if (blocks.some((r) => r.kind === 'lexer-desync')) return blocks
  out.push(...blocks)

  // Inline code. Backticks inside a fenced block are already covered by the block range.
  eachMatch(/`[^`\n]+`/g, text, (m) => push(out, m.index, m.index + m[0].length, 'inline-code'))

  // Link targets: the `(url)` half of a markdown link, autolinks, and bare URLs. The link TEXT is
  // deliberately left editable — R7 protects the target, not the prose around it.
  eachMatch(/\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g, text, (m) => push(out, m.index, m.index + m[0].length, 'link-target'))
  eachMatch(/<https?:\/\/[^>\s]+>/g, text, (m) => push(out, m.index, m.index + m[0].length, 'link-target'))
  eachMatch(/\bhttps?:\/\/[^\s<>)\]]+/g, text, (m) => push(out, m.index, m.index + m[0].length, 'link-target'))
  // Bare domains — a rule that edits `bernama.com.my` has changed a link target in substance.
  eachMatch(/\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|net|org|my|ae|pk|gov|edu|co|io|sa|qa)(?:\.[a-z]{2})?\b/gi, text, (m) =>
    push(out, m.index, m.index + m[0].length, 'link-target'),
  )

  // Verbatim quotations. Bounded and single-paragraph so an unbalanced quote mark cannot swallow a
  // whole piece — an over-wide protected range is a silent no-op filter, which reads as success.
  eachMatch(/"[^"\n]{1,400}"/g, text, (m) => push(out, m.index, m.index + m[0].length, 'quotation'))
  eachMatch(/“[^”\n]{1,400}”/g, text, (m) => push(out, m.index, m.index + m[0].length, 'quotation'))

  // SSML and production markup: tags, bracketed cues, all-caps parentheticals.
  eachMatch(/<\/?[a-z][^>\n]{0,120}>/gi, text, (m) => push(out, m.index, m.index + m[0].length, 'markup'))
  eachMatch(/\[[A-Za-z][^\]\n]{0,60}\](?!\()/g, text, (m) => push(out, m.index, m.index + m[0].length, 'markup'))
  eachMatch(/\((?:[A-Z][A-Z ]{2,40})\)/g, text, (m) => push(out, m.index, m.index + m[0].length, 'markup'))

  // Outlet and source names, supplied by the caller from the piece's own cited sources.
  for (const name of input.outletNames) {
    const trimmed = name.trim()
    if (trimmed.length < 2) continue
    eachMatch(new RegExp(`\\b${escapeRegex(trimmed)}\\b`, 'g'), text, (m) =>
      push(out, m.index, m.index + m[0].length, 'outlet-name'),
    )
  }

  // R10 — the compliance disclaimer. Matched literally: this is the one exemption no declaration
  // reaches, so it keys on the exact injected string rather than on a guess about what a disclaimer
  // looks like.
  for (const disclaimer of input.disclaimerTexts) {
    const trimmed = disclaimer.trim()
    if (trimmed.length < 4) continue
    eachMatch(new RegExp(escapeRegex(trimmed), 'g'), text, (m) =>
      push(out, m.index, m.index + m[0].length, 'compliance-disclaimer'),
    )
  }

  // The structural Sources footnote, to the end of the body. Keyed on the STRUCTURAL marker — the
  // bare `Sources:` substring matched `🔗 Sources: link in bio` in model prose and is documented in
  // `sources.ts` as unsafe as a guard.
  const footnoteAt = text.indexOf(STRUCTURAL_SOURCES_MARKER)
  if (footnoteAt !== -1) push(out, footnoteAt, text.length, 'structural-sources')

  return out.sort((a, b) => a.start - b.start || a.end - b.end)
}

/** Length-preserving mask (KTD3 invariant 1). */
export function maskProtected(text: string, ranges: readonly ProtectedRange[]): string {
  if (ranges.length === 0) return text
  // Code UNITS, not code points. Every offset in this feature comes from `RegExp.exec` and
  // `String.indexOf`, which are code-unit based; splitting by code point (`Array.from`) would
  // disagree with them the first time an emoji appears above the BMP.
  const units = text.split('')
  for (const range of ranges) {
    for (let i = Math.max(0, range.start); i < Math.min(units.length, range.end); i++) {
      units[i] = MASK_FILL
    }
  }
  const masked = units.join('')
  /* istanbul ignore next — the invariant this module exists to hold */
  if (masked.length !== text.length) {
    throw new Error('masking changed the text length — every downstream offset would be wrong')
  }
  return masked
}

/** KTD3 invariant 2: does `[start, end)` touch any protected range? */
export function intersectsProtected(start: number, end: number, ranges: readonly ProtectedRange[]): boolean {
  return ranges.some((r) => start < r.end && end > r.start)
}

/** The range a span intersects, for the change record. */
export function intersectingKind(
  start: number,
  end: number,
  ranges: readonly ProtectedRange[],
): ProtectedRegionKind | undefined {
  return ranges.find((r) => start < r.end && end > r.start)?.kind
}
