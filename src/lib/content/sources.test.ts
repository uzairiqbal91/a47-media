import { describe, it, expect } from 'vitest'
import {
  normalizeSources,
  hostnameOf,
  formatSourceFootnote,
  formatSourceCaption,
  appendFootnoteToTextContent,
  hasSourcesBlock,
  hasUntrustedSourcesMarker,
  platformCaptionLimit,
  isSourceClass,
  sourceClassNote,
  sourceDomains,
  formatSourceDomainLine,
  sourceDomainLineFromText,
  SOURCE_CLASSES,
  type Source,
} from './sources'
import { MAX_CITED_SET_SIZE } from './source-budget'

const S = (over: Partial<Source> = {}): Source => ({
  url: 'https://reuters.com/a',
  source_name: 'Reuters',
  ...over,
})

describe('hostnameOf', () => {
  it('strips www and keeps host', () => {
    expect(hostnameOf('https://www.bloomberg.com/x')).toBe('bloomberg.com')
    expect(hostnameOf('http://reuters.com')).toBe('reuters.com')
  })
  it('rejects non-http(s) and garbage', () => {
    expect(hostnameOf('ftp://x.com')).toBe('')
    expect(hostnameOf('not a url')).toBe('')
    expect(hostnameOf('javascript:alert(1)')).toBe('')
  })
})

describe('normalizeSources', () => {
  it('keeps valid, drops invalid-URL entries', () => {
    const out = normalizeSources([
      S({ url: 'https://reuters.com/a' }),
      { url: 'not-a-url', source_name: 'Bad' },
      { source_name: 'No URL' },
      null,
      'string',
    ])
    expect(out).toHaveLength(1)
    expect(out[0].url).toBe('https://reuters.com/a')
  })
  it('dedupes by URL and caps at the DERIVED cited-set size, not a flat 5 (ENG-176 KTD18)', () => {
    // The cap moved from 5 to `MAX_CITED_SET_SIZE` because an operator's pasted URLs are pinned into
    // the cited set OUTSIDE the searched cap. While this was flat, a six-URL paste lost its tail on
    // this hop: the writer drafted from six excerpts and the publish-time claim check judged five.
    const many = Array.from({ length: MAX_CITED_SET_SIZE + 3 }, (_, i) =>
      S({ url: `https://site${i}.com/a` }),
    )
    many.push(S({ url: 'https://site0.com/a' })) // dup of first
    const out = normalizeSources(many)
    expect(out).toHaveLength(MAX_CITED_SET_SIZE)
    expect(new Set(out.map((s) => s.url)).size).toBe(MAX_CITED_SET_SIZE)
  })
  it('returns [] for non-array', () => {
    expect(normalizeSources(null)).toEqual([])
    expect(normalizeSources({})).toEqual([])
  })
  it('preserves the verification carriage (excerpt/hash/final_url) through the copy hop (U3/R23)', () => {
    // news.sources → content_outputs.sources runs through this normalizer; if it dropped these,
    // R23 would be inert and the fail-closed U8 claim check would block every factual publish.
    const out = normalizeSources([
      {
        url: 'https://reuters.com/a',
        title: 'T',
        source_name: 'Reuters',
        excerpt: 'The verified sentence.',
        excerpt_hash: 'sha-123',
        final_url: 'https://reuters.com/a-canonical',
      },
    ])
    expect(out).toHaveLength(1)
    expect(out[0]).toMatchObject({
      excerpt: 'The verified sentence.',
      excerpt_hash: 'sha-123',
      final_url: 'https://reuters.com/a-canonical',
    })
  })
  it('leaves the new fields undefined on a legacy citation-only entry (no error)', () => {
    const out = normalizeSources([{ url: 'https://reuters.com/a', source_name: 'Reuters' }])
    expect(out[0].excerpt).toBeUndefined()
    expect(out[0].excerpt_hash).toBeUndefined()
    expect(out[0].final_url).toBeUndefined()
  })
  it('preserves the numeric excerpt_v evidence marker through the copy hop (ENG-135 U3)', () => {
    // R-D: this is the specific guard. If the whitelist dropped `excerpt_v`, EVERY new row would look
    // pre-fix to `checkClaims`, which would take the legacy skip and silently disable U8 entirely.
    const out = normalizeSources([
      { url: 'https://reuters.com/a', source_name: 'Reuters', excerpt: 'E', excerpt_v: 2 },
    ])
    expect(out[0].excerpt_v).toBe(2)
  })
  it('leaves excerpt_v undefined for a legacy entry and for a non-numeric value', () => {
    const legacy = normalizeSources([{ url: 'https://reuters.com/a', excerpt: 'E' }])
    expect(legacy[0].excerpt_v).toBeUndefined()
    // A string "2" is treated as absent — the fail-safe direction (skip U8 rather than judge chrome).
    const bogus = normalizeSources([{ url: 'https://reuters.com/b', excerpt: 'E', excerpt_v: '2' }])
    expect(bogus[0].excerpt_v).toBeUndefined()
  })
  it('ENG-998 — keeps which reader produced the excerpt, and only the one value it knows', () => {
    const out = normalizeSources([
      { url: 'https://www.ndtv.com/a', excerpt: 'E', excerpt_v: 2, reader: 'apify' },
      { url: 'https://www.ndtv.com/b', excerpt: 'E', excerpt_v: 2 },
      { url: 'https://www.ndtv.com/c', excerpt: 'E', excerpt_v: 2, reader: 'something-else' },
      // ENG-1131 — the publisher's own feed, and Jina Reader.
      { url: 'https://www.bharian.com.my/d', excerpt: 'E', excerpt_v: 2, reader: 'feed' },
      { url: 'https://www.bharian.com.my/e', excerpt: 'E', excerpt_v: 2, reader: 'jina' },
    ])
    expect(out.map((s) => s.reader)).toEqual(['apify', undefined, undefined, 'feed', 'jina'])
  })
  it('drops unknown keys (whitelist, not passthrough)', () => {
    const out = normalizeSources([
      { url: 'https://reuters.com/a', source_name: 'Reuters', secret_field: 'nope' },
    ])
    expect(out[0]).not.toHaveProperty('secret_field')
  })
})

