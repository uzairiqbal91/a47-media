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

/** URLs inside the trailing `Sources:` block, verbatim minus trailing punctuation. */
export function extractSourceUrls(body: string): Set<string> {
  const markerAt = body.lastIndexOf(SOURCES_MARKER)
  if (markerAt === -1) return new Set()
  const block = body.slice(markerAt)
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
  const prevHas = prevBody.includes(SOURCES_MARKER)
  if (!prevHas) return null

  const nextHas = nextBody.includes(SOURCES_MARKER)
  if (!nextHas) {
    return {
      message:
        'This edit removes the Sources: block. Research-backed articles must keep their citations — restore the Sources: block to save.',
      droppedUrls: Array.from(extractSourceUrls(prevBody)),
    }
  }

  const prevUrls = extractSourceUrls(prevBody)
  const nextUrls = extractSourceUrls(nextBody)
  const droppedUrls = Array.from(prevUrls).filter((u) => !nextUrls.has(u))
  if (droppedUrls.length > 0) {
    return {
      message: `This edit drops ${droppedUrls.length} cited source${droppedUrls.length === 1 ? '' : 's'}. Restore every source in the Sources: block to save.`,
      droppedUrls,
    }
  }
  return null
}
