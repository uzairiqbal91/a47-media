// @vitest-environment node
/**
 * ENG-1179 — a video carousel: an approved carousel's slides behind a reel cut to 4:5. It keeps the
 * carousel's sources, class and copy, credits the video's creators, and a person approves it.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({
  rows: {} as Record<string, Record<string, unknown> | null>,
  existing: false,
  create: vi.fn(async (..._a: unknown[]): Promise<Record<string, unknown>> => ({ ok: true, contentOutputId: 'vc-1', runId: 'run-1' })),
  store: vi.fn(async () => ({ videoUrl: 'https://cdn/feed.mp4', thumbnailUrl: 'https://cdn/feed.png', storagePath: 'p', thumbnailPath: 't', storageProvider: 'supabase' })),
  delStored: vi.fn(async () => ({ ok: true })),
  probe: vi.fn(async () => ({ durationSeconds: 20, width: 1080, height: 1350, hasAudio: true })),
  cost: vi.fn(async () => ({})),
}))
vi.mock('../create-reel-output', async (orig) => ({ ...(await orig<typeof import('../create-reel-output')>()), createClipReelContentOutput: m.create }))
vi.mock('../store-reel', () => ({ storeClipReel: m.store, deleteStoredReel: m.delStored }))
vi.mock('../compose-seventy-thirty', async (orig) => ({ ...(await orig<typeof import('../compose-seventy-thirty')>()), ffmpegBinaryPath: () => '/bin/ffmpeg', probeMedia: m.probe }))
vi.mock('../reel-cover', () => ({ pickCoverFrame: async () => ({ seconds: 2, png: Buffer.from('p'), sharpness: 1 }) }))
vi.mock('../prepare-reel', () => ({ recordComposeCost: m.cost }))

import { feedCropArgs, makeVideoCarousel, reelCreditLines, videoCarouselCaption, videoCarouselRefusal } from '../video-carousel'

const CAROUSEL = {
  id: 'car-1', review_status: 'approved', generated_image_urls: ['https://img/1.png', 'https://img/2.png'],
  carousel_copy: { caption: 'Garden reopens this weekend.', slides: [] }, sources: [{ url: 'https://news.example/a', title: 'A' }],
  content_class: 'factual', content: {}, language: 'en',
}
const REEL = {
  id: 'reel-1', review_status: 'pending_review', video_url: 'https://p.supabase.co/storage/v1/object/public/ai_videos/o/r.mp4', video_status: 'completed',
  content: { kind: 'clip_reel', headline: 'Garden reopens', text: 'The garden is back.\n\n🎥 @dxbgarden on Instagram', footage: { source_post_url: 'https://instagram.com/p/x', owner_handle: 'dxbgarden', platform: 'instagram' } },
}

function service() {
  return {
    from: () => {
      let id = ''
      const chain: Record<string, unknown> = {}
      chain.select = () => chain
      chain.eq = (col: string, value: string) => { if (col === 'id') id = value; return chain }
      chain.maybeSingle = async () => ({ data: m.rows[id] ?? null, error: null })
      chain.neq = () => chain
      chain.limit = () => chain
      chain.then = (resolve: (v: unknown) => unknown) => resolve({ data: m.existing ? [{ id: 'old' }] : [], error: null })
      return chain
    },
    storage: { from: () => ({ download: async () => ({ data: new Blob([new Uint8Array([1, 2, 3])]), error: null }) }) },
  } as never
}

beforeEach(() => {
  vi.clearAllMocks()
  m.rows = { 'car-1': { ...CAROUSEL }, 'reel-1': { ...REEL } }
  m.existing = false
})

describe('pure parts', () => {
  it('the cut is the reel\'s 4:5 feed band (1080×1350 from y 285), sound kept', () => {
    const args = feedCropArgs('/in.mp4', '/out.mp4')
    expect(args.join(' ')).toContain('crop=1080:1350:0:285')
    expect(args).toContain('aac')
  })
  it('the caption: the carousel\'s, then the video\'s creators, never twice', () => {
    const credits = reelCreditLines(REEL.content)
    expect(credits).toEqual(['🎥 @dxbgarden on Instagram'])
    expect(videoCarouselCaption('Garden reopens.', '', credits)).toBe('Garden reopens.\n\n🎥 @dxbgarden on Instagram')
    expect(videoCarouselCaption('Garden reopens.\n\n🎥 @dxbgarden on Instagram', '', credits)).toBe('Garden reopens.\n\n🎥 @dxbgarden on Instagram')
  })
  it('an edited reel caption that lost the credit: the footage record credits the creator', () => {
    expect(reelCreditLines({ text: 'No credit here', footage: { owner_handle: 'dxbgarden', platform: 'tiktok' } })).toEqual(['🎥 @dxbgarden on TikTok'])
  })
  it('a video we made is never a source carousel', () => {
    expect(videoCarouselRefusal({ review_status: 'approved', generated_image_urls: ['a'], content: { kind: 'video_carousel' } })).toMatch(/Only a carousel/)
  })
  it('only an approved carousel with 1 to 9 finished slides', () => {
    expect(videoCarouselRefusal({ review_status: 'pending_review', generated_image_urls: ['a'] })).toMatch(/Approve it first/)
    expect(videoCarouselRefusal({ review_status: 'approved', generated_image_urls: [] })).toMatch(/no finished slides/)
    expect(videoCarouselRefusal({ review_status: 'approved', generated_image_urls: Array(10).fill('a') })).toMatch(/10 items/)
    expect(videoCarouselRefusal({ review_status: 'published', generated_image_urls: ['a'] })).toBeNull()
  })
})

describe('makeVideoCarousel', () => {
  const params = { workspaceId: 'ws-1', carouselId: 'car-1', reelPieceId: 'reel-1', ownerUserId: 'owner-1' }

  it('a video piece pending a person, with the carousel\'s slides, copy, sources and class, and the footage provenance', async () => {
    const run = vi.fn(async () => undefined)
    expect(await makeVideoCarousel(service(), params, { run })).toEqual({ ok: true, contentOutputId: 'vc-1' })
    expect(((run.mock.calls[0] as unknown[])[0] as string[]).join(' ')).toContain('crop=1080:1350:0:285')
    expect((m.create.mock.calls[0] as unknown[])[1]).toMatchObject({
      kind: 'video_carousel', videoCarouselOf: { carouselId: 'car-1', reelPieceId: 'reel-1' },
      imageUrls: ['https://img/1.png', 'https://img/2.png'], carouselCopy: CAROUSEL.carousel_copy,
      sources: CAROUSEL.sources, contentClass: 'factual', videoUrl: 'https://cdn/feed.mp4',
      caption: 'Garden reopens this weekend.\n\n🎥 @dxbgarden on Instagram',
      footage: { source_post_url: 'https://instagram.com/p/x', owner_handle: 'dxbgarden' }, platform: 'instagram',
    })
    expect(m.cost).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ operation: 'video_carousel_compose', runId: 'run-1' }))
    expect(m.delStored).not.toHaveBeenCalled()
  })

  it('the title is the carousel\'s cover headline; a second one for the same carousel is never saved', async () => {
    m.rows['car-1'] = { ...CAROUSEL, carousel_copy: { caption: 'C', slides: [{ content: { headline: 'Miracle Garden is back' } }] } }
    await makeVideoCarousel(service(), params, { run: vi.fn(async () => undefined) })
    expect((m.create.mock.calls[0] as unknown[])[1]).toMatchObject({ headline: 'Miracle Garden is back' })
    vi.clearAllMocks()
    m.existing = true
    expect(await makeVideoCarousel(service(), params, { run: vi.fn(async () => undefined) })).toMatchObject({ ok: false, reason: expect.stringMatching(/already has/) })
    expect(m.create).not.toHaveBeenCalled()
    expect(m.delStored).toHaveBeenCalledTimes(1)
  })

  it('an unapproved carousel or an unfinished reel: refused before any work', async () => {
    m.rows['car-1'] = { ...CAROUSEL, review_status: 'pending_review' }
    const run = vi.fn()
    expect(await makeVideoCarousel(service(), params, { run })).toMatchObject({ ok: false, reason: expect.stringMatching(/Approve it first/) })
    m.rows['car-1'] = { ...CAROUSEL }
    m.rows['reel-1'] = { ...REEL, video_status: 'processing' }
    expect(await makeVideoCarousel(service(), params, { run })).toMatchObject({ ok: false, reason: expect.stringMatching(/not a finished video/) })
    expect(run).not.toHaveBeenCalled()
  })

  it('a cut of the wrong size is never saved; a piece that could not be saved deletes its stored video', async () => {
    m.probe.mockResolvedValueOnce({ durationSeconds: 20, width: 1080, height: 1920, hasAudio: true })
    expect(await makeVideoCarousel(service(), params, { run: vi.fn(async () => undefined) })).toMatchObject({ ok: false, reason: expect.stringMatching(/wrong size/) })
    expect(m.store).not.toHaveBeenCalled()
    m.create.mockResolvedValueOnce({ ok: false, reason: 'db' })
    expect(await makeVideoCarousel(service(), params, { run: vi.fn(async () => undefined) })).toMatchObject({ ok: false })
    expect(m.delStored).toHaveBeenCalledTimes(1)
  })
})
