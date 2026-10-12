import { describe, expect, it } from 'vitest'

import { agentVideoApprovalRefusal } from '@/lib/agent/video-approval'
import { STYLED_VIDEO_KIND, isInstagramOnlyVideoContent, isMadeVideoKind, isStyledVideoContent } from '@/lib/content/agent-media-kinds'
import { styledVideoContent, styledVideoNotPostable, styledVideoPoster } from '@/lib/content/styled-video'
import { resolveFeedThumbnailUrl } from '@/lib/content/feed-image-status'
import { getPostablePlatforms } from '@/lib/social/posting-registry'
import type { ContentOutputDetails } from '@/types/content-output'

const page = (over: Record<string, unknown> = {}) => ({ kind: 'video', url: 'https://x/p.mp4', seconds: 9, ...over })
const carousel = (pages: unknown[]) => ({ kind: STYLED_VIDEO_KIND, format: 'carousel', text: 'Caption', pages })

describe('styled video kind', () => {
  it('is a made video: titled from content, approved by a person only', () => {
    expect(isMadeVideoKind(STYLED_VIDEO_KIND)).toBe(true)
    expect(isStyledVideoContent(carousel([]))).toBe(true)
    expect(isInstagramOnlyVideoContent(carousel([]))).toBe(true)
  })

  it('is refused to the agent', () => {
    expect(agentVideoApprovalRefusal(carousel([]))).toContain('only a person may approve')
    expect(agentVideoApprovalRefusal(carousel([]))).toContain('style-matched video')
  })

  it('reads its content defensively', () => {
    expect(styledVideoContent({ kind: STYLED_VIDEO_KIND, format: 'nope' })).toBeNull()
    expect(styledVideoContent({ kind: STYLED_VIDEO_KIND, format: 'reel' })?.pages).toEqual([])
    // A broken page reads as unfinished, never a crash.
    expect(styledVideoNotPostable({ content: carousel([page(), null, 'x']) })).toMatch(/Page 2 is not finished/)
  })

  it('shows its first finished picture page as the feed poster when it has no thumbnail', () => {
    const c = carousel([page(), page({ kind: 'photo', url: 'https://x/p.jpg' })])
    expect(styledVideoPoster(c)).toBe('https://x/p.jpg')
    expect(resolveFeedThumbnailUrl({ generatedImageUrls: [], heroImage: null, sourceImageUrl: 'https://src.jpg', content: c })).toBe('https://x/p.jpg')
    expect(styledVideoPoster({ ...c, thumbnail_url: 'https://x/t.jpg' })).toBe('https://x/t.jpg')
  })
})

describe('styledVideoNotPostable', () => {
  it('posts a finished reel', () => {
    const reel = (seconds?: number) => ({ kind: STYLED_VIDEO_KIND, format: 'reel', pages: [], seconds })
    expect(styledVideoNotPostable({ content: reel(30), video_url: 'https://x/r.mp4', video_status: 'completed' })).toBeNull()
    expect(styledVideoNotPostable({ content: reel(), video_url: 'https://x/r.mp4', video_status: 'completed' })).toMatch(/length is not known/)
    expect(styledVideoNotPostable({ content: reel(120), video_url: 'https://x/r.mp4', video_status: 'completed' })).toMatch(/over 90/)
    expect(styledVideoNotPostable({ content: { kind: STYLED_VIDEO_KIND, format: 'reel', pages: [] }, video_url: null, video_status: 'processing' })).toMatch(/not finished/)
  })

  it('posts a carousel only whole and within Instagram limits', () => {
    expect(styledVideoNotPostable({ content: carousel([page(), page({ kind: 'photo', url: 'https://x/p.jpg' }), page({ kind: 'text', url: 'https://x/t.jpg' })]) })).toBeNull()
    expect(styledVideoNotPostable({ content: carousel([page()]) })).toMatch(/at least 2/)
    expect(styledVideoNotPostable({ content: carousel(Array.from({ length: 11 }, () => page())) })).toMatch(/at most 10/)
    expect(styledVideoNotPostable({ content: carousel([page(), page({ url: undefined })]) })).toMatch(/Page 2 is not finished/)
    expect(styledVideoNotPostable({ content: carousel([page(), page({ seconds: 75 })]) })).toMatch(/Page 2 runs over 60/)
    expect(styledVideoNotPostable({ content: carousel([page(), page({ seconds: undefined })]) })).toMatch(/Page 2's length is not known/)
  })
})

describe('posting registry', () => {
  const output = (content: unknown, extra: Partial<ContentOutputDetails> = {}) => ({ content, ...extra }) as unknown as ContentOutputDetails

  it('offers only an Instagram carousel for a finished styled carousel', () => {
    expect(getPostablePlatforms('carousel', 'any', output(carousel([page(), page()])))).toEqual([{ platform: 'instagram', postType: 'carousel', label: 'Publish as Instagram carousel' }])
  })

  it('offers only an Instagram reel for a finished styled reel', () => {
    expect(getPostablePlatforms('video', 'any', output({ kind: STYLED_VIDEO_KIND, format: 'reel', pages: [], seconds: 30 }, { video_url: 'https://x/r.mp4', video_status: 'completed' } as Partial<ContentOutputDetails>)))
      .toEqual([{ platform: 'instagram', postType: 'reel', label: 'Publish as Instagram reel' }])
  })

  it('offers nothing until it can post whole', () => {
    expect(getPostablePlatforms('carousel', 'any', output(carousel([page(), page({ url: undefined })])))).toEqual([])
  })
})
