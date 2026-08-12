/**
 * Tests for `src/lib/wizard/serialize-content.ts`.
 *
 * Pins the download text serialization extracted from Step6GenerateContent's
 * handleDownload. Covers every recognized content shape plus the two fallbacks.
 */
import { describe, it, expect } from 'vitest'
import { serializeContentToText } from '@/lib/wizard/serialize-content'

describe('serializeContentToText', () => {
  it('serializes a 2-person podcast script as speaker-prefixed dialogue', () => {
    const content = {
      script: {
        segments: [
          { dialogue: [
            { speaker: 'Ali', text: 'Welcome back.' },
            { speaker: 'Aisha', text: 'Glad to be here.' },
          ] },
          { dialogue: [
            { speaker: 'Ali', text: 'Today we cover the news.' },
          ] },
        ],
      },
    }
    expect(serializeContentToText(content)).toBe(
      'Ali: Welcome back.\nAisha: Glad to be here.\n\nAli: Today we cover the news.'
    )
  })

  it('serializes a single-voice audio script by joining segment scripts', () => {
    const content = {
      script: {
        segments: [
          { segment_name: 'intro', script: 'Hello and welcome.' },
          { segment_name: 'body', script: 'Here is the story.' },
        ],
      },
    }
    expect(serializeContentToText(content)).toBe('Hello and welcome.\n\nHere is the story.')
  })

  it('serializes a LinkedIn post via its full_text', () => {
    const content = {
      content: { hook: 'Big news', full_text: 'The whole post body.', closing: 'Thoughts?' },
    }
    expect(serializeContentToText(content)).toBe('The whole post body.')
  })

  it('serializes a tweet thread by joining tweet text', () => {
    const content = {
      content: {
        tweets: [
          { text: 'Tweet one', character_count: 9 },
          { text: 'Tweet two', character_count: 9 },
        ],
      },
    }
    expect(serializeContentToText(content)).toBe('Tweet one\n\nTweet two')
  })

  it('includes a tweet thread canonical sources footer without changing tweet text', () => {
    const content = {
      content: {
        tweets: [{ text: 'Tweet one', character_count: 9 }],
        sources_footer: '\n\n---\nSources:\n1. Reuters — https://reuters.com/a',
      },
    }
    expect(serializeContentToText(content)).toBe(
      'Tweet one\n\n---\nSources:\n1. Reuters — https://reuters.com/a',
    )
  })

  it('serializes a newsletter with subject, sections, and CTA', () => {
    const content = {
      content: {
        subject_line: 'Weekly Digest',
        preview_text: 'Your week in news',
        greeting: 'Hi there,',
        introduction: 'This week was busy.',
        sections: [
          { heading: 'Story A', body: 'Body A', key_takeaway: 'Takeaway A' },
          { heading: 'Story B', body: 'Body B' },
        ],
        cta: { text: 'Read more' },
        sign_off: 'Cheers',
      },
    }
    const out = serializeContentToText(content)
    expect(out).toContain('Subject: Weekly Digest')
    expect(out).toContain('## Story A')
    expect(out).toContain('> Takeaway A')
    expect(out).toContain('## Story B')
    expect(out).toContain('Read more')
    expect(out).toContain('Cheers')
    // Section B has no key_takeaway → no stray blockquote for it
    expect(out).not.toContain('> Body B')
  })

  it('includes a Newsletter canonical sources footer', () => {
    const content = {
      content: {
        subject_line: 'Weekly Digest', preview_text: 'Preview', greeting: 'Hello', introduction: 'Intro',
        sections: [], cta: { text: 'Read more' }, sign_off: 'Cheers',
        sources_footer: '\n\n---\nSources:\n1. Reuters — https://reuters.com/a',
      },
    }
    expect(serializeContentToText(content)).toContain('1. Reuters — https://reuters.com/a')
  })

  it('serializes a blog post with title, sections, and conclusion', () => {
    const content = {
      content: {
        title: 'My Article',
        introduction: 'Intro paragraph.',
        sections: [{ heading: 'Part 1', body: 'Body 1' }],
        conclusion: 'Wrapping up.',
      },
    }
    const out = serializeContentToText(content)
    expect(out).toContain('# My Article')
    expect(out).toContain('Intro paragraph.')
    expect(out).toContain('## Part 1')
    expect(out).toContain('Wrapping up.')
  })

  it('falls back to the body field for unstructured content', () => {
    expect(serializeContentToText({ body: 'just a plain body' })).toBe('just a plain body')
  })

  it('falls back to pretty-printed JSON when no body and no known shape', () => {
    const content = { mystery: 'shape', value: 42 }
    expect(serializeContentToText(content)).toBe(JSON.stringify(content, null, 2))
  })
})
