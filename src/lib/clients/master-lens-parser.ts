/**
 * Pure parser that extracts structured data from a validated Master House
 * Lens markdown document.
 *
 * The structural gate is `validateMasterLensStructure` — by the time we call
 * this parser we know all required components exist. The parser is
 * intentionally defensive (never throws) so a malformed-but-validator-passing
 * document still produces reasonable defaults rather than crashing the route.
 *
 * Downstream consumers (writer agents, lens-version display) only see the 6
 * LensData fields. The parser also surfaces master-only extras (Card Summary,
 * signature quotes, fidelity sample, metadata table) so the editor UI and
 * PDF view can render them without re-parsing the prose.
 */

import { REQUIRED_H2_SECTIONS } from './master-lens-validator'

const SECTION_KEYS = [
  'brand_voice',
  'target_audience',
  'topics_covered',
  'tone_style',
  'editorial_perspective',
  'content_goals',
] as const

type SectionKey = (typeof SECTION_KEYS)[number]

/** Map H2 section name → LensData key. */
const SECTION_NAME_TO_KEY: Record<string, SectionKey> = {
  'Brand Voice & Personality': 'brand_voice',
  'Target Audience': 'target_audience',
  'Topics Covered': 'topics_covered',
  'Tone & Style': 'tone_style',
  'Editorial Perspective': 'editorial_perspective',
  'Content Goals': 'content_goals',
}

export interface ParsedMaster {
  /**
   * The 6 LensData fields the writer agent consumes. Each value is the
   * concatenated paragraph text under the corresponding H2, with the
   * leading signature-quote blockquote stripped.
   */
  lensData: {
    brand_voice: string
    target_audience: string
    topics_covered: string
    tone_style: string
    editorial_perspective: string
    content_goals: string
  }
  /** Card Summary bullets parsed from the `> **Card Summary**` blockquote. */
  cardSummary: {
    audience: string
    tone: string
    topics: string[]
    summary: string
  } | null
  /** Map of section name → verbatim signature quote, when present. */
  signatureQuotes: Record<string, string>
  /** Paragraph text under `## Voice Fidelity Sample`. */
  fidelitySample: string
  /**
   * Paragraph text under `## Additional Context & Guardrails` if present
   * (introduced by the May 2026 prompt update). `null` for legacy lenses
   * generated under the old prompt that lack this section.
   */
  additionalContext: string | null
  /**
   * Best-effort parse of the `## Metadata` table (key → value). Empty object
   * for new-format lenses where the Metadata block was dropped (May 2026).
   * Retained for backward-compat with legacy lenses.
   */
  metadataTable: Record<string, string>
  /** Pulled from the `Conflicts resolved (samples won)` metadata row. */
  conflictsResolvedSamplesWon: number
}

/**
 * Parse a master-lens markdown document into structured data. Defensive on
 * every step — missing sections produce empty strings, not exceptions.
 */
export function parseMasterMarkdown(markdown: string): ParsedMaster {
  const sections = splitIntoH2Sections(markdown)

  const lensData = {
    brand_voice: '',
    target_audience: '',
    topics_covered: '',
    tone_style: '',
    editorial_perspective: '',
    content_goals: '',
  }
  const signatureQuotes: Record<string, string> = {}

  for (const section of sections) {
    const key = SECTION_NAME_TO_KEY[section.title]
    if (!key) continue

    const { quote, body } = splitOutLeadingQuote(section.body)
    lensData[key] = body
    if (quote) signatureQuotes[section.title] = quote
  }

  const fidelitySample =
    sections.find(s => s.title === 'Voice Fidelity Sample')?.body ?? ''
  // Fidelity sample is wrapped in a blockquote in the sysprompt template; we
  // strip the `> ` prefix so consumers see plain prose.
  const fidelitySamplePlain = stripBlockquotePrefix(fidelitySample)

  // Additional Context & Guardrails — new-format only; null when absent.
  const additionalContextSection = sections.find(
    s => s.title === 'Additional Context & Guardrails'
  )
  const additionalContext = additionalContextSection
    ? additionalContextSection.body.trim() || null
    : null

  const metadataSection = sections.find(s => s.title === 'Metadata')
  const metadataTable = metadataSection
    ? parseMetadataTable(metadataSection.body)
    : {}

  const conflictsRaw =
    metadataTable['Conflicts resolved (samples won)'] ??
    metadataTable['Conflicts Resolved (Samples Won)']
  const conflictsResolvedSamplesWon = parseConflictsCounter(conflictsRaw)

  const cardSummary = parseCardSummary(markdown)

  return {
    lensData,
    cardSummary,
    signatureQuotes,
    fidelitySample: fidelitySamplePlain,
    additionalContext,
    metadataTable,
    conflictsResolvedSamplesWon,
  }
}

