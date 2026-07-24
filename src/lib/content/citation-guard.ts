import { SOURCES_MARKER } from './sources'

/**
 * Citation-drop guard (ENG-33, R10, KTD3).
 *
 * Research provenance is a hard publish gate: a text body that carries a trailing `Sources:`
 * block must not be saved with that block removed or with any cited source dropped. Because a
 * lossy edit can keep the word `Sources:` while dropping the URLs beneath it, the guard checks
 * INTEGRITY, not marker presence: it extracts the normalized source-URL set from the before and
 * after bodies and blocks when the after set is missing anything the before set had.
 *
 * The guard runs at the single write path (the edit-text route); targeted AI rewrites reach it
 * through the subsequent full-document save.
 */

/**
 * Isolate the canonical trailing `Sources:` footnote — a marker alone on its own line (as
 * `formatSourceFootnote` emits it, after an optional `---` rule) followed by a CONTIGUOUS run of
 * citation-item lines (a leading list marker and/or a URL). Returns the block text, or `null` when
 * no valid block exists.
 *
 * A structural parse, not `lastIndexOf(SOURCES_MARKER)` + slice-to-end-of-body: the WYSIWYG editor
 * lets a publisher keep typing after the block, so the naive slice mis-scoped the citation set in
 * two ways — (a) trailing prose containing the word "Sources:" re-anchored extraction onto a
 * marker with no URLs (a legitimate save then 409'd), and (b) a trailing paragraph containing an
 * unrelated URL got swept in as a "citation" (deleting it later 409'd, and a malformed inline
 * `Sources: … https://…` sentence passed as if it were a real footnote). Requiring the marker to be
 * alone on its line + contiguous URL-bearing items scopes extraction to the real footnote and
 * rejects a structurally-destroyed one.
 */
function extractSourcesBlock(body: string): string | null {
  const lines = body.split('\n')
  // Prefer the LAST valid header (the canonical footnote is trailing); a prose "Sources:" mention
  // with no citation items after it yields nothing and is skipped.
  for (let i = lines.length - 1; i >= 0; i--) {
    if (lines[i].trim() !== SOURCES_MARKER) continue
    const collected: string[] = []
    let seenItem = false
    for (let j = i + 1; j < lines.length; j++) {
      const trimmed = lines[j].trim()
      if (trimmed === '') {
        if (!seenItem) continue // blank between the header and the first item is allowed
        break // a blank AFTER items ends the block (trailing paragraphs are not citations)
      }
      const isItem = /https?:\/\//.test(trimmed) || /^(\d+[.)]|[-*])\s+/.test(trimmed)
      if (!isItem) break
      collected.push(lines[j])
      seenItem = true
    }
    if (seenItem && collected.some((l) => /https?:\/\//.test(l))) return collected.join('\n')
  }
  return null
}

/** URLs inside the canonical trailing `Sources:` block, verbatim minus trailing punctuation. */
export function extractSourceUrls(body: string): Set<string> {
  const block = extractSourcesBlock(body)
  if (block === null) return new Set()
  const urls = new Set<string>()
  const re = /https?:\/\/[^\s)\]]+/g
  let m: RegExpExecArray | null
  while ((m = re.exec(block))) {
    // Strip characters that belong to the surrounding markdown, not the URL: autolink `>`,
    // link-paren `)` (already excluded), sentence punctuation.
    urls.add(m[0].replace(/[.,;:'"!>]+$/, ''))
  }
  return urls
}

export interface CitationDrop {
  message: string
  /** URLs present in the previous body but missing from the next. */
  droppedUrls: string[]
}

/**
 * @returns a description of the provenance loss to block on, or `null` when the save may
 *   proceed: the previous body had no `Sources:` block, or the next body keeps the block and
 *   every URL it cited.
 */
export function citationDropError(prevBody: string, nextBody: string): CitationDrop | null {
  // Base the guard on the STRUCTURAL citation set, not marker presence: if the previous body
  // carried no real footnote URLs there is nothing to protect (a prose "Sources:" mention with no
  // block yields an empty set and must not arm a false 409 — the correctness reviewer's trap).
  const prevUrls = extractSourceUrls(prevBody)
  if (prevUrls.size === 0) return null

  const nextUrls = extractSourceUrls(nextBody)
  const droppedUrls = Array.from(prevUrls).filter((u) => !nextUrls.has(u))
  if (droppedUrls.length === 0) return null

  // A structurally-destroyed block (marker survives but no valid footnote parsed) drops every URL,
  // so nextUrls is empty — report that as a removed block; a partial loss lists what went missing.
  const message =
    nextUrls.size === 0
      ? 'This edit removes the Sources: block. Research-backed articles must keep their citations — restore the Sources: block to save.'
      : `This edit drops ${droppedUrls.length} cited source${droppedUrls.length === 1 ? '' : 's'}. Restore every source in the Sources: block to save.`
  return { message, droppedUrls }
}
