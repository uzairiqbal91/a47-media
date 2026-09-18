/**
 * ENG-179 R9 — a format marker must never become the composer's default text.
 *
 * `extractBestText` is the single source of the LinkedIn/X composer's default text, the Copy button
 * and the .txt download. A carousel's `content` is the bare `'CAROUSEL_FORMAT'` discriminator, and
 * the string branch once returned such markers verbatim, so the operator's post pre-filled with the
 * literal marker.
 *
 * The sentinel guard is shared with `resolveArticleBody` (`isFormatSentinel`) rather than re-listed
 * here, so a future format marker cannot be handled in one place and leak through the other.
 */
import { describe, it, expect } from 'vitest'
import { extractBestText } from '../post-capabilities'

describe('extractBestText — a format marker never reaches the composer', () => {
  it('a carousel falls through to its assembled slide text instead of returning CAROUSEL_FORMAT', () => {
    const text = extractBestText({
      content: 'CAROUSEL_FORMAT',
      carousel_copy: { slides: [{ content: { headline: 'Slide one' } }] },
      video_status: null,
      video_url: null,
      generated_image_urls: null,
    })
    expect(text).not.toContain('CAROUSEL_FORMAT')
    expect(text).toContain('Slide one')
  })

  it('leaves ordinary article content untouched', () => {
    const text = extractBestText({
      content: { content: { body: 'A real article body.' } },
      carousel_copy: null,
      video_status: null,
      video_url: null,
      generated_image_urls: null,
    })
    expect(text).toContain('A real article body.')
  })

  it('includes a Newsletter canonical sources footer in composer text', () => {
    const text = extractBestText({
      content: {
        generation_meta: { format: 'Newsletter' },
        content: {
          subject_line: 'Weekly', preview_text: 'Preview', greeting: 'Hello', introduction: 'Intro',
          sections: [], cta: { text: 'Read', button_text: 'Open' }, sign_off: 'Bye',
          sources_footer: '\n\n---\nSources:\n1. Reuters — https://reuters.com/a',
        },
        quality_checks: {},
      },
      carousel_copy: null,
      video_status: null,
      video_url: null,
      generated_image_urls: null,
    })

    expect(text).toContain('1. Reuters — https://reuters.com/a')
  })

  it('includes a Tweet Thread canonical footer after the tweet text', () => {
    const text = extractBestText({
      content: {
        generation_meta: { format: 'Tweet Thread 5' },
        content: {
          thread_hook: 'Thread',
          tweets: [{ position: 1, text: 'Tweet one', character_count: 9, tweet_type: 'hook', has_media_hook: false }],
          sources_footer: '\n\n---\nSources:\n1. Reuters — https://reuters.com/a',
        },
        quality_checks: {},
      },
      carousel_copy: null,
      video_status: null,
      video_url: null,
      generated_image_urls: null,
    })

    expect(text).toBe('Tweet one\n\n---\nSources:\n1. Reuters — https://reuters.com/a')
  })
})
