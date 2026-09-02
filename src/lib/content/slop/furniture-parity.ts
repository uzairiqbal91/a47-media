/**
 * ENG-250 (U14) — the deterministic furniture-fidelity gate on every enforcement rewrite.
 *
 * WHY FURNITURE, NOT DICTION
 * --------------------------
 * The voice-fidelity baseline (`scripts/evidence/2026-08-07-voice-fidelity-baseline.md`) fired its
 * middle branch — p = 75%/70%, kappa 0.625 — so every rewrite must pass a fidelity check before it
 * replaces the original. The same run SHARPENED what the detectable gap is made of: the judge's
 * stated cues were dominated by PRODUCTION FURNITURE — superscript citations, bilingual blocks,
 * CMS artifacts, formatting — not diction; where the client's copy was plain prose the judge sat
 * at chance. A fidelity check tuned on diction alone would not guard the axis this instrument
 * measured, so this gate is structural: it compares the furniture a piece carries before and
 * after a rewrite, deterministically, and any regression rejects the pass.
 *
 * WHAT IT COMPARES (every dimension is a set/sequence equality, no model calls)
 * ---------------------------------------------------------------------------
 *   - figures / quotations / attributions / factDiff-numbers — `judgedContentMoved` from
 *     `judged-content.ts`, the SIGN-CORRECT comparator (KTD16). Reused, never twinned: the
 *     amendment history of the parity prereg is a catalogue of what twin extractors cost.
 *   - the LINK set — markdown links as anchor→target pairs plus bare URLs. This also closes the
 *     prereg's defect 3 from the attribution side: `[KITCO](url)` → `[CNBC](url)` hides from the
 *     attribution arm behind its own `(?!\()` lookahead, but it is a changed link pair here.
 *   - citation / superscript markers — Unicode superscripts, `[^n]` footnote refs, `[n]` numeric
 *     brackets. The baseline named superscript source citations as a discriminating habit; a
 *     rewrite that drops one has moved the piece toward "ours".
 *   - heading structure — the ordered (level, text) sequence, not a count: a renamed or reordered
 *     heading is a structural change even at equal counts.
 *   - blockquote and fence line counts.
 *
 * FAIL-SAFE DIRECTION
 * -------------------
 * Over-reporting here rejects a good pass, and the loop then ships the ORIGINAL — an enforcement
 * opportunity forgone, never a damaged piece. That asymmetry is why broad extractors are correct
 * in this seat even where they would be false-alarm-prone as measurement instruments.
 */

import { judgedContentMoved } from './judged-content'

/**
 * Markdown inline links as `anchor|target`, plus bare URLs, sorted.
 *
 * EXPORTED for `guideline-repair-fidelity.ts` (§15 U3), which pins the same dimension on a
 * different kind of rewrite. Shared rather than twinned: the amendment history of the parity
 * prereg is a catalogue of what twin extractors cost, and a link arm that normalises `?utm=` on
 * one side and not the other reports a change nobody made.
 */
