import { describe, expect, it } from 'vitest'

import { isArticleTextRequest, isScalarArticleTextRequest } from './article-text-format'

describe('isArticleTextRequest', () => {
  it('uses explicit structured article intent even when the subject contains a script keyword', () => {
    expect(isArticleTextRequest({
      intent: {
        modality: 'text',
        description: 'A long-form article about the Python script behind the outage',
        textKind: 'article',
      },
      formatSpecName: 'Custom Text',
    })).toBe(true)
  })

  it('keeps non-article text out of article-only transforms regardless of prompt wording', () => {
    expect(isArticleTextRequest({
      intent: {
        modality: 'text',
        description: 'An article-style introduction followed by a 60-second video script',
        textKind: 'non_article',
      },
      formatSpecName: 'Custom Text',
    })).toBe(false)
  })

  it('does not treat legacy or malformed intent as proof of article intent', () => {
    expect(isArticleTextRequest({
      intent: {
        modality: 'text',
        description: 'A long-form article',
      },
      formatSpecName: 'Custom Text',
    })).toBe(false)
    expect(isArticleTextRequest({
      intent: {
        modality: 'text',
        description: 'A long-form article',
        textKind: 'essay',
      } as never,
      formatSpecName: 'Custom Text',
    } as never)).toBe(false)
  })

  it('requires text modality as well as article kind', () => {
    expect(isArticleTextRequest({
      intent: {
        modality: 'carousel',
        description: 'An article carousel',
        textKind: 'article',
      },
      formatSpecName: 'Custom Text',
    })).toBe(false)
  })

  it.each(['Blog Post Long', 'Blog Post Short'])(
    'recognizes the legacy fixed article schema %s',
    (formatSpecName) => {
      expect(isArticleTextRequest({ intent: undefined, formatSpecName })).toBe(true)
    },
  )

  it('keeps a fixed Blog article gated when legacy intent lacks textKind', () => {
    expect(isArticleTextRequest({
      intent: {
        modality: 'text',
        description: 'Legacy format intent from before textKind existed',
      },
      formatSpecName: 'Blog Post Long',
    })).toBe(true)
  })

  it.each([
    'Newsletter',
    'Tweet Thread 5',
    'Tweet Thread 12',
    'LinkedIn Post',
    'Text Post',
    'Custom Text',
    undefined,
  ])('does not infer article intent for legacy fixed format %s', (formatSpecName) => {
    expect(isArticleTextRequest({ intent: undefined, formatSpecName })).toBe(false)
  })

  it('limits scalar-body hard gates to explicit free-form articles', () => {
    expect(isScalarArticleTextRequest({
      intent: {
        modality: 'text',
        description: 'A reported article',
        textKind: 'article',
      },
      formatSpecName: 'Custom Text',
    })).toBe(true)
    expect(isScalarArticleTextRequest({
      intent: undefined,
      formatSpecName: 'Blog Post Long',
    })).toBe(false)
  })
})
