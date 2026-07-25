import { describe, expect, it } from 'vitest'
import { getPostablePlatforms } from '../posting-registry'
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

  it('maps generic text to one Post for Me X post rather than a direct-API thread', () => {
    const options = getPostablePlatforms(
      'text',
      'Social Post',
      output({ content: { content: { body: 'A concise social update.' } } }),
    )

    expect(options).toEqual([{ platform: 'x', postType: 'text', label: 'Post to X' }])
  })

  it('offers supported photo destinations for a single graphic', () => {
    const platforms = getPostablePlatforms(
      'graphic',
      'Infographic',
      output({ infographic_image: { image_url: 'https://cdn.example/image.png' } }),
    ).map((entry) => entry.platform)

    expect(platforms).toEqual(['facebook', 'instagram', 'linkedin', 'x'])
  })

  it('offers Facebook, Instagram and LinkedIn for a multi-image carousel', () => {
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

    expect(platforms).toEqual(['facebook', 'instagram', 'linkedin'])
  })
})