describe('formatSourceFootnote', () => {
  it('renders a numbered list under a rule', () => {
    const out = formatSourceFootnote([
      S({ url: 'https://reuters.com/a', source_name: 'Reuters' }),
      S({ url: 'https://bloomberg.com/b', source_name: 'Bloomberg' }),
    ])
    expect(out).toContain('---\nSources:')
    expect(out).toContain('1. Reuters — https://reuters.com/a')
    expect(out).toContain('2. Bloomberg — https://bloomberg.com/b')
  })
  it('falls back to hostname when no name', () => {
    const out = formatSourceFootnote([{ url: 'https://reuters.com/a' }])
    expect(out).toContain('1. reuters.com — https://reuters.com/a')
  })
  it('is empty for no sources', () => {
    expect(formatSourceFootnote([])).toBe('')
  })
})

describe('formatSourceCaption', () => {
  const two = [
    S({ url: 'https://reuters.com/a', source_name: 'Reuters' }),
    S({ url: 'https://bloomberg.com/b', source_name: 'Bloomberg' }),
  ]
  it('uses full form when it fits', () => {
    const out = formatSourceCaption(two, { maxChars: 3000 })
    expect(out).toContain('Sources:\n1. Reuters — https://reuters.com/a')
    expect(out).toContain('2. Bloomberg — https://bloomberg.com/b')
  })
  it('falls back to domains-only under a tight budget', () => {
    // Full form is well over 60 chars; a domains line "\n\nSources: reuters.com, bloomberg.com" fits.
    const out = formatSourceCaption(two, { maxChars: 45 })
    expect(out).toBe('\n\nSources: reuters.com, bloomberg.com')
    expect(out.length).toBeLessThanOrEqual(45)
  })
  it('truncates the source count when even domains overflow', () => {
    const out = formatSourceCaption(two, { maxChars: 25 })
    expect(out).toBe('\n\nSources: reuters.com')
    expect(out.length).toBeLessThanOrEqual(25)
  })
  it('returns empty when nothing fits', () => {
    expect(formatSourceCaption(two, { maxChars: 5 })).toBe('')
    expect(formatSourceCaption(two, { maxChars: 0 })).toBe('')
  })
  it('is empty for no sources', () => {
    expect(formatSourceCaption([], { maxChars: 3000 })).toBe('')
  })
})