interface H2Section {
  title: string
  body: string
}

/**
 * Walk the markdown line-by-line collecting `## TITLE` headers and their body
 * text. Each section's body runs from the line after the header until the
 * next `## ` header (or end of document).
 */
function splitIntoH2Sections(markdown: string): H2Section[] {
  const lines = markdown.split('\n')
  const sections: H2Section[] = []
  let current: H2Section | null = null

  for (const line of lines) {
    const match = /^##\s+(.+?)\s*$/.exec(line)
    if (match) {
      // Skip H3+ (`### Foo`) — the regex requires exactly 2 hashes followed by
      // whitespace, but we also need to guard against the input being weirder.
      if (current) sections.push(current)
      current = { title: match[1], body: '' }
      continue
    }
    if (current) {
      current.body += (current.body ? '\n' : '') + line
    }
  }
  if (current) sections.push(current)

  // Trim trailing horizontal rules and whitespace from each body — the
  // sysprompt template uses `---` separators between sections.
  for (const s of sections) {
    s.body = s.body
      .replace(/^\s*---\s*$/gm, '')
      .trim()
  }

  return sections
}

/**
 * The master sysprompt prefixes each section with a verbatim quote blockquote:
 *
 *   > "Quote text here."
 *   > — Editorial Owner, onboarding interview
 *
 *   Paragraph text follows...
 *
 * This helper strips the leading blockquote (if present) and returns it as
 * the `quote` field. If the section opens with non-quote prose, returns the
 * body unchanged and `quote = ''`.
 */
function splitOutLeadingQuote(body: string): { quote: string; body: string } {
  const lines = body.split('\n')
  let i = 0
  while (i < lines.length && lines[i].trim() === '') i++

  if (i >= lines.length || !lines[i].startsWith('>')) {
    return { quote: '', body: body.trim() }
  }

  const quoteLines: string[] = []
  while (i < lines.length && lines[i].startsWith('>')) {
    quoteLines.push(lines[i])
    i++
  }

  // Skip any blank lines between the blockquote and the prose.
  while (i < lines.length && lines[i].trim() === '') i++

  const prose = lines.slice(i).join('\n').trim()
  const quote = extractVerbatimQuote(quoteLines.join('\n'))
  return { quote, body: prose }
}

/**
 * Pull the verbatim quote out of a blockquote that may include an attribution
 * line. Strips the `>` prefix, `_` italic markers, and surrounding quotes
 * (curly or straight). Falls back to the raw stripped text if no quote
 * delimiters are found.
 */
function extractVerbatimQuote(blockquote: string): string {
  const firstLine = blockquote.split('\n')[0] ?? ''
  let stripped = firstLine
    .replace(/^>\s*/, '')
    .replace(/^_+|_+$/g, '')
    .trim()

  // Match plain or curly quotes around the entire string.
  const quoted = /^[“"](.+?)[”"]$/.exec(stripped)
  if (quoted) return quoted[1].trim()

  return stripped
}

/** Strip a leading `> ` from each line so consumers see plain prose. */
function stripBlockquotePrefix(body: string): string {
  return body
    .split('\n')
    .map(line => line.replace(/^>\s?/, ''))
    .join('\n')
    .trim()
}

/**
 * Parse a markdown table body into a `{ key: value }` map. Skips the header
 * row (any row whose value column matches `---` for the separator).
 */
function parseMetadataTable(body: string): Record<string, string> {
  const table: Record<string, string> = {}
  const lines = body.split('\n')

  for (const line of lines) {
    if (!line.includes('|')) continue
    // Split on `|` and trim each cell. The first and last cells will often be
    // empty (`| foo | bar |` → `['', ' foo ', ' bar ', '']`).
    const cells = line.split('|').map(c => c.trim())
    const nonEmpty = cells.filter(c => c.length > 0)
    if (nonEmpty.length < 2) continue

    const key = nonEmpty[0]
    const value = nonEmpty[1]
    // Skip the header separator (`|---|---|` becomes nonEmpty = ['---','---']).
    if (/^[-:]+$/.test(key) || /^[-:]+$/.test(value)) continue
    // Skip the literal header row "Field | Value".
    if (key.toLowerCase() === 'field' && value.toLowerCase() === 'value') {
      continue
    }
    table[key] = value
  }

  return table
}

function parseConflictsCounter(value: string | undefined): number {
  if (!value) return 0
  const match = /\d+/.exec(value)
  if (!match) return 0
  const n = parseInt(match[0], 10)
  return Number.isFinite(n) ? n : 0
}

