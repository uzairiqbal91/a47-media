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
})