describe('appendFootnoteToTextContent', () => {
  it('returns a sourced replacement for an immutable bare-string body', () => {
    const result = appendFootnoteToTextContent('The story.', [S()])
    const repeated = appendFootnoteToTextContent(result, [S()])

    expect(result).toBe(
      'The story.\n\n---\nSources:\n1. Reuters — https://reuters.com/a',
    )
    expect(repeated).toBe(result)
  })
  it('appends to a content-string wrapper that the article body resolver accepts', () => {
    const parsed = { content: 'The wrapped story.' }

    const result = appendFootnoteToTextContent(parsed, [S()])
    appendFootnoteToTextContent(parsed, [S()])

    expect(result).toBe(parsed)
    expect(parsed.content).toBe(
      'The wrapped story.\n\n---\nSources:\n1. Reuters — https://reuters.com/a',
    )
  })
  it('appends into the free-form content.content.body (agent shape)', () => {
    const parsed: any = { content: { title: 'X', body: 'The story.' }, quality_checks: {} }
    appendFootnoteToTextContent(parsed, [S()])
    expect(parsed.content.body).toContain('The story.')
    expect(parsed.content.body).toContain('---\nSources:')
    expect(parsed.content.body).toContain('1. Reuters — https://reuters.com/a')
  })
  it('targets full_text then conclusion when there is no body', () => {
    const ft: any = { content: { full_text: 'thread text' } }
    appendFootnoteToTextContent(ft, [S()])
    expect(ft.content.full_text).toContain('Sources:')

    const concl: any = { content: { title: 'A', sections: [], conclusion: 'the end' } }
    appendFootnoteToTextContent(concl, [S()])
    expect(concl.content.conclusion).toContain('Sources:')
  })
  it('targets authoritative LinkedIn full_text instead of a stale body sibling', () => {
    const parsed: any = {
      content: {
        hook: 'Hook',
        body: 'stale assembled body',
        closing: 'Closing',
        full_text: 'The rendered LinkedIn post.',
      },
    }

    appendFootnoteToTextContent(parsed, [S()])

    expect(parsed.content.full_text).toContain('1. Reuters — https://reuters.com/a')
    expect(parsed.content.body).toBe('stale assembled body')
  })
  it.each([
    [
      'Newsletter',
      {
        subject_line: 'Weekly', preview_text: 'Preview', greeting: 'Hello', introduction: 'Intro',
        sections: [], cta: { text: 'Read', button_text: 'Open' }, sign_off: 'Bye',
      },
    ],
    [
      'Tweet Thread',
      {
        thread_hook: 'Thread',
        tweets: [{ position: 1, text: 'Tweet one', character_count: 9, tweet_type: 'hook', has_media_hook: false }],
      },
    ],
  ])('stores canonical provenance outside constrained rendered fields for %s', (_format, content) => {
    const parsed: any = { content }
    const beforeTweets = 'tweets' in content ? JSON.stringify(content.tweets) : null

    appendFootnoteToTextContent(parsed, [S()])
    appendFootnoteToTextContent(parsed, [S()])

    expect(parsed.content.sources_footer).toBe('\n\n---\nSources:\n1. Reuters — https://reuters.com/a')
    if (beforeTweets) expect(JSON.stringify(parsed.content.tweets)).toBe(beforeTweets)
  })
  it('does not double-append', () => {
    const parsed: any = { content: { body: 'story\n\n---\nSources:\n1. Reuters — https://reuters.com/a' } }
    const before = parsed.content.body
    appendFootnoteToTextContent(parsed, [S()])
    expect(parsed.content.body).toBe(before)
  })
  it('does not let a bare model-authored Sources marker suppress the verified footnote', () => {
    const parsed: any = { content: { body: 'story\n\nSources: model supplied' } }
    appendFootnoteToTextContent(parsed, [S()])
    expect(parsed.content.body).toContain('Sources: model supplied')
    expect(parsed.content.body).toContain('---\nSources:\n1. Reuters — https://reuters.com/a')
  })
  it('does not let a fabricated structural marker suppress the exact verified footnote', () => {
    const parsed: any = { content: { body: 'story\n\n---\nSOURCES :' } }
    appendFootnoteToTextContent(parsed, [S()])
    expect(parsed.content.body).toContain('---\nSOURCES :')
    expect(parsed.content.body).toContain('---\nSources:\n1. Reuters — https://reuters.com/a')
  })
  it('no-ops for empty sources or an unrecognised shape with no rendered text target', () => {
    const parsed: any = { content: { body: 'story' } }
    appendFootnoteToTextContent(parsed, [])
    expect(parsed.content.body).toBe('story')
    const noBody: any = { content: { widgets: [{ text: 'a' }] } }
    appendFootnoteToTextContent(noBody, [S()])
    expect(noBody.content.widgets).toEqual([{ text: 'a' }])
  })
})

