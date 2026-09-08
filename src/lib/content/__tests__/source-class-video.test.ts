/**
 * ENG-568 — `video` joins the closed source-class enum, and has to survive the one hop that copies
 * `news.sources` into `content_outputs.sources`.
 *
 * That hop is a WHITELIST. A field it does not name is dropped, and a dropped `source_class` means
 * the writer is told "quote only what was said" while the persisted row the judge and the publish
 * gate read says nothing at all — the two disagreeing about what a source IS. The round-trip below
 * is the cheap guard against that.
 */
import { describe, it, expect } from 'vitest'
import {
  SOURCE_CLASSES,
  isVideoSourceClass,
  formatSourceFootnote,
  isSourceClass,
  normalizeSources,
  sourceClassNote,
} from '@/lib/content/sources'

const VIDEO = {
  url: 'https://www.tiktok.com/@tiktok/video/7680721699171601694',
  title: '@tiktok on TikTok',
  source_name: '@tiktok',
  excerpt: 'The fee drops in October.',
  excerpt_hash: 'a'.repeat(64),
  excerpt_v: 2,
  source_class: 'video' as const,
}
const PAGE = { url: 'https://www.reuters.com/world/story', title: 'Fees change', source_name: 'reuters.com' }

describe('the enum', () => {
  it('carries all three members, and narrows an untrusted jsonb value to them', () => {
    expect([...SOURCE_CLASSES]).toEqual(['press_release', 'video', 'video_captions'])
    expect(isSourceClass('video')).toBe(true)
    expect(isSourceClass('video_captions')).toBe(true)
    expect(isSourceClass('press_release')).toBe(true)
    expect(isSourceClass('VIDEO')).toBe(false)
    expect(isSourceClass('transcript')).toBe(false)
    expect(isSourceClass(null)).toBe(false)
  })

  /**
   * ENG-577 — the guard that stops the corroboration gate silently narrowing. `content-class.ts`
   * used to compare against the single string `'video'`; every video-bearing class has to be in
   * this set or a piece sourced only to that class publishes as corroborated.
   */
  it('counts every video-bearing class as a video source', () => {
    expect(isVideoSourceClass('video')).toBe(true)
    expect(isVideoSourceClass('video_captions')).toBe(true)
    expect(isVideoSourceClass('press_release')).toBe(false)
    expect(isVideoSourceClass(null)).toBe(false)
    // The real invariant: no member may be a video class without being listed as one.
    for (const member of SOURCE_CLASSES) {
      if (member.startsWith('video')) expect(isVideoSourceClass(member)).toBe(true)
    }
  })

  it('every member renders a note — an unhandled case would reach a writer prompt as undefined', () => {
    for (const member of SOURCE_CLASSES) {
      const note = sourceClassNote(member)
      expect(typeof note).toBe('string')
      expect(note.length).toBeGreaterThan(20)
    }
  })

  it('the video note tells the writer to quote only what was said', () => {
    const note = sourceClassNote('video')
    expect(note).toMatch(/transcript/i)
    expect(note).toMatch(/quote only/i)
    expect(note).toMatch(/never describe it as a published report|never call it a published report|never/i)
  })
})

describe('the news.sources → content_outputs.sources hop', () => {
  it('preserves `video` alongside the verification carriage', () => {
    const [out] = normalizeSources([VIDEO])
    expect(out.source_class).toBe('video')
    expect(out.excerpt).toBe('The fee drops in October.')
    expect(out.excerpt_v).toBe(2)
  })

  it('drops a class that is not in the enum rather than passing a string through', () => {
    const [out] = normalizeSources([{ ...VIDEO, source_class: 'made_up' as never }])
    expect(out.source_class).toBeUndefined()
  })

  it('leaves an ordinary page unlabelled', () => {
    const [out] = normalizeSources([PAGE])
    expect(out.source_class).toBeUndefined()
  })
})

describe('the published footnote', () => {
  it('marks a transcript so a reader knows before they click', () => {
    const footnote = formatSourceFootnote([VIDEO, PAGE])
    expect(footnote).toContain('1. @tiktok (video) — https://www.tiktok.com/@tiktok/video/7680721699171601694')
    expect(footnote).toContain('2. reuters.com — https://www.reuters.com/world/story')
  })

  it('an ordinary source list is byte-identical to before', () => {
    expect(formatSourceFootnote([PAGE])).toBe(
      '\n\n---\nSources:\n1. reuters.com — https://www.reuters.com/world/story',
    )
  })
})
