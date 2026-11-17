import { describe, expect, it } from 'vitest'
import { getPostablePlatforms, readChosenSlide, xCarouselImageNote } from '../posting-registry'
import type { ContentOutputDetails } from '@/types/content-output'

function output(overrides: Partial<ContentOutputDetails>): ContentOutputDetails {
  return { id: 'output-1', ...overrides }
}

describe('format-aware social publishing registry', () => {
  it('offers only YouTube, TikTok, Facebook, X and Instagram for completed video', () => {
    const platforms = getPostablePlatforms(
      'video',
      'Vertical Video',
      output({ video_status: 'completed', video_url: 'https://cdn.example/video.mp4' }),
    ).map((entry) => entry.platform)

    expect(platforms).toEqual(['youtube', 'tiktok', 'facebook', 'x', 'instagram'])
    expect(platforms).not.toContain('linkedin')
    expect(platforms).not.toContain('wordpress')
  })

  it('does not offer media-only platforms for a LinkedIn text post', () => {
    const platforms = getPostablePlatforms(
      'text',
      'LinkedIn Post',
      output({ content: { content: { full_text: 'A short LinkedIn post.' } } }),
    ).map((entry) => entry.platform)

    expect(platforms).toEqual(['linkedin'])
    expect(platforms).not.toContain('youtube')
    expect(platforms).not.toContain('instagram')
    expect(platforms).not.toContain('tiktok')
  })

  it('offers generic text on X, Facebook and LinkedIn', () => {
    const options = getPostablePlatforms(
      'text',
      'Social Post',
      output({ content: { content: { body: 'A concise social update.' } } }),
    )

    expect(options).toEqual([
      { platform: 'x', postType: 'text', label: 'Post to X' },
      { platform: 'facebook', postType: 'text', label: 'Post text to Facebook' },
      { platform: 'linkedin', postType: 'text', label: 'Post text to LinkedIn' },
    ])
  })

  it('offers supported photo destinations for a single picture', () => {
    const platforms = getPostablePlatforms(
      'graphic',
      'Single-page carousel',
      output({ generated_image_urls: ['https://cdn.example/image.png'] }),
    ).map((entry) => entry.platform)

    expect(platforms).toEqual(['facebook', 'instagram', 'linkedin', 'x', 'tiktok'])
  })

  it('ENG-708 — a Graphic (one picture, stored like a 1-slide carousel) posts as a single image', () => {
    const platforms = getPostablePlatforms(
      'graphic',
      'Graphic',
      output({ generated_image_urls: ['https://cdn.example/graphic.png'] }),
    ).map((entry) => entry.platform)

    expect(platforms).toEqual(['facebook', 'instagram', 'linkedin', 'x', 'tiktok'])
  })

  it('offers Facebook, Instagram, LinkedIn and TikTok for a multi-image carousel', () => {
    const platforms = getPostablePlatforms(
      'graphic',
      'Carousel 5',
      output({
        generated_image_urls: [
          'https://cdn.example/1.png',
          'https://cdn.example/2.png',
          'https://cdn.example/3.png',
          'https://cdn.example/4.png',
          'https://cdn.example/5.png',
        ],
      }),
    ).map((entry) => entry.platform)

    expect(platforms).toEqual(['facebook', 'instagram', 'linkedin', 'tiktok', 'x'])
  })

  it('a carousel of 2 to 4 pictures posts every picture to X', () => {
    const option = getPostablePlatforms(
      'graphic',
      'Carousel 5',
      output({ generated_image_urls: ['https://cdn.example/1.png', 'https://cdn.example/2.png', 'https://cdn.example/3.png', 'https://cdn.example/4.png'] }),
    ).find((entry) => entry.platform === 'x')

    expect(option).toEqual({ platform: 'x', postType: 'image_tweet', label: 'Post images to X' })
    expect(xCarouselImageNote(4)).toBeNull()
  })

  it('a longer carousel still offers X and says only the first 4 pictures go', () => {
    expect(xCarouselImageNote(7)).toBe(
      'X takes 4 pictures in one post. This carousel has 7 slides, so X gets the first 4. The rest stay off that post.',
    )
  })
})

describe('ENG-2090 — one carousel slide', () => {
  it('no choice means every slide', () => {
    expect(readChosenSlide(undefined, 'x', 5)).toEqual({ ok: true, index: null })
    expect(readChosenSlide({ slide: 'all' }, 'facebook', 5)).toEqual({ ok: true, index: null })
  })

  it('a slide number is the picture at that place, starting at 1', () => {
    expect(readChosenSlide({ slide: 1 }, 'x', 5)).toEqual({ ok: true, index: 0 })
    expect(readChosenSlide({ slide: 5 }, 'facebook', 5)).toEqual({ ok: true, index: 4 })
    expect(readChosenSlide({ slide: 2 }, 'instagram', 5)).toEqual({ ok: true, index: 1 })
    expect(readChosenSlide({ slide: 3 }, 'linkedin', 5)).toEqual({ ok: true, index: 2 })
    expect(readChosenSlide({ slide: 4 }, 'tiktok', 5)).toEqual({ ok: true, index: 3 })
  })

  it('a slide that is not on the carousel is refused', () => {
    expect(readChosenSlide({ slide: 6 }, 'x', 5).ok).toBe(false)
    expect(readChosenSlide({ slide: 0 }, 'facebook', 5).ok).toBe(false)
  })

  it('a destination that does not take the carousel cannot take one slide', () => {
    const result = readChosenSlide({ slide: 1 }, 'youtube', 5)
    expect(result.ok).toBe(false)
  })
})

describe('ENG-1179 — a video carousel', () => {
  const vc = (slides: number, extra: Partial<ContentOutputDetails> = {}) => output({
    content: { kind: 'video_carousel' }, video_status: 'completed', video_url: 'https://cdn/feed.mp4',
    generated_image_urls: Array.from({ length: slides }, (_, i) => `https://img/${i}.png`), ...extra,
  })
  it('posts only as an Instagram carousel, whatever its stored format', () => {
    expect(getPostablePlatforms('video', 'Vertical Video', vc(4))).toEqual([{ platform: 'instagram', postType: 'carousel', label: expect.stringMatching(/video first/) }])
  })
  it('nothing without the finished video, without slides, or past Instagram\'s 10 items', () => {
    expect(getPostablePlatforms('video', 'Vertical Video', vc(4, { video_status: 'processing' }))).toEqual([])
    expect(getPostablePlatforms('video', 'Vertical Video', vc(0))).toEqual([])
    expect(getPostablePlatforms('video', 'Vertical Video', vc(10))).toEqual([])
  })
})
