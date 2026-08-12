import { afterEach, describe, expect, it, vi } from 'vitest'
import { marked } from 'marked'

import type { ArticleRequirements } from '@/lib/lens/writer-constraints'
import {
  openingSummaryClaimsArePreserved,
  readerFacingProseIsPreserved,
  validateArticleRequirements,
} from './article-requirements'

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

  it('applies both summary and paragraph caps to a loose opening-summary continuation', () => {
    const looseOpeningItem = [
      '# Oil and the United Arab Emirates',
      '',
      `- ${words(20, 'firstBlock')}`,
      '',
      `  ${words(46, 'continuation')}`,
      `- ${words(35, 'two')}`,
      `- ${words(35, 'three')}`,
      '',
      words(45, 'paragraph'),
    ].join('\n')

    expect(validateArticleRequirements(looseOpeningItem, DAMAN_REQUIREMENTS)).toEqual(expect.arrayContaining([
      { code: 'opening_summary_bullet_words', index: 0, actual: 66, max: 35 },
      { code: 'paragraph_words', index: 0, actual: 46, max: 45 },
    ]))
  })

  it('does not let a model-authored Sources marker hide later over-limit prose', () => {
    const hiddenOverLimit = [
      openingSummary([words(35, 'one'), words(35, 'two'), words(35, 'three')]),
      '',
      words(45, 'beforeMarker'),
      '',
      '---',
      'Sources:',
      '1. Model supplied — https://example.com/model-source',
      '',
      words(46, 'afterMarker'),
    ].join('\n')

    expect(validateArticleRequirements(hiddenOverLimit, DAMAN_REQUIREMENTS)).toContainEqual({
      code: 'paragraph_words', index: 2, actual: 46, max: 45,
    })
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

describe('readerFacingProseIsPreserved', () => {
  it('rejects replacing an opening-summary claim with unrelated no-number prose', () => {
    const before = [
      '# Oil and the United Arab Emirates',
      '',
      `- ${words(36, 'oilClaim')}`,
      '- Oil revenue supports public investment.',
      '- Oil production informs long-term planning.',
      '',
      'Oil has shaped the United Arab Emirates economy for decades.',
    ].join('\n')
    const after = before.replace(
      `- ${words(36, 'oilClaim')}`,
      '- OPEC withdrawal will settle every unresolved regional energy question.',
    )

    expect(readerFacingProseIsPreserved(before, after)).toBe(false)
  })

  it('rejects deleting a unique epistemic qualifier while shortening a summary claim', () => {
    const claim = `Oil may support investment ${words(32, 'context')}`
    const before = [
      '# Oil and the United Arab Emirates',
      '',
      `- ${claim}`,
      '- Oil revenue supports public investment.',
      '- Oil production informs long-term planning.',
      '',
      'Oil has shaped the United Arab Emirates economy for decades.',
    ].join('\n')
    const after = before.replace(`- ${claim}`, `- ${claim.replace(' may', '')}`)

    expect(readerFacingProseIsPreserved(before, after)).toBe(false)
  })

  it('rejects deleting repeated negations that invert an opening-summary claim', () => {
    const claim = `The plan is not approved and not ready ${words(27, 'context')}`
    const before = [
      '# Oil and the United Arab Emirates',
      '',
      `- ${claim}`,
      '- Oil revenue supports public investment.',
      '- Oil production informs long-term planning.',
      '',
      'Oil has shaped the United Arab Emirates economy for decades.',
    ].join('\n')
    const after = before.replace(`- ${claim}`, `- ${claim.replaceAll(' not', '')}`)

    expect(readerFacingProseIsPreserved(before, after)).toBe(false)
  })

  it('rejects deleting repeated unlisted epistemic wording from an opening-summary claim', () => {
    const claim = `The plan is unlikely approved and unlikely ready ${words(28, 'context')}`
    const before = [
      '# Oil and the United Arab Emirates',
      '',
      `- ${claim}`,
      '- Oil revenue supports public investment.',
      '- Oil production informs long-term planning.',
      '',
      'Oil has shaped the United Arab Emirates economy for decades.',
    ].join('\n')
    const after = before.replace(`- ${claim}`, `- ${claim.replaceAll(' unlikely', '')}`)

    expect(openingSummaryClaimsArePreserved(before, after)).toBe(false)
    expect(readerFacingProseIsPreserved(before, after)).toBe(false)
  })

  it('rejects invented opening-summary claims when the original had no summary', () => {
    const body = [
      '# Oil and the United Arab Emirates',
      '',
      'Oil has shaped the United Arab Emirates economy for decades.',
      '',
      'Export revenue supports public investment and diversification.',
      '',
      'Production policy affects long-term national planning.',
    ].join('\n')
    const withInventedSummary = body.replace('# Oil and the United Arab Emirates', [
      '# Oil and the United Arab Emirates',
      '',
      '- OPEC withdrawal will solve every regional policy question.',
      '- New production rules guarantee permanent economic growth.',
      '- Member states have already approved a binding exit timetable.',
    ].join('\n'))

    expect(readerFacingProseIsPreserved(body, withInventedSummary)).toBe(false)
  })

  it('rejects a changed claim in a later list', () => {
    const before = [
      '# Oil and the United Arab Emirates',
      '',
      '- Oil supports investment.',
      '- Oil informs planning.',
      '- Oil connects the country to trade.',
      '',
      'Oil has shaped the United Arab Emirates economy for decades.',
      '',
      '## Policy effects',
      '',
      '- Export income supports public services.',
      '- Production policy guides investment.',
    ].join('\n')
    const after = before.replace(
      '- Production policy guides investment.',
      '- Production policy removes every investment risk.',
    )

    expect(readerFacingProseIsPreserved(before, after)).toBe(false)
  })

  it('rejects changing a GFM table claim while splitting an over-limit paragraph', () => {
    const bodyWords = words(46, 'oil').split(' ')
    const before = [
      '# Oil and the United Arab Emirates',
      '',
      bodyWords.join(' '),
      '',
      '| Export plan | Status |',
      '| --- | --- |',
      '| Revenue target | not approved |',
    ].join('\n')
    const after = [
      '# Oil and the United Arab Emirates',
      '',
      bodyWords.slice(0, 23).join(' '),
      '',
      bodyWords.slice(23).join(' '),
      '',
      '| Export plan | Status |',
      '| --- | --- |',
      '| Revenue target | approved |',
    ].join('\n')

    expect(readerFacingProseIsPreserved(before, after)).toBe(false)
  })

  it('allows paragraph re-wrapping when existing summary bullets remain exact', () => {
    const longBullet = Array.from({ length: 36 }, () => 'context').join(' ')
    const bodyWords = words(46, 'body').split(' ')
    const before = [
      '# Oil and the United Arab Emirates',
      '',
      `- ${longBullet}`,
      '- Oil revenue supports public investment.',
      '- Oil production informs long-term planning.',
      '',
      bodyWords.join(' '),
    ].join('\n')
    const after = [
      '# Oil and the United Arab Emirates',
      '',
      `- ${longBullet}`,
      '- Oil revenue supports public investment.',
      '- Oil production informs long-term planning.',
      '',
      bodyWords.slice(0, 23).join(' '),
      '',
      bodyWords.slice(23).join(' '),
    ].join('\n')

    expect(readerFacingProseIsPreserved(before, after)).toBe(true)
  })

  it('allows a missing summary to be extracted from distinct body sentences', () => {
    const before = [
      '# Oil and the United Arab Emirates',
      '',
      'Oil has shaped the United Arab Emirates economy for decades.',
      '',
      'Export revenue supports public investment and diversification.',
      '',
      'Production policy affects long-term national planning.',
    ].join('\n')
    const after = before.replace('# Oil and the United Arab Emirates', [
      '# Oil and the United Arab Emirates',
      '',
      '- Oil has shaped the United Arab Emirates economy for decades.',
      '- Export revenue supports public investment and diversification.',
      '- Production policy affects long-term national planning.',
    ].join('\n'))

    expect(readerFacingProseIsPreserved(before, after)).toBe(true)
  })
})
