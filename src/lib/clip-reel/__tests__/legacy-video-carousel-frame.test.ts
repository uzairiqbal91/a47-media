import sharp from 'sharp'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const slideProbe = vi.hoisted(() => ({ download: vi.fn(async (_url?: string): Promise<{ base64: string; mime: string } | null> => null) }))

vi.mock('@/lib/storage/stored-picture-fetch', async (original) => {
  const actual = await original<typeof import('@/lib/storage/stored-picture-fetch')>()
  return { ...actual, downloadStoredImageAsBase64: (url: string) => slideProbe.download(url) }
})

import { legacyVideoCarouselFrameHeight } from '@/lib/clip-reel/legacy-video-carousel-frame'

const CAROUSEL = '11111111-1111-4111-8111-111111111111'
const WORKSPACE = 'ws-1'

function client(variant: Record<string, unknown> | null) {
  const filters: Array<[string, unknown]> = []
  const builder = {
    select: () => builder,
    eq: (column: string, value: unknown) => {
      filters.push([column, value])
      return builder
    },
    order: () => builder,
    limit: () => builder,
    maybeSingle: async () => ({ data: variant, error: null }),
    filters,
  }
  return { from: () => builder, filters }
}

beforeEach(() => {
  slideProbe.download.mockReset()
  slideProbe.download.mockResolvedValue(null)
})

describe('legacyVideoCarouselFrameHeight', () => {
  it('uses the carousel selected variant height when the piece saved no cut', async () => {
    const tall = client({ render_metadata: { width: 1080, height: 1440 }, image_urls: ['https://cdn.example/old.png'] })
    await expect(legacyVideoCarouselFrameHeight(tall as never, {
      kind: 'video_carousel', video_carousel_of: CAROUSEL,
    }, ['https://cdn.example/piece.png'], WORKSPACE)).resolves.toBe(1440)
    expect(slideProbe.download).not.toHaveBeenCalled()
    expect(tall.filters).toEqual(expect.arrayContaining([
      ['content_output_id', CAROUSEL],
      ['client_workspace_id', WORKSPACE],
      ['is_selected', true],
    ]))

    const feed = client({ render_metadata: { width: 1080, height: 1350 }, image_urls: [] })
    await expect(legacyVideoCarouselFrameHeight(feed as never, {
      kind: 'video_carousel', video_carousel_of: CAROUSEL,
    }, [], WORKSPACE)).resolves.toBe(1350)
  })

  it('probes the first slide when the carousel saved no size', async () => {
    const png = await sharp({ create: { width: 1080, height: 1440, channels: 3, background: '#112233' } }).png().toBuffer()
    slideProbe.download.mockResolvedValue({ base64: png.toString('base64'), mime: 'image/png' })
    const noSize = client({ render_metadata: { renderer: 'html_css' }, image_urls: ['https://cdn.example/slide.png'] })
    await expect(legacyVideoCarouselFrameHeight(noSize as never, {
      kind: 'video_carousel', video_carousel_of: CAROUSEL,
    }, ['https://cdn.example/piece.png'], WORKSPACE)).resolves.toBe(1440)
    expect(slideProbe.download).toHaveBeenCalledWith('https://cdn.example/slide.png')

    const noVariant = client(null)
    await expect(legacyVideoCarouselFrameHeight(noVariant as never, {
      kind: 'video_carousel', video_carousel_of: CAROUSEL,
    }, ['https://cdn.example/piece.png'], WORKSPACE)).resolves.toBe(1440)
    expect(slideProbe.download).toHaveBeenCalledWith('https://cdn.example/piece.png')
  })

  it('leaves a recorded cut, a piece that is not a video carousel, and an unreadable slide alone', async () => {
    const stored = client({ render_metadata: { width: 1080, height: 1440 } })
    await expect(legacyVideoCarouselFrameHeight(stored as never, {
      kind: 'video_carousel', video_carousel_of: CAROUSEL, carousel_frame_height: 1350,
    }, [], WORKSPACE)).resolves.toBeNull()
    expect(stored.filters).toEqual([])

    await expect(legacyVideoCarouselFrameHeight(client(null) as never, {
      kind: 'video_carousel', video_carousel_of: 'car-1',
    }, ['https://cdn.example/piece.png'], WORKSPACE)).resolves.toBeNull()

    slideProbe.download.mockResolvedValue(null)
    await expect(legacyVideoCarouselFrameHeight(client(null) as never, {
      kind: 'video_carousel', video_carousel_of: CAROUSEL,
    }, ['https://cdn.example/piece.png'], WORKSPACE)).resolves.toBeNull()
  })
})