describe('hasSourcesBlock', () => {
  it('detects an existing block to avoid double-append', () => {
    expect(hasSourcesBlock('body text\n\nSources: reuters.com')).toBe(true)
    expect(hasSourcesBlock('plain body')).toBe(false)
    expect(hasSourcesBlock('')).toBe(false)
    expect(hasSourcesBlock(null)).toBe(false)
  })
})

describe('hasUntrustedSourcesMarker', () => {
  it.each([
    'Sources: model supplied',
    'SOURCES: model supplied',
    '## sources: model supplied',
    '## Sources : model supplied',
    'Sources',
    'SOURCES   ',
    '*Sources*',
    '_Sources_',
    '***Sources***',
    '**_Sources_**',
    'Sources & References',
    'Sources & References:',
    'Sources and further reading: model supplied',
    '## *Sources & References*: model supplied',
    '*Sources and further reading*',
    '## sources',
    '###   SoUrCeS   ',
    '**Sources**:',
    '__Sources__:',
    '## **Sources**:',
    '[Sources](https://example.com):',
    '## Sources & References',
    '### Sources and further reading',
    '<h2>Sources</h2>',
    '## Sources — links',
    '## [Sources](https://example.com) & References',
    '<h3><strong>Sources</strong> and further reading</h3>',
  ])('detects model-authored marker variant %s', (marker) => {
    expect(hasUntrustedSourcesMarker({ content: { sign_off: marker } })).toBe(true)
  })

  it('scans nested rendered fields without confusing ordinary source prose', () => {
    expect(hasUntrustedSourcesMarker({
      content: {
        tweets: [
          { text: 'Reported by two sources.' },
          { text: 'Sources familiar with the matter disputed the claim.' },
        ],
      },
    })).toBe(false)
  })
})

describe('platformCaptionLimit', () => {
  it('knows tight platforms and defaults generously', () => {
    expect(platformCaptionLimit('x')).toBe(280)
    expect(platformCaptionLimit('X')).toBe(280)
    expect(platformCaptionLimit('linkedin')).toBe(3000)
    expect(platformCaptionLimit('unknown')).toBe(3000)
    expect(platformCaptionLimit(null)).toBe(3000)
  })
})

// ═══════════════════════════════════════════════════════════════════════════════════════════════
// ENG-276 U4 — the `source_class` label survives the one copy hop (R7 / KTD7)
// ═══════════════════════════════════════════════════════════════════════════════════════════════

describe('ENG-276 — source_class through normalizeSources', () => {
  const row = (over: Record<string, unknown> = {}) => ({
    url: 'https://www.prnewswire.com/news-releases/q3',
    title: 'Company announces Q3 results',
    source_name: 'prnewswire.com',
    excerpt: 'the verified excerpt',
    excerpt_hash: 'abc',
    excerpt_v: 2,
    final_url: 'https://www.prnewswire.com/news-releases/q3',
    ...over,
  })

  it('AE3 — a labelled row keeps its label across the news.sources → content_outputs.sources hop', () => {
    // The hop a whitelist silently eats. If it dropped the label here, the writer's `Note:` line and
    // the judge's outlet line would disagree with the persisted row the moment anything re-read it.
    const [normalized] = normalizeSources([row({ source_class: 'press_release' })])
    expect(normalized.source_class).toBe('press_release')
    // And the verification carriage it rides beside is untouched.
    expect(normalized.excerpt_v).toBe(2)
  })

  it('a LEGACY row with no source_class parses cleanly — absent-field semantics, not a migration', () => {
    const [normalized] = normalizeSources([row()])
    expect(normalized.source_class).toBeUndefined()
  })

  it('an UNRECOGNISED class value is treated as unlabelled, never passed through', () => {
    // This normalizer is where hand-edited or legacy jsonb becomes typed data. An arbitrary string
    // reaching `sourceClassNote` would render an unhandled case straight into a writer prompt.
    for (const bad of ['opinion', '', 42, null, { a: 1 }]) {
      const [normalized] = normalizeSources([row({ source_class: bad })])
      expect(normalized.source_class).toBeUndefined()
    }
  })
})

