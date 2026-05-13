/**
 * Section slicer for Sample House Lens markdown (U3).
 *
 * Sample lenses use H1 (`# Section Name`) section headers, not H2 — see the
 * `SAMPLE_EXTRACTION_PROMPT` system prompt. This module provides the same
 * "slice by heading, replace by heading" primitives as `master-lens-parser`,
 * but tuned to `^#\s+` boundaries and without the master-lens-specific
 * Card Summary / Definitive concepts.
 *
 * Used by:
 *   - `SampleLensCards` (the in-place section editor)
 *   - `POST /api/clients/[workspaceId]/sample-lens/[lensId]/save` (server-side
 *     CAS apply)
 */

/**
 * Error thrown by `replaceSampleSectionSlice` when the new slice contains an
 * H1 line. This would silently re-partition section boundaries on the next
 * round-trip — the card editor surfaces it as an inline error so the AM can
 * fix their text without losing it.
 */
export class SampleSliceContainsH1Error extends Error {
  constructor() {
    super(
      'Section bodies cannot contain `#` headings — use `##`, `###`, or bold for subheadings.'
    )
    this.name = 'SampleSliceContainsH1Error'
  }
}

/**
 * Extract the markdown slice for the named H1 section from the full document.
 * Returns the content AFTER the `# <name>` header line, up to (but not
 * including) the next `# ` line or end of document. Does NOT include the
 * header itself.
 *
 * Returns `null` if the section is not found.
 */
export function getSampleSectionSlice(
  markdown: string,
  sectionName: string
): string | null {
  const headerRegex = makeH1HeaderRegex(sectionName)
  const headerMatch = headerRegex.exec(markdown)
  if (!headerMatch) return null

  const startOfBody = headerMatch.index + headerMatch[0].length
  const bodyStart =
    markdown[startOfBody] === '\n' ? startOfBody + 1 : startOfBody

  // Find the next `# ` boundary (single `#` followed by space — NOT `##`+).
  const remainder = markdown.slice(bodyStart)
  const nextMatch = findNextH1(remainder)
  const bodyEnd = nextMatch !== null ? bodyStart + nextMatch : markdown.length

  return markdown.slice(bodyStart, bodyEnd)
}

/**
 * Replace the slice for the named H1 section with `newSlice`, preserving the
 * `# <name>` header line and every other section verbatim.
 *
 * Throws `SampleSliceContainsH1Error` if `newSlice` contains any `^# ` line.
 * Throws `Error` if the section is not found.
 */
export function replaceSampleSectionSlice(
  markdown: string,
  sectionName: string,
  newSlice: string
): string {
  if (findNextH1(newSlice) !== null) {
    throw new SampleSliceContainsH1Error()
  }

  const headerRegex = makeH1HeaderRegex(sectionName)
  const headerMatch = headerRegex.exec(markdown)
  if (!headerMatch) {
    throw new Error(`Section not found: ${sectionName}`)
  }

  const startOfBody = headerMatch.index + headerMatch[0].length
  const bodyStart =
    markdown[startOfBody] === '\n' ? startOfBody + 1 : startOfBody

  const remainder = markdown.slice(bodyStart)
  const nextMatch = findNextH1(remainder)
  const bodyEnd = nextMatch !== null ? bodyStart + nextMatch : markdown.length

  return markdown.slice(0, bodyStart) + newSlice + markdown.slice(bodyEnd)
}

function makeH1HeaderRegex(sectionName: string): RegExp {
  const escaped = sectionName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`^#\\s+${escaped}\\s*$`, 'm')
}

/**
 * Find the index of the next `# ` H1 line in `text`. Excludes `##`+ headers.
 * Returns `null` when no H1 follows.
 */
function findNextH1(text: string): number | null {
  const re = /^# /m
  const match = re.exec(text)
  return match ? match.index : null
}

/**
 * Canonical 6 sections emitted by `SAMPLE_EXTRACTION_PROMPT`. The order
 * matches the prompt output for stable rendering.
 */
export const SAMPLE_LENS_SECTIONS = [
  'Brand Voice & Personality',
  'Target Audience',
  'Topics Covered',
  'Tone & Style',
  'Editorial Perspective',
  'Content Goals',
] as const

export type SampleLensSectionName = (typeof SAMPLE_LENS_SECTIONS)[number]
