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
  /** Best-effort parse of the `## Metadata` table (key → value). */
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

  // Topics are emitted as `Topic A · Topic B · Topic C` per sysprompt, but
  // tolerate alternate separators (•, comma) since AI output drifts.
  const topics = topicsRaw
    ? topicsRaw
        .split(/\s*[·•,]\s*/)
        .map(t => t.trim())
        .filter(t => t.length > 0)
    : []

  return { audience, tone, topics, summary }
}