describe('ENG-276 — sourceClassNote is one string with two consumers', () => {
  it('covers every member of the enum', () => {
    // Derived from the enum rather than a hand-written list, so a class added tomorrow fails here
    // instead of silently rendering `undefined` into the writer prompt.
    for (const cls of SOURCE_CLASSES) {
      expect(sourceClassNote(cls).length).toBeGreaterThan(10)
    }
  })

  it('tells the writer to attribute, and names what it must NOT be called', () => {
    const note = sourceClassNote('press_release')
    expect(note).toContain('company press release')
    expect(note).toContain('never as an independent study')
  })

  it('isSourceClass narrows only the enum', () => {
    expect(isSourceClass('press_release')).toBe(true)
    expect(isSourceClass('press release')).toBe(false)
    expect(isSourceClass(undefined)).toBe(false)
  })
})
describe('sourceDomains', () => {
  it('returns one host per publisher, in source order', () => {
    expect(sourceDomains([
      { url: 'https://reuters.com/a' },
      { url: 'https://bloomberg.com/b' },
    ])).toEqual(['reuters.com', 'bloomberg.com'])
  })

  it('collapses repeats of the same publisher to a single entry', () => {
    expect(sourceDomains([
      { url: 'https://reuters.com/one' },
      { url: 'https://reuters.com/two' },
      { url: 'https://www.reuters.com/three' },
    ])).toEqual(['reuters.com'])
  })

  it('collapses a subdomain into the parent WHEN the parent is also cited', () => {
    expect(sourceDomains([
      { url: 'https://africa.businessinsider.com/x' },
      { url: 'https://businessinsider.com/y' },
    ])).toEqual(['businessinsider.com'])
  })

  it('keeps a subdomain when the parent is NOT cited — it is the only host we actually have', () => {
    expect(sourceDomains([{ url: 'https://africa.businessinsider.com/x' }])).toEqual([
      'africa.businessinsider.com',
    ])
    expect(sourceDomains([{ url: 'https://www.bbc.co.uk/news/1' }])).toEqual(['bbc.co.uk'])
  })

  it('drops entries with no usable http(s) host', () => {
    expect(sourceDomains([
      { url: 'not a url' },
      { url: 'javascript:alert(1)' },
      { url: 'https://reuters.com/a' },
    ])).toEqual(['reuters.com'])
  })

  it('returns nothing for an empty set', () => {
    expect(sourceDomains([])).toEqual([])
  })
})

describe('formatSourceDomainLine', () => {
  it('renders one pipe-separated line after a blank line', () => {
    expect(formatSourceDomainLine([
      { url: 'https://reuters.com/a' },
      { url: 'https://bloomberg.com/b' },
    ])).toBe('\n\nSources: reuters.com | bloomberg.com')
  })

  it('carries no article URLs — that is the whole point of the reduction', () => {
    expect(formatSourceDomainLine([{ url: 'https://reuters.com/a/very/long/path' }])).not.toContain(
      '/very/long/path',
    )
  })

  it('is empty — not a bare "Sources:" — when nothing is citable', () => {
    expect(formatSourceDomainLine([])).toBe('')
    expect(formatSourceDomainLine([{ url: 'nope' }])).toBe('')
  })

  it('is far shorter than the footnote it replaces', () => {
    const sources: Source[] = [
      { url: 'https://reuters.com/a', source_name: 'Reuters' },
      { url: 'https://bloomberg.com/b', source_name: 'Bloomberg' },
    ]
    expect(formatSourceDomainLine(sources).length).toBeLessThan(formatSourceFootnote(sources).length)
  })
})

describe('sourceDomainLineFromText', () => {
  it('recovers the publisher line from a rendered footnote', () => {
    const footnote = formatSourceFootnote([
      { url: 'https://reuters.com/a', source_name: 'Reuters' },
      { url: 'https://bloomberg.com/b', source_name: 'Bloomberg' },
    ])
    expect(sourceDomainLineFromText(footnote)).toBe('\n\nSources: reuters.com | bloomberg.com')
  })

  it('dedupes across the whole blob, including trailing punctuation on a URL', () => {
    expect(sourceDomainLineFromText('see https://reuters.com/a, and https://reuters.com/b.')).toBe(
      '\n\nSources: reuters.com',
    )
  })

  it('is empty for text with no links, and for nothing at all', () => {
    expect(sourceDomainLineFromText('no links here')).toBe('')
    expect(sourceDomainLineFromText('')).toBe('')
    expect(sourceDomainLineFromText(null)).toBe('')
    expect(sourceDomainLineFromText(undefined)).toBe('')
  })
})
