/**
 * Render-time citation linking.
 *
 * The writer emits in-text citation markers — `⁽¹⁾`, `⁽²⁾`, sometimes `[1]` — as PLAIN TEXT
 * (see NO_MODEL_SOURCES_BLOCK_RULE in `./sources.ts`: the markers are the model's, the numbered
 * list underneath is ours). The server then appends the canonical footnote via
 * `formatSourceFootnote`:
 *
 *     \n\n---\nSources:\n1. Reuters — https://reuters.com/a
 *
 * Nothing in that string is a link. In Mission Control the operator cannot click a marker to see
 * what backs the sentence, and in a published WordPress post a crawler sees no relationship at all
 * between the claim and the outlet that supports it — the URLs are bare text inside a `<p>`.
 *
 * This module turns both halves into real links AT RENDER TIME ONLY. It takes markdown and returns
 * markdown, so the two renderers we own — `RichText` (Mission Control) and `markdownToHtml`
 * (WordPress) — each apply it at their own seam and produce anchors in their own way.
 *
 * ── Why not fix it in `formatSourceFootnote` ──
 * The canonical footnote string is load-bearing and must stay byte-identical:
 *   - `src/app/api/social/wordpress/publish/route.ts` dedupes the footnote by EXACT STRING
 *     (`markdown.includes(verifiedFootnote)`) — a linkified variant would append a second copy;
 *   - the publish-time claim check hashes the body it judged, and the server recomputes that hash;
 *   - `hasStructuralSourcesMarker` / `hasUntrustedSourcesMarker` match on the plain shape.
 * So the stored markdown keeps its current bytes and only the rendered output changes.
 */

import { STRUCTURAL_SOURCES_MARKER, SOURCES_MARKER } from './sources'

/** One parsed line of the appended footnote. */
export interface CitationEntry {
  /** 1-based number as written in the footnote — the number an in-text marker refers to. */
  number: number
  /** Visible label, e.g. `Reuters`. */
  label: string
  url: string
}

const SUPERSCRIPT_DIGITS = '⁰¹²³⁴⁵⁶⁷⁸⁹'

function superscriptToNumber(run: string): number {
  let digits = ''
  for (const ch of run) {
    const d = SUPERSCRIPT_DIGITS.indexOf(ch)
    if (d < 0) return NaN
    digits += String(d)
  }
  return digits ? Number(digits) : NaN
}

/**
 * In-text marker shapes, in priority order:
 *   1. `⁽¹⁾` — the parenthesised superscript the editorial guideline asks for.
 *   2. a bare superscript run (`¹`), but only after whitespace, punctuation or start-of-string.
 *      The lookbehind is what keeps `m²` and `CO²` out: a unit's exponent follows a letter, a
 *      citation marker follows the end of a clause.
 *   3. `[1]` — the bracketed form some guidelines use.
 */
const MARKER_PATTERN = new RegExp(
  `⁽([${SUPERSCRIPT_DIGITS}]+)⁾` +
    `|(?<![\\p{L}\\p{N}])([${SUPERSCRIPT_DIGITS}]+)` +
    `|\\[(\\d{1,2})\\]`,
  'gu',
)

/** Footnote line: `1. Reuters — https://reuters.com/a`. Greedy label, so a label containing an
 *  em dash still splits on the LAST one — the URL is the only field that cannot hold a space. */
const FOOTNOTE_LINE = /^(\d{1,2})\.\s+(.*\S)\s+—\s+(\S+)\s*$/

/** The same line after this module has already rewritten it. Recognised so a second pass reads the
 *  entry rather than wrapping the link in another link. */
const LINKED_FOOTNOTE_LINE = /^(\d{1,2})\.\s+\[(.*)\]\((\S+)\)\s*$/

/** `[` and `]` in a label would terminate the markdown link text early. */
function safeLinkText(text: string): string {
  return text.replace(/\[/g, '(').replace(/\]/g, ')')
}

/**
 * Split a body from its appended `---\nSources:` footnote and parse the numbered lines.
 *
 * Returns `null` when there is no structural footnote — a piece with no sources block has no link
 * targets, and guessing one from an in-text marker alone is how you publish an invented citation.
 */
export function parseCitationFootnote(
  markdown: string,
): { body: string; separator: string; lines: string[]; entries: CitationEntry[] } | null {
  const at = markdown.lastIndexOf(STRUCTURAL_SOURCES_MARKER)
  if (at < 0) return null

  const body = markdown.slice(0, at)
  const rest = markdown.slice(at)
  const listStart = rest.indexOf(SOURCES_MARKER) + SOURCES_MARKER.length
  const lines = rest.slice(listStart).split('\n')

  const entries: CitationEntry[] = []
  for (const line of lines) {
    const m = line.match(LINKED_FOOTNOTE_LINE) ?? line.match(FOOTNOTE_LINE)
    if (m) entries.push({ number: Number(m[1]), label: m[2], url: m[3] })
  }
  if (entries.length === 0) return null

  return { body, separator: rest.slice(0, listStart), lines, entries }
}

/**
 * Rewrite in-text markers as links to the source they cite.
 *
 * Markers whose number has no matching footnote entry are left exactly as they are — an unmatched
 * marker is a writer error, and pointing it at the nearest source would attribute a claim to an
 * outlet that never made it.
 */
function linkifyMarkers(body: string, byNumber: Map<number, CitationEntry>): string {
  return body.replace(MARKER_PATTERN, (match, wrapped, bare, bracketed, offset: number, whole: string) => {
    // Already inside a markdown link (`[⁽¹⁾](…)`) — this function is idempotent, which matters
    // because a body can be re-rendered from markdown that a previous pass produced.
    if (whole[offset - 1] === '[' && whole.slice(offset + match.length).startsWith('](')) return match

    const n = wrapped ? superscriptToNumber(wrapped)
      : bare ? superscriptToNumber(bare)
      : Number(bracketed)
    const entry = Number.isFinite(n) ? byNumber.get(n) : undefined
    if (!entry) return match

    return `[${match}](${entry.url})`
  })
}

/**
 * Turn a rendered body's citations into markdown links: every in-text marker points at the source
 * it cites, and every footnote line becomes a single link on its own visible text.
 *
 * Input with no parseable footnote is returned unchanged, so this is safe to call on ANY markdown
 * string — a chat reply, a caption, a body that was never research-derived.
 */
export function linkifyCitations(markdown: string): string {
  if (!markdown) return markdown
  const parsed = parseCitationFootnote(markdown)
  if (!parsed) return markdown

  const byNumber = new Map(parsed.entries.map((e) => [e.number, e]))
  const body = linkifyMarkers(parsed.body, byNumber)

  // Rewrite the numbered lines in place and pass anything else through untouched, so a footnote
  // that ever grows a trailing note is not silently truncated by this renderer.
  const lines = parsed.lines.map((line) => {
    if (LINKED_FOOTNOTE_LINE.test(line)) return line
    const m = line.match(FOOTNOTE_LINE)
    if (!m) return line
    // The URL stays in the visible text: the footnote is provenance, and an operator comparing a
    // piece against its sources reads the domain, not the outlet's display name.
    return `${m[1]}. [${safeLinkText(`${m[2]} — ${m[3]}`)}](${m[3]})`
  })

  return `${body}${parsed.separator}${lines.join('\n')}`
}