/**
 * Parse the Card Summary blockquote. The sysprompt emits:
 *
 *   > **Card Summary**
 *   > - **Tone:** 2-3 words
 *   > - **Topics:** Topic A · Topic B · Topic C
 *   > - **Audience:** one line
 *   > - **Editorial perspective:** one phrase
 *   > - **Primary success metric:** behavioural outcome
 *   > - **Summary:** value prop
 *
 * Returns null if we can't find the heading or extract a usable shape.
 */
function parseCardSummary(markdown: string): ParsedMaster['cardSummary'] {
  const allLines = markdown.split('\n')

  // Find the `> **Card Summary**` heading.
  const headingIndex = allLines.findIndex(line =>
    /^>\s*\*\*Card Summary\*\*\s*$/.test(line)
  )
  if (headingIndex < 0) return null

  // Collect every consecutive blockquote line that follows the heading.
  const bulletLines: string[] = []
  for (let i = headingIndex + 1; i < allLines.length; i++) {
    if (!allLines[i].startsWith('>')) break
    bulletLines.push(allLines[i])
  }

  const lines = bulletLines
    .map(l => l.replace(/^>\s?/, '').trim())
    .filter(l => l.length > 0)

  const findField = (label: string): string => {
    const re = new RegExp(
      `^-\\s+\\*\\*${label}:?\\*\\*\\s*(.+)$`,
      'i'
    )
    for (const line of lines) {
      const m = re.exec(line)
      if (m) return m[1].trim()
    }
    return ''
  }

  const tone = findField('Tone')
  const audience = findField('Audience')
  const topicsRaw = findField('Topics')
  const summary = findField('Summary')

  if (!tone && !audience && !topicsRaw && !summary) return null

  const topics = splitTopics(topicsRaw)

  return { audience, tone, topics, summary }
}

/**
 * `Topic A · Topic B · Topic C` → three topics, WITHOUT cutting through a bracketed list.
 *
 * ── The bug this replaces ──
 *
 * The separator per sysprompt is `·`. A comma was added to the alternation to "tolerate alternate
 * separators since AI output drifts", and that is reasonable right up to the moment a model uses
 * commas AND writes a topic containing its own comma-separated examples. A47 News's live lens is
 * exactly that case:
 *
 *   emitted:  UAE expat life, Money (remittances, gold), Cultural events (cricket, football),
 *             Daily logistics (visa, commute, rent)
 *
 *   stored:   ["UAE expat life", "Money (remittances", "gold)", "Cultural events (cricket",
 *              "football)", "Daily logistics (visa", "commute", "rent)"]
 *
 * Four topics became eight fragments, three of which — `gold)`, `football)`, `rent)` — are not
 * topics at all.
 *
 * ── Why nobody noticed for months ──
 *
 * `beatFromLensPayload` rejoins the array with `', '` to build the beat, which reconstructs the
 * ORIGINAL STRING exactly. The damage is invisible to every current consumer and appears the moment
 * anything treats an element as a standalone label — a chip list, a filter, a per-topic count.
 * ENG-599 nearly built such a filter, which is how this surfaced.
 *
 * ── Depth counting, and what happens to unbalanced input ──
 *
 * A separator only splits at bracket depth 0. An unclosed `(` therefore swallows the rest of the
 * line into one long topic. That is deliberately the failure we prefer: one over-long topic still
 * rejoins to the right string and still reads correctly, whereas shredding invents topics that were
 * never written.
 */
export function splitTopics(raw: string): string[] {
  if (!raw) return []
  const out: string[] = []
  let current = ''
  let depth = 0
  for (const ch of raw) {
    if (ch === '(' || ch === '[') depth += 1
    else if (ch === ')' || ch === ']') depth = Math.max(0, depth - 1)
    else if (depth === 0 && (ch === '·' || ch === '•' || ch === ',')) {
      out.push(current)
      current = ''
      continue
    }
    current += ch
  }
  out.push(current)
  return out.map((t) => t.trim()).filter((t) => t.length > 0)
}

/**
 * Repair a topics array that an earlier parse shredded. Pure, and the SAME function as the fix.
 *
 * Rejoining with `', '` is not a guess: it is precisely what `beatFromLensPayload` already does to
 * turn this array back into the beat, so the joined string is the one the model actually emitted.
 * Re-splitting it with the corrected {@link splitTopics} therefore reproduces the topics that
 * SHOULD have been stored, rather than applying a second, differently-wrong rule to bad data.
 *
 * An array that was never damaged round-trips through this unchanged, which is what makes it safe
 * to run over every row rather than only the ones a detector flags.
 */
export function repairTopics(topics: readonly string[]): string[] {
  return splitTopics(topics.map((t) => t.trim()).filter(Boolean).join(', '))
}

// ─────────────────────────────────────────────────────────────────────────────
// Section slicers — used by MasterLensCards (U6) for slice-by-H2 inline edit.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Sentinel section name representing the Card Summary blockquote at the top
 * of a master lens (which lives BEFORE the first H2, not under an H2 itself).
 */
