import { afterEach, describe, expect, it, vi } from 'vitest'
import { marked } from 'marked'

import type { ArticleRequirements } from '@/lib/lens/writer-constraints'
import { validateArticleRequirements } from './article-requirements'

const DAMAN_REQUIREMENTS: ArticleRequirements = {
  maxParagraphWords: 45,
  openingSummary: {
    enabled: true,
    bulletCount: 3,
    maxWordsPerBullet: 35,
  },
}

const words = (count: number, prefix: string) =>
  Array.from({ length: count }, (_, index) => `${prefix}${index + 1}`).join(' ')

const openingSummary = (bullets: readonly string[], h1 = '# Oil and the United Arab Emirates') => [
  h1,
  '',
  ...bullets.map((bullet) => `- ${bullet}`),
].join('\n')

const VALID_ARTICLE = [
  openingSummary([
    words(35, 'summaryOne'),
    words(35, 'summaryTwo'),
    words(35, 'summaryThree'),
  ]),
  '',
  '## Context',
  '',
  `${words(45, 'paragraph')} [^1]`,
  '',
  `> ${words(45, 'quoted')}`,
  '',
  '![Oil terminal at dusk](https://example.com/oil-terminal.jpg)',
  '',
  '```ts',
  'const codeWordsAreNotArticleProse = true',
  '```',
  '',
  '---',
  'Sources:',
  '1. Reuters — https://example.com/source',
  '[^1]: A citation footnote that is not article prose.',
].join('\n')

const TWO_BULLETS = openingSummary([words(35, 'one'), words(35, 'two')]) + `\n\n${words(45, 'paragraph')}`
const FOUR_BULLETS = openingSummary([
  words(35, 'one'),
  words(35, 'two'),
  words(35, 'three'),
  words(35, 'four'),
]) + `\n\n${words(45, 'paragraph')}`
const THIRTY_SIX_WORD_BULLET = openingSummary([
  words(36, 'overLimit'),
  words(35, 'two'),
  words(35, 'three'),
]) + `\n\n${words(45, 'paragraph')}`
const FORTY_SIX_WORD_PARAGRAPH = openingSummary([
  words(35, 'one'),
  words(35, 'two'),
  words(35, 'three'),
]) + `\n\n${words(46, 'overLimit')}`

describe('validateArticleRequirements', () => {
  afterEach(() => vi.restoreAllMocks())

  it('accepts 3 bullets of 35 words and 45-word prose', () => {
    expect(validateArticleRequirements(VALID_ARTICLE, DAMAN_REQUIREMENTS)).toEqual([])
  })

  it('allows the optional H1 and ignores nested list items when counting the opening summary', () => {
    const withoutH1 = [
      openingSummary([
        `${words(35, 'one')}\n  - nested detail that is not an opening-summary bullet`,
        words(35, 'two'),
        words(35, 'three'),
      ], ''),
      '',
      words(45, 'paragraph'),
    ].join('\n')

    expect(validateArticleRequirements(withoutH1, DAMAN_REQUIREMENTS)).toEqual([])
  })

  it.each([
    ['two bullets', TWO_BULLETS, 'opening_summary_bullet_count'],
    ['four bullets', FOUR_BULLETS, 'opening_summary_bullet_count'],
    ['36-word bullet', THIRTY_SIX_WORD_BULLET, 'opening_summary_bullet_words'],
    ['46-word paragraph', FORTY_SIX_WORD_PARAGRAPH, 'paragraph_words'],
  ] as const)('flags %s', (_name, markdown, code) => {
    expect(validateArticleRequirements(markdown, DAMAN_REQUIREMENTS))
      .toEqual(expect.arrayContaining([expect.objectContaining({ code })]))
  })

  it('reports every structural violation without treating article furniture as prose', () => {
    const invalid = [
      openingSummary([words(36, 'overLimit'), words(35, 'two')]),
      '',
      words(46, 'paragraph'),
      '',
      '## Evidence',
      '',
      '![Reader-facing image](https://example.com/image.jpg)',
      '',
      '```txt',
      words(100, 'code'),
      '```',
      '',
      '---',
      'Sources:',
      '1. Reuters — https://example.com/source',
      '[^1]: a footnote that must not become a paragraph violation',
    ].join('\n')

    expect(validateArticleRequirements(invalid, DAMAN_REQUIREMENTS)).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'opening_summary_bullet_count', actual: 2, expected: 3 }),
      expect.objectContaining({ code: 'opening_summary_bullet_words', actual: 36, max: 35 }),
      expect.objectContaining({ code: 'paragraph_words', actual: 46, max: 45 }),
    ]))
  })

  it('requires the opening summary only when the confirmed requirement enables it', () => {
    const noSummary = `# Oil and the United Arab Emirates\n\n${words(45, 'paragraph')}`

    expect(validateArticleRequirements(noSummary, DAMAN_REQUIREMENTS)).toContainEqual({
      code: 'opening_summary_missing', actual: 0, expected: 3,
    })
    expect(validateArticleRequirements(noSummary, {
      ...DAMAN_REQUIREMENTS,
      openingSummary: { ...DAMAN_REQUIREMENTS.openingSummary, enabled: false },
    })).toEqual([])
  })

  it('does not count named footnotes or reference-style image alt text as reader prose', () => {
    const articleWithReaderFurniture = [
      openingSummary([words(35, 'one'), words(35, 'two'), words(35, 'three')]),
      '',
      `${words(45, 'paragraph')} [^source-note]`,
      '',
      `![${words(46, 'imageAlt')}][oil-terminal]`,
      '',
      '[oil-terminal]: https://example.com/oil-terminal.jpg',
      '[^source-note]: A named source footnote.',
    ].join('\n')

    expect(validateArticleRequirements(articleWithReaderFurniture, DAMAN_REQUIREMENTS)).toEqual([])
  })

  it('fails closed when the Markdown lexer cannot scan even if the summary is disabled', () => {
    vi.spyOn(marked, 'lexer').mockImplementationOnce(() => {
      throw new Error('lexer unavailable')
    })

    expect(() => validateArticleRequirements(words(45, 'paragraph'), {
      ...DAMAN_REQUIREMENTS,
      openingSummary: { ...DAMAN_REQUIREMENTS.openingSummary, enabled: false },
    })).toThrow(/could not parse article requirements/i)
  })
})
