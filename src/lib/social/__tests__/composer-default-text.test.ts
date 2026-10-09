/**
 * ENG-1214 — the publish composer opens with the caption a video we made posts with, so a video
 * carousel's "🎥 @creator" line (ENG-1038) is in the box instead of being dropped.
 */
import { describe, it, expect, vi } from 'vitest'

// The caption helpers' module also stores and downloads videos; those need a configured storage URL.
vi.mock('@/lib/clip-reel/store-reel', () => ({ storeClipReel: vi.fn(), deleteStoredReel: vi.fn() }))
vi.mock('@/lib/clip-reel/prepare-reel', () => ({ recordComposeCost: vi.fn(), fetchKeptSource: vi.fn() }))

import { composerDefaultText } from '../post-capabilities'
import { buildReelContent } from '@/lib/clip-reel/create-reel-output'
import { videoCarouselCaption } from '@/lib/clip-reel/video-carousel'

const CAROUSEL_CAPTION = 'Rain is forecast across the UAE this weekend.'
const CREDIT = '🎥 @gulfnews on Instagram'

function details(content: unknown, carouselCaption?: string) {
  return {
    content,
    carousel_copy: carouselCaption === undefined ? null : { caption: carouselCaption, slides: [{ content: { headline: 'Rain' } }] },
    video_status: 'completed' as const,
    video_url: 'https://video/x.mp4',
    generated_image_urls: ['https://img/1.png'],
  }
}

describe('composerDefaultText (ENG-1214)', () => {
  it('a video carousel opens with its stored caption: photo credit and creator credit kept', () => {
    // The exact caption the video carousel maker stores, built by its own helpers.
    const caption = videoCarouselCaption(CAROUSEL_CAPTION, 'Photo: gulfnews.com', [CREDIT])
    const content = buildReelContent({
      kind: 'video_carousel',
      headline: 'Rain this weekend',
      caption,
      credit: '',
      durationSeconds: 20,
      footage: { source_post_url: 'https://instagram.com/p/x', owner_handle: 'gulfnews', licence_note: null },
      videoCarouselOf: { carouselId: 'car-1', reelPieceId: 'reel-1' },
    })
    // It also carries the SOURCE carousel's copy, whose caption has no creator credit.
    const text = composerDefaultText(details(content, CAROUSEL_CAPTION))
    expect(text).toBe(`${CAROUSEL_CAPTION}\n\nPhoto: gulfnews.com\n\n${CREDIT}`)
    expect(text).toContain(CREDIT)
  })

  it('every creator credit line of a video carousel is kept', () => {
    const caption = videoCarouselCaption(CAROUSEL_CAPTION, '', [CREDIT, '🎥 @wam on TikTok'])
    const text = composerDefaultText(details({ kind: 'video_carousel', text: caption }, CAROUSEL_CAPTION))
    expect(text).toContain(CREDIT)
    expect(text).toContain('🎥 @wam on TikTok')
  })

  it('a single reposted clip reel opens with its caption and its credit', () => {
    const text = composerDefaultText(details({ kind: 'clip_reel', text: `Floods close a road.\n\n${CREDIT}` }))
    expect(text).toBe(`Floods close a road.\n\n${CREDIT}`)
  })

  it('a video carousel with an empty stored caption falls back to the carousel caption', () => {
    expect(composerDefaultText(details({ kind: 'video_carousel', text: '  ' }, CAROUSEL_CAPTION))).toBe(CAROUSEL_CAPTION)
  })

  it('an ordinary carousel still opens with its authored caption', () => {
    expect(composerDefaultText(details('CAROUSEL_FORMAT', CAROUSEL_CAPTION))).toBe(CAROUSEL_CAPTION)
  })

  it('an empty carousel caption still falls through to the assembled slide text', () => {
    expect(composerDefaultText(details('CAROUSEL_FORMAT', ''))).toBe('Rain')
  })

  it('a text piece opens with its body', () => {
    expect(composerDefaultText(details({ content: { body: 'A real article body.' } }))).toBe('A real article body.')
  })
})
