/**
 * ENG-179 R9 — the graphic's caption has to reach the thing that actually publishes.
 *
 * `extractBestText` is the single source of the LinkedIn/X composer's default text, the Copy button
 * and the .txt download. A graphic's `content` is the bare `'INFOGRAPHIC_FORMAT'` discriminator, and
 * the string branch returned it verbatim — so the caption this change exists to produce reached the
 * feed card and the detail panel, and then the operator's post pre-filled with the literal marker.
 *
 * The sentinel guard is shared with `resolveArticleBody` (`isFormatSentinel`) rather than re-listed
 * here, so a future format marker cannot be handled in one place and leak through the other.
 */
import { describe, it, expect } from 'vitest'
import { extractBestText, getCapabilities } from '../post-capabilities'

describe('extractBestText — a graphic posts its caption, never its format marker', () => {
  it('returns the caption for a rendered graphic', () => {
    const text = extractBestText({
      content: 'INFOGRAPHIC_FORMAT',
      infographic_image: { image_url: 'https://cdn.example/g.png', caption: 'Port fees jump 40%\n\n#shipping' },
      carousel_copy: null,
      video_status: null,
      video_url: null,
      generated_image_urls: null,
    })
    expect(text).toBe('Port fees jump 40%\n\n#shipping')
  })

  it('never returns the sentinel itself, even with no caption to fall back on', () => {
    const text = extractBestText({
      content: 'INFOGRAPHIC_FORMAT',
      infographic_image: { image_url: 'https://cdn.example/g.png' },
      carousel_copy: null,
      video_status: null,
      video_url: null,
      generated_image_urls: null,
    })
    expect(text).not.toContain('INFOGRAPHIC_FORMAT')
    expect(text).toBe('')
  })

  /**
   * The consequence, not just the string: `hasText` gates which platforms are offered. A legacy
   * graphic with no caption has no publishable body, and WordPress/LinkedIn's text path must not be
   * offered on the strength of a discriminator.
   */
  it('a caption-less graphic is not advertised as having post text', () => {
    const caps = getCapabilities({
      content: 'INFOGRAPHIC_FORMAT',
      infographic_image: { image_url: 'https://cdn.example/g.png' },
      carousel_copy: null,
      video_status: null,
      video_url: null,
      generated_image_urls: null,
    })
    expect(caps.hasText).toBe(false)
    expect(caps.hasImage).toBe(true)
  })

  it('a captioned graphic IS text-postable', () => {
    const caps = getCapabilities({
      content: 'INFOGRAPHIC_FORMAT',
      infographic_image: { image_url: 'https://cdn.example/g.png', caption: 'A real caption' },
      carousel_copy: null,
      video_status: null,
      video_url: null,
      generated_image_urls: null,
    })
    expect(caps.hasText).toBe(true)
  })

  it('a carousel falls through to its assembled slide text instead of returning CAROUSEL_FORMAT', () => {
    const text = extractBestText({
      content: 'CAROUSEL_FORMAT',
      infographic_image: null,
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
      infographic_image: null,
      carousel_copy: null,
      video_status: null,
      video_url: null,
      generated_image_urls: null,
    })
    expect(text).toContain('A real article body.')
  })
})
