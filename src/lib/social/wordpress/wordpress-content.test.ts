import { describe, expect, it } from 'vitest'
import { extractWordPressContent } from './wordpress-content'

const FOOTER = '\n\n---\nSources:\n1. Reuters — https://reuters.com/a'

describe('extractWordPressContent structured source footer', () => {
  it('includes a Newsletter canonical footer in exported markdown', () => {
    const extracted = extractWordPressContent({
      content: {
        generation_meta: { format: 'Newsletter' },
        content: {
          subject_line: 'Weekly', preview_text: 'Preview', greeting: 'Hello', introduction: 'Intro',
          sections: [], cta: { text: 'Read', button_text: 'Open' }, sign_off: 'Bye', sources_footer: FOOTER,
        },
        quality_checks: {},
      },
    } as never)

    expect(extracted?.markdown).toContain('1. Reuters — https://reuters.com/a')
  })

  it('exports a Tweet Thread plus its canonical footer without merging it into a tweet', () => {
    const extracted = extractWordPressContent({
      content: {
        generation_meta: { format: 'Tweet Thread 5' },
        content: {
          thread_hook: 'Energy thread',
          tweets: [
            { position: 1, text: 'Tweet one', character_count: 9, tweet_type: 'hook', has_media_hook: false },
            { position: 2, text: 'Tweet two', character_count: 9, tweet_type: 'evidence', has_media_hook: false },
          ],
          sources_footer: FOOTER,
        },
        quality_checks: {},
      },
    } as never)

    expect(extracted).toMatchObject({ title: 'Energy thread' })
    expect(extracted?.markdown).toContain('Tweet one\n\nTweet two')
    expect(extracted?.markdown).toContain('1. Reuters — https://reuters.com/a')
  })
})
