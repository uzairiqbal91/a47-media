/**
 * ENG-477 — the verdict shows the voice guide's first section, and collapses the rest.
 *
 * Andre: *"the voice guide should at least show the first part, which is the summary card in this
 * section here, and the rest could be collapsed."*
 *
 * ─── Why this is a module with tests ───
 *
 * It was a private helper in `OnboardingVerdict`, and on the end-to-end run (2026-09-02) it put the
 * entire document on screen — the exact thing it exists to prevent. A split that silently declines
 * to split is invisible: rendering the whole guide looks like a design choice, not a bug, so
 * nothing surfaces it and no test could reach it.
 *
 * The old version matched `#` alone and keyed off "the second line that is a heading". The lens
 * parser does read `# Section`, but a hand-edited guide, a regenerated one, or a preamble above the
 * first heading each break that assumption differently.
 */

export interface VoiceGuideSplit {
  /** The opening section — what the operator reads aloud. */
  first: string
  /** Everything after it, or null when there is only one section. */
  rest: string | null
}

/**
 * Split a document at its SECOND heading, at any level.
 *
 * Content above the first heading stays with `first`: a preamble belongs to the summary a reader is
 * shown, not behind a disclosure on its own.
 */
export function splitFirstSection(markdown: string | null | undefined): VoiceGuideSplit | null {
  if (!markdown) return null
  const trimmed = markdown.trim()
  if (!trimmed) return null

  const lines = trimmed.split('\n')
  const headings = lines.reduce<number[]>((found, line, index) => {
    if (/^#{1,6}\s/.test(line.trim())) found.push(index)
    return found
  }, [])

  // One section, or none: nothing to collapse, and an inner disclosure opening onto nothing is
  // worse than no disclosure.
  if (headings.length < 2) return { first: trimmed, rest: null }

  const boundary = headings[1]
  const first = lines.slice(0, boundary).join('\n').trim()
  const rest = lines.slice(boundary).join('\n').trim()

  // A first section that is only its own heading is not a summary. Fall back to the whole document
  // rather than opening on a bare title.
  if (!first || first.split('\n').filter((line) => line.trim()).length <= 1) {
    return { first: trimmed, rest: null }
  }

  return { first, rest: rest || null }
}