export const CARD_SUMMARY_SECTION = '__cardSummary__'

/**
 * Error thrown by `replaceSectionSlice` when the proposed new slice contains
 * a markdown `## H2` line. This would silently re-partition section boundaries
 * on the next round-trip — the card editor surfaces this as an inline error
 * so the AM can fix their text without losing it.
 */
export class SliceContainsH2Error extends Error {
  constructor() {
    super('Section bodies cannot contain `##` lines — use bold or `###` for subheadings.')
    this.name = 'SliceContainsH2Error'
  }
}

/**
 * Extract the markdown slice for the named section from the full document.
 *
 * For regular H2 sections: returns the content AFTER the `## <name>` header
 * line, up to (but not including) the next `## ` line or end of document.
 * Does NOT include the header itself.
 *
 * For `CARD_SUMMARY_SECTION`: returns the contiguous `>`-prefixed blockquote
 * at the top of the document (everything before the first `## ` line).
 *
 * Returns `null` if the section is not found.
 *
 * Example: `getSectionSlice('## A\nfoo\n## B\nbar', 'A')` → `'foo\n'`
 */
export function getSectionSlice(
  markdown: string,
  sectionName: string
): string | null {
  if (sectionName === CARD_SUMMARY_SECTION) {
    return getCardSummarySlice(markdown)
  }

  const headerRegex = makeH2HeaderRegex(sectionName)
  const headerMatch = headerRegex.exec(markdown)
  if (!headerMatch) return null

  const startOfBody = headerMatch.index + headerMatch[0].length
  // Skip the trailing newline after the header line if present.
  const bodyStart =
    markdown[startOfBody] === '\n' ? startOfBody + 1 : startOfBody

  // Find the next `## ` boundary. The regex has no `g`/`y` flag so
  // `lastIndex` is not consulted by `.exec()` — no reset needed.
  const nextHeader = /^##\s+/m
  const remainder = markdown.slice(bodyStart)
  const nextMatch = nextHeader.exec(remainder)
  const bodyEnd = nextMatch ? bodyStart + nextMatch.index : markdown.length

  return markdown.slice(bodyStart, bodyEnd)
}

/**
 * Replace the slice for the named section with `newSlice`, preserving the
 * `## <name>` header line and every other section verbatim.
 *
 * Throws `SliceContainsH2Error` if `newSlice` contains any `^## ` line. This
 * prevents silent data corruption when an AM pastes quoted client content
 * (e.g., into Voice Fidelity Sample) that happens to contain markdown-style
 * `## Heading` lines — those would silently re-partition the section
 * boundaries on the next round-trip.
 *
 * Throws `Error` if the section is not found.
 */
export function replaceSectionSlice(
  markdown: string,
  sectionName: string,
  newSlice: string
): string {
  // Guard against `## ` lines in the new slice — would re-partition boundaries.
  if (/^##\s+/m.test(newSlice)) {
    throw new SliceContainsH2Error()
  }

  if (sectionName === CARD_SUMMARY_SECTION) {
    return replaceCardSummarySlice(markdown, newSlice)
  }

  const headerRegex = makeH2HeaderRegex(sectionName)
  const headerMatch = headerRegex.exec(markdown)
  if (!headerMatch) {
    throw new Error(`Section not found: ${sectionName}`)
  }

  const startOfBody = headerMatch.index + headerMatch[0].length
  const bodyStart =
    markdown[startOfBody] === '\n' ? startOfBody + 1 : startOfBody

  const nextHeader = /^##\s+/m
  const remainder = markdown.slice(bodyStart)
  const nextMatch = nextHeader.exec(remainder)
  const bodyEnd = nextMatch ? bodyStart + nextMatch.index : markdown.length

  return markdown.slice(0, bodyStart) + newSlice + markdown.slice(bodyEnd)
}

function makeH2HeaderRegex(sectionName: string): RegExp {
  const escaped = sectionName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`^##\\s+${escaped}\\s*$`, 'm')
}

/**
 * The Card Summary slice is the contiguous block at the top of the document
 * (everything before the first `## ` line). It typically contains the H1, the
 * `> **Card Summary**` blockquote, and possibly a horizontal rule.
 */
function getCardSummarySlice(markdown: string): string | null {
  const firstH2 = /^##\s+/m.exec(markdown)
  if (!firstH2) return markdown // No H2s at all — whole doc is the "preamble".
  return markdown.slice(0, firstH2.index)
}

function replaceCardSummarySlice(markdown: string, newSlice: string): string {
  const firstH2 = /^##\s+/m.exec(markdown)
  if (!firstH2) return newSlice
  return newSlice + markdown.slice(firstH2.index)
}
