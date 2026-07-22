import { describe, expect, it } from 'vitest'
import { citationDropError, extractSourceUrls } from './citation-guard'
import { formatSourceFootnote } from './sources'

/**
 * R10/KTD3: the guard compares the normalized source-URL set before/after — marker presence
 * alone is insufficient (a lossy edit can keep `Sources:` while dropping URLs).
 */

const SOURCES = [
  { url: 'https://www.reuters.com/markets/us/fed-minutes-2026-07-21/', source_name: 'Reuters' },
  { url: 'https://www.bloomberg.com/news/articles/2026-07-21/fed', source_name: 'Bloomberg' },
]
const ARTICLE = '## Headline\n\nBody copy with **bold** and a [link](https://example.com/a).'
const WITH_SOURCES = ARTICLE + formatSourceFootnote(SOURCES)

describe('extractSourceUrls', () => {
  it('extracts every URL from the trailing Sources: block', () => {
    const urls = extractSourceUrls(WITH_SOURCES)
    expect(urls).toEqual(new Set(SOURCES.map((s) => s.url)))
  })

  it('ignores URLs outside the Sources: block (inline body links are not citations)', () => {
    const urls = extractSourceUrls(WITH_SOURCES)
    expect(urls.has('https://example.com/a')).toBe(false)
  })

  it('handles markdown-link and autolink re-serialization forms', () => {
    const reSerialized =
      '## Headline\n\n---\n\nSources:\n\n1. Reuters — [https://www.reuters.com/markets/us/fed-minutes-2026-07-21/](https://www.reuters.com/markets/us/fed-minutes-2026-07-21/)\n2. Bloomberg — <https://www.bloomberg.com/news/articles/2026-07-21/fed>'
    const urls = extractSourceUrls(reSerialized)
    expect(urls).toEqual(new Set(SOURCES.map((s) => s.url)))
  })

  it('returns an empty set when there is no Sources: block', () => {
    expect(extractSourceUrls(ARTICLE)).toEqual(new Set())
  })
})

describe('citationDropError', () => {
  it('passes when the previous body had no Sources: block', () => {
    expect(citationDropError(ARTICLE, 'anything at all')).toBeNull()
  })

  it('passes when an unrelated sentence is edited and every source survives (AE1)', () => {
    const next = WITH_SOURCES.replace('Body copy', 'Rewritten copy')
    expect(citationDropError(WITH_SOURCES, next)).toBeNull()
  })

  it('blocks when the Sources: block is removed outright (AE2)', () => {
    const result = citationDropError(WITH_SOURCES, ARTICLE)
    expect(result).not.toBeNull()
    expect(result!.message).toMatch(/Sources: block/)
    expect(result!.droppedUrls).toEqual(SOURCES.map((s) => s.url))
  })

  it('blocks when the marker survives but one source URL is dropped (integrity, not presence)', () => {
    const next =
      ARTICLE +
      '\n\n---\nSources:\n1. Reuters — https://www.reuters.com/markets/us/fed-minutes-2026-07-21/'
    const result = citationDropError(WITH_SOURCES, next)
    expect(result).not.toBeNull()
    expect(result!.message).toMatch(/drops 1 cited source/)
    expect(result!.droppedUrls).toEqual(['https://www.bloomberg.com/news/articles/2026-07-21/fed'])
  })

  it('passes when the block is re-serialized (autolink form) but no URL is lost', () => {
    const next =
      ARTICLE +
      '\n\n---\n\nSources:\n\n1. Reuters — <https://www.reuters.com/markets/us/fed-minutes-2026-07-21/>\n2. Bloomberg — <https://www.bloomberg.com/news/articles/2026-07-21/fed>'
    expect(citationDropError(WITH_SOURCES, next)).toBeNull()
  })

  it('blocks a degenerate marker-only block when the previous block carried URLs', () => {
    const next = ARTICLE + '\n\n---\nSources:\n'
    const result = citationDropError(WITH_SOURCES, next)
    expect(result).not.toBeNull()
    expect(result!.droppedUrls).toHaveLength(2)
  })

  // Trailing-content classes: the editor lets the publisher keep typing after the footnote.
  it('does NOT false-409 when a trailing paragraph merely mentions the word "Sources:" in prose', () => {
    // The real footnote is intact; a later paragraph says "Sources:" as prose. A lastIndexOf-based
    // guard would re-anchor onto the prose mention (no URLs) and wrongly report both dropped.
    const next = WITH_SOURCES + '\n\nSources: additional reporting by the desk.'
    expect(citationDropError(WITH_SOURCES, next)).toBeNull()
  })

  it('does NOT treat a trailing prose URL (outside the footnote) as a citation', () => {
    // Add a "See also" paragraph with a URL AFTER the footnote, then delete it: the URL was never a
    // citation, so removing it must not 409.
    const withExtra = WITH_SOURCES + '\n\nSee also https://example.com/more for background.'
    expect(citationDropError(WITH_SOURCES, withExtra)).toBeNull()
    expect(citationDropError(withExtra, WITH_SOURCES)).toBeNull()
  })

  it('extractSourceUrls scopes to the footnote block, ignoring trailing prose URLs', () => {
    const withExtra = WITH_SOURCES + '\n\nSee also https://example.com/more'
    const urls = extractSourceUrls(withExtra)
    expect(urls).toEqual(new Set(SOURCES.map((s) => s.url)))
    expect(urls.has('https://example.com/more')).toBe(false)
  })

  it('a malformed inline "Sources: … url" sentence is not a valid block (nothing to protect)', () => {
    // No real footnote structure — a marker inline with a URL in one prose line. Not extractable.
    const prosey = ARTICLE + '\n\nSources: reporting available at https://example.com/a'
    expect(extractSourceUrls(prosey)).toEqual(new Set())
  })
})
