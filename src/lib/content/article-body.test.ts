import { describe, expect, it } from 'vitest'
import { headingLineText, replaceArticleBody, resolveArticleBody, stripHeadingLines, stripInlineImagePlaceholders } from './article-body'

/**
 * The resolver is the single source of truth for WHERE a text body lives — the U1 display, the
 * U2/U3 exports, and the U4 edit-text write all go through it. If resolution and write-back ever
 * disagreed, an edit would orphan the original body (and its `Sources:` block) in a stale
 * sibling field — the failure mode the plan calls out in Dependencies/Assumptions.
 */
describe('resolveArticleBody', () => {
  it('resolves a bare-string body at path []', () => {
    expect(resolveArticleBody('## Hello')).toEqual({ body: '## Hello', path: [] })
  })

  it('resolves `{ content: "…" }` (wrapper string)', () => {
    expect(resolveArticleBody({ content: 'body text' })).toEqual({ body: 'body text', path: ['content'] })
  })

  it('resolves `{ content: { body } }` (generic text prompt shape)', () => {
    const content = { content: { title: 'T', body: 'the body', metadata: {} } }
    expect(resolveArticleBody(content)).toEqual({ body: 'the body', path: ['content', 'body'] })
  })

  it('resolves root-level `body` (legacy unwrapped row)', () => {
    expect(resolveArticleBody({ title: 'T', body: 'root body' })).toEqual({ body: 'root body', path: ['body'] })
  })

  it('resolves `full_text` and `conclusion` (appendFootnoteToTextContent targets)', () => {
    expect(resolveArticleBody({ full_text: 'ft' })?.path).toEqual(['full_text'])
    expect(resolveArticleBody({ content: { conclusion: 'cc' } })?.path).toEqual(['content', 'conclusion'])
  })

  it('prefers the wrapper over the root, matching appendFootnoteToTextContent precedence', () => {
    const content = { body: 'root body', content: { body: 'wrapper body' } }
    expect(resolveArticleBody(content)?.body).toBe('wrapper body')
  })

  it('prefers `body` over `full_text` within one container', () => {
    expect(resolveArticleBody({ body: 'b', full_text: 'f' })?.body).toBe('b')
  })

  it('returns null for empty, non-string, or bodiless content', () => {
    expect(resolveArticleBody('')).toBeNull()
    expect(resolveArticleBody('   ')).toBeNull()
    expect(resolveArticleBody(null)).toBeNull()
    expect(resolveArticleBody(undefined)).toBeNull()
    expect(resolveArticleBody(42)).toBeNull()
    expect(resolveArticleBody({ title: 'only a title' })).toBeNull()
    expect(resolveArticleBody({ slides: [] })).toBeNull()
  })

  it('rejects the bare format sentinels — a carousel/infographic row is not an editable text body', () => {
    // These are format discriminators (gate.ts reads `content === 'CAROUSEL_FORMAT'`), not prose;
    // resolving them as text would let edit-text overwrite the row's own format signal.
    expect(resolveArticleBody('CAROUSEL_FORMAT')).toBeNull()
    expect(resolveArticleBody('INFOGRAPHIC_FORMAT')).toBeNull()
  })
})

describe('replaceArticleBody', () => {
  it('replaces the whole value for a bare-string body', () => {
    const resolved = resolveArticleBody('old')!
    expect(replaceArticleBody('old', resolved, 'new')).toBe('new')
  })

  it('writes back to the SAME wrapper key, leaving siblings untouched', () => {
    const content = { content: { title: 'T', body: 'old', metadata: { words: 3 } }, other: 1 }
    const resolved = resolveArticleBody(content)!
    const next = replaceArticleBody(content, resolved, 'new') as typeof content

    expect(next.content.body).toBe('new')
    expect(next.content.title).toBe('T')
    expect(next.content.metadata).toEqual({ words: 3 })
    expect(next.other).toBe(1)
    // No new root `body` key appeared.
    expect('body' in next).toBe(false)
    // Input not mutated.
    expect(content.content.body).toBe('old')
  })

  it('writes back to `full_text`, not a new `body` key', () => {
    const content = { content: { full_text: 'old ft' } }
    const resolved = resolveArticleBody(content)!
    const next = replaceArticleBody(content, resolved, 'new ft') as typeof content

    expect(next.content.full_text).toBe('new ft')
    expect('body' in next.content).toBe(false)
  })

  it('writes back to a root-level key without touching the wrapper', () => {
    const content = { body: 'old root', content: { title: 'T' } }
    const resolved = resolveArticleBody(content)!
    const next = replaceArticleBody(content, resolved, 'new root') as typeof content

    expect(next.body).toBe('new root')
    expect(next.content).toEqual({ title: 'T' })
  })
})

