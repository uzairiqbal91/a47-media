import { describe, expect, it } from 'vitest'

import {
  agentMediaTitle,
  carouselCoverHeadline,
  generatedContentTitles,
  madeVideoTitle,
  resolveArticleTextTitle,
  resolveNonTextPieceTitle,
} from './article-title'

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

describe('carouselCoverHeadline', () => {
  it('prefers the on-slide source headline', () => {
    expect(carouselCoverHeadline({
      slides: [{
        source_content: { headline: 'E311 drops to 100km/h—101 gets you fined' },
        content: { headline: 'Abu Dhabi\'s E311 Speed Crackdown: 100km/h Limit, Zero Tolerance' },
      }],
    })).toBe('E311 drops to 100km/h—101 gets you fined')
  })

  it('returns null when there is no slide copy', () => {
    expect(carouselCoverHeadline({ slides: [] })).toBeNull()
    expect(carouselCoverHeadline(null)).toBeNull()
  })
})

describe('resolveNonTextPieceTitle', () => {
  it('uses cover copy, then the protected topic, and ignores writer scaffolding', () => {
    expect(resolveNonTextPieceTitle({
      sourceTitle: null,
      carouselCopy: { slides: [{ source_content: { headline: 'E311 drops to 100km/h' } }] },
    })).toBe('E311 drops to 100km/h')
    expect(resolveNonTextPieceTitle({
      sourceTitle: null,
      protectedTopic: 'Abu Dhabi E311 speed limit reduction to 100km/h',
    })).toBe('Abu Dhabi E311 speed limit reduction to 100km/h')
    expect(resolveNonTextPieceTitle({ sourceTitle: null })).toBe('Untitled')
  })

  it('names agent_media story/ad cards from content.title (ENG-2423)', () => {
    expect(resolveNonTextPieceTitle({
      sourceTitle: null,
      content: { kind: 'agent_media', modality: 'video', title: 'The Missing Note' },
    })).toBe('The Missing Note')
    expect(agentMediaTitle({ kind: 'agent_media', title: 'The Missing Note' })).toBe('The Missing Note')
    expect(agentMediaTitle({ kind: 'clip_reel', title: 'The Missing Note' })).toBeNull()
  })
})

describe('madeVideoTitle (ENG-1222)', () => {
  const HEADLINE = 'Video shows traditionally dressed robots presented with a stroller at an expo.'

  it.each(['clip_reel', 'slideshow_reel', 'video_carousel'])('names a %s by its own title', (kind) => {
    expect(madeVideoTitle({ kind, title: HEADLINE, headline: 'other' })).toBe(HEADLINE)
  })

  it('falls back to the headline when the title is blank', () => {
    expect(madeVideoTitle({ kind: 'clip_reel', title: '  ', headline: HEADLINE })).toBe(HEADLINE)
  })

  it('ignores any piece that is not a video we made', () => {
    expect(madeVideoTitle({ kind: 'agent_media', title: HEADLINE })).toBeNull()
    expect(madeVideoTitle({ content: { title: HEADLINE } })).toBeNull()
    expect(madeVideoTitle('CAROUSEL_FORMAT')).toBeNull()
    expect(madeVideoTitle(null)).toBeNull()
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