export function linkSet(text: string): string[] {
  const out: string[] = []
  const inline = /\[([^\]]*)\]\(([^)\s]+)(?:\s[^)]*)?\)/g
  let m: RegExpExecArray | null
  while ((m = inline.exec(text)) !== null) out.push(`${m[1]!.trim().toLowerCase()}|${m[2]!}`)
  // Bare URLs outside markdown targets: strip inline links first so a target is not double-counted.
  const withoutInline = text.replace(inline, ' ')
  for (const url of withoutInline.match(/(?:https?:\/\/|www\.)[^\s"'<>)]+/gi) ?? []) {
    out.push(url.replace(/[.,;:!?]+$/, ''))
  }
  return out.sort()
}

/**
 * Unicode superscripts, `[^n]` footnote refs, and `[n]` numeric bracket citations, sorted.
 *
 * EXPORTED for `guideline-repair-fidelity.ts` (§15 U3) — same shared-not-twinned reasoning as
 * {@link linkSet}. Daman Markets' §15 requires a superscript marker on every factual claim, so a
 * repair that silently drops one breaks the client's own stated rule while satisfying another.
 */
export function citationMarkers(text: string): string[] {
  const out: string[] = []
  for (const sup of text.match(/[⁰¹²³⁴⁵⁶⁷⁸⁹]+/g) ?? []) out.push(`sup:${sup}`)
  for (const ref of text.match(/\[\^[^\]]+\]/g) ?? []) out.push(`ref:${ref}`)
  for (const num of text.match(/\[\d{1,3}\](?!\()/g) ?? []) out.push(`num:${num}`)
  return out.sort()
}

/**
 * The ordered heading sequence: level and text, in document order.
 *
 * EXPORTED for `article-shape.ts` (ENG-314) — the chat-reply shape detector counts headings, and
 * counting them with a second regex is how two counters drift apart. Pure and total: a regex over
 * a string, no parse, so arbitrary chat text cannot make it throw.
 */
export function headingSequence(text: string): string[] {
  const out: string[] = []
  for (const m of text.matchAll(/^[ \t]*(#{1,6})[ \t]+(.+?)[ \t]*$/gm)) {
    out.push(`${m[1]!.length}|${m[2]!.trim()}`)
  }
  return out
}

/**
 * Blockquote CONTENT, per block, in document order — whitespace-normalized (#542 review F4).
 *
 * A line COUNT was the original comparison, and a count is content-blind: a rewrite that edits the
 * text inside a quotation block — quoted material, the thing the preservation instruction most
 * explicitly protects — kept the count intact and sailed through. Contiguous `>`-prefixed lines
 * form one block; the marker is stripped and inner whitespace folded, so re-wrapping the same
 * quote across lines stays quiet while a changed word fires.
 */
function blockquoteBlocks(text: string): string[] {
  const blocks: string[] = []
  let current: string[] = []
  for (const line of text.split('\n')) {
    if (/^[ \t]*>/.test(line)) {
      current.push(line.replace(/^[ \t]*>[ \t]?/, ''))
    } else if (current.length > 0) {
      blocks.push(current.join(' ').replace(/\s+/g, ' ').trim())
      current = []
    }
  }
  if (current.length > 0) blocks.push(current.join(' ').replace(/\s+/g, ' ').trim())
  return blocks
}

/**
 * Fenced-block CONTENT, per block, in document order (#542 review F4) — same count-blindness fix
 * as blockquotes. The fence lines themselves are excluded (an info-string rename is not a content
 * change); an unterminated fence contributes everything after it, the conservative reading.
 */
function fencedBlocks(text: string): string[] {
  const blocks: string[] = []
  let current: string[] | null = null
  for (const line of text.split('\n')) {
    if (/^[ \t]*(?:`{3,}|~{3,})/.test(line)) {
      if (current === null) {
        current = []
      } else {
        blocks.push(current.join('\n').replace(/\s+/g, ' ').trim())
        current = null
      }
    } else if (current !== null) {
      current.push(line)
    }
  }
  if (current !== null) blocks.push(current.join('\n').replace(/\s+/g, ' ').trim())
  return blocks
}

/**
 * List items as `marker-kind|content`, in document order (#542 review F7). Lists are never
 * flagged by the four rules (`paragraphsOf` excludes list items), so a rewrite has no licence to
 * touch one — strictness here costs nothing legitimate. The marker KIND (bullet vs ordered)
 * matters and the ordinal value does not: renumbering `1./2.` to `1./3.` is a rendering detail,
 * converting a bullet list to an ordered one is a structure change.
 */
function listItems(text: string): string[] {
  const out: string[] = []
  for (const m of text.matchAll(/^[ \t]*([-*+]|\d{1,3}[.)])[ \t]+(.+?)[ \t]*$/gm)) {
    const kind = /^\d/.test(m[1]!) ? 'ordered' : 'bullet'
    out.push(`${kind}|${m[2]!.replace(/\s+/g, ' ')}`)
  }
  return out
}

/**
 * Emphasis token counts (#542 review F7): bold segments and inline-emphasis markers. The
 * voice-fidelity baseline's whole point is that formatting habits ARE the detectable voice — a
 * rewrite that strips a client's bold label leads has moved the piece toward "ours" even with
 * every word intact. Counts, not spans: emphasis legitimately rides inside flagged sentences the
 * loop rewrites, so demanding byte-stable spans would reject nearly every good pass; demanding
 * the same NUMBER of bold/italic segments keeps the habit without pinning the prose.
 */
function emphasisCounts(text: string): string {
  const bold = (text.match(/\*\*[^*\n]+\*\*|__[^_\n]+__/g) ?? []).length
  const stripped = text.replace(/\*\*[^*\n]+\*\*|__[^_\n]+__/g, '')
  const italic = (stripped.match(/(?<![\w*])\*[^*\n]+\*(?![\w*])|(?<![\w_])_[^_\n]+_(?![\w_])/g) ?? []).length
  return `bold:${bold}|italic:${italic}`
}

function sameList(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i])
}

/**
 * Every furniture dimension that regressed between `before` and `after`. Empty = the rewrite kept
 * the piece's furniture intact as far as this gate can see.
 *
 * The names are stable strings — they land verbatim in the enforcement record's
 * `rejectedReasons`, and the parity re-measurement groups by them.
 */
export function furnitureRegressions(before: string, after: string): string[] {
  const moved: string[] = [...judgedContentMoved(before, after)]
  if (!sameList(linkSet(before), linkSet(after))) moved.push('links')
  if (!sameList(citationMarkers(before), citationMarkers(after))) moved.push('citation-markers')
  if (!sameList(headingSequence(before), headingSequence(after))) moved.push('headings')
  if (!sameList(blockquoteBlocks(before), blockquoteBlocks(after))) moved.push('blockquotes')
  if (!sameList(fencedBlocks(before), fencedBlocks(after))) moved.push('fences')
  if (!sameList(listItems(before), listItems(after))) moved.push('list-items')
  if (emphasisCounts(before) !== emphasisCounts(after)) moved.push('emphasis')
  return moved
}
