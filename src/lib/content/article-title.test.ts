import { describe, expect, it } from 'vitest'

import { generatedContentTitles, resolveArticleTextTitle } from './article-title'

const OIL_UAE = 'Oil and the United Arab Emirates'
const OPEC_EXIT = 'OPEC exit reshapes regional production outlook'

describe('resolveArticleTextTitle', () => {
  it('uses generated evergreen title only for text', () => {
    expect(resolveArticleTextTitle({
      modality: 'text',
      generatedTitle: OIL_UAE,
      sourceTitle: OPEC_EXIT,
    })).toBe(OIL_UAE)
    expect(resolveArticleTextTitle({
      modality: 'video',
      generatedTitle: OIL_UAE,
      sourceTitle: OPEC_EXIT,
    })).toBe(OPEC_EXIT)
  })

  it('uses the protected topic only as a text fallback', () => {
    expect(resolveArticleTextTitle({
      modality: 'text',
      generatedTitle: '   ',
      protectedTopic: OIL_UAE,
      sourceTitle: OPEC_EXIT,
    })).toBe(OIL_UAE)
    expect(resolveArticleTextTitle({
      modality: 'audio',
      protectedTopic: OIL_UAE,
      sourceTitle: OPEC_EXIT,
    })).toBe(OPEC_EXIT)
  })

  it('retains source-title precedence for legacy non-text output', () => {
    expect(resolveArticleTextTitle({
      modality: 'carousel',
      generatedTitle: OIL_UAE,
      sourceTitle: OPEC_EXIT,
    })).toBe(OPEC_EXIT)
    expect(resolveArticleTextTitle({
      modality: null,
      generatedTitle: OIL_UAE,
      sourceTitle: null,
    })).toBe('Untitled')
  })
})

describe('generatedContentTitles', () => {
  it('returns every distinct root and nested title that a reader-facing surface can render', () => {
    expect(generatedContentTitles({
      title: OIL_UAE,
      content: { title: OPEC_EXIT },
    })).toEqual([OIL_UAE, OPEC_EXIT])

    expect(generatedContentTitles({
      title: `  ${OIL_UAE}  `,
      content: { title: OIL_UAE },
    })).toEqual([OIL_UAE])
  })
})