describe('stripInlineImagePlaceholders', () => {
  it('removes the exact markers the writer emitted (the reported bug)', () => {
    const body = [
      '[Image 1: Hero - Elliot Anderson in Manchester City kit]',
      '',
      'Elliot Anderson completed his move this week.',
      '',
      '[Image 2: Financial graphic showing £35m acquisition, £116m sale, £81m profit]',
      '',
      'Newcastle banked the profit under PSR rules.',
    ].join('\n')

    expect(stripInlineImagePlaceholders(body)).toBe(
      'Elliot Anderson completed his move this week.\n\nNewcastle banked the profit under PSR rules.',
    )
  })

  it('handles the assorted keyword variants (Photo/Graphic/Visual/Figure) and a leading !', () => {
    const body = 'A. [Photo: stadium] B. [Graphic: chart] C. ![Figure 3: the table] D.'
    expect(stripInlineImagePlaceholders(body)).toBe('A.  B.  C.  D.')
  })

  it('PRESERVES real markdown image embeds and links (the ]( lookahead)', () => {
    const body = 'Intro.\n\n![](https://cdn/RUN1/body-1.png)\n\nSee [Photo credit](https://x.com) too.'
    expect(stripInlineImagePlaceholders(body)).toBe(body.trim())
  })

  it('leaves non-image brackets (citations, plain notes) alone', () => {
    const body = 'A claim [1] and an aside [see note] stay.'
    expect(stripInlineImagePlaceholders(body)).toBe('A claim [1] and an aside [see note] stay.')
  })

  it('is a no-op on clean prose and safe on empty input', () => {
    expect(stripInlineImagePlaceholders('Just clean prose.')).toBe('Just clean prose.')
    expect(stripInlineImagePlaceholders('')).toBe('')
  })

  it('PRESERVES prose that merely begins with an image word (the over-deletion direction)', () => {
    // A keyword-prefix match ate all of these. They are ordinary bracketed prose, not art direction:
    // the marker shape we strip is `[Keyword]`, `[Keyword N]`, or `[Keyword…: …]`.
    for (const body of [
      'The [Hero mural] dominates the square.',
      'See [Figure showing a 12% rise in exports] for detail.',
      'He is a [Visual storyteller] by trade.',
      'The [picture of health] cliche again.',
    ]) {
      expect(stripInlineImagePlaceholders(body)).toBe(body)
    }
  })

  it('still strips the bare and numbered marker forms', () => {
    expect(stripInlineImagePlaceholders('A [Image] B')).toBe('A  B')
    expect(stripInlineImagePlaceholders('A [Image 2] B')).toBe('A  B')
    expect(stripInlineImagePlaceholders('A [Images: one, two] B')).toBe('A  B')
  })

  it('keeps ordinary-noun keywords unless written in the explicit `keyword:` form', () => {
    // `[Figure 3]` / `[Hero]` read as a cross-reference or a pull-quote label far more often than as
    // art direction, so they only strip with a colon. Deleting one would lose real prose.
    expect(stripInlineImagePlaceholders('See [Figure 3] above.')).toBe('See [Figure 3] above.')
    expect(stripInlineImagePlaceholders('The [Hero] section.')).toBe('The [Hero] section.')
    expect(stripInlineImagePlaceholders('A [Figure 3: the table] B')).toBe('A  B')
    expect(stripInlineImagePlaceholders('A [Visual: wide shot] B')).toBe('A  B')
  })
})

describe('ENG-1651 — stripHeadingLines (a script read aloud has no headings)', () => {
  it('takes out the bold label lines a read-aloud script carried in prod (e992a91d), and Markdown headings', () => {
    const body = [
      'If you have walked through an airport lately, you have noticed something weird.',
      '',
      '**The Spot**',
      '',
      'Airports are one of the few places where people pay to feel less miserable.',
      '',
      '**The Explain**',
      '',
      'Banks are not really selling plastic cards.',
      '',
      '## Joke',
      'Honestly, respect.',
      '',
      '__Takeaway:__',
      '**Before:**',
      'Ask yourself how often you actually fly.',
    ].join('\n')
    expect(stripHeadingLines(body)).toBe([
      'If you have walked through an airport lately, you have noticed something weird.',
      '',
      'Airports are one of the few places where people pay to feel less miserable.',
      '',
      'Banks are not really selling plastic cards.',
      '',
      'Honestly, respect.',
      '',
      'Ask yourself how often you actually fly.',
    ].join('\n'))
  })

  it('keeps a bold SENTENCE, a label that opens a line of prose, and inline bold', () => {
    const body = '**Not a flight perk.**\n\n**Spot:** airports are miserable.\n\nThe lounge is **the product**.'
    expect(stripHeadingLines(body)).toBe(body)
    expect(stripHeadingLines('')).toBe('')
  })

  it('headingLineText reads a heading line\'s words, and null for any other line', () => {
    expect(headingLineText('**The Spot**')).toBe('The Spot')
    expect(headingLineText('**Spot:**')).toBe('Spot')
    expect(headingLineText('## Spot: The Lounge Took Over the Ad')).toBe('Spot: The Lounge Took Over the Ad')
    expect(headingLineText('**That feeling is the product.**')).toBeNull()
    expect(headingLineText('Plain prose.')).toBeNull()
    expect(headingLineText('#hashtag')).toBeNull()
  })
})
