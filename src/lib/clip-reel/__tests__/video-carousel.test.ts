// @vitest-environment node
/**
 * ENG-1179 — a video carousel: an approved carousel's slides behind a reel cut to their shape (4:5
 * for a new carousel, 1440 for a stored 3:4 deck). It keeps the
 * carousel's sources, class and copy, credits the video's creators, and a person approves it.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import sharp from 'sharp'

const m = vi.hoisted(() => ({
  rows: {} as Record<string, Record<string, unknown> | null>,
  existing: false,
  /** ENG-1290 — a morning reel was made (and paid) from the clip. */
  reelPaid: false,
  /** ENG-1591 — the carousel's selected render: its saved size says the slides' shape. */
  variant: { render_metadata: { width: 1080, height: 1440 } } as Record<string, unknown> | null,
  create: vi.fn(async (..._a: unknown[]): Promise<Record<string, unknown>> => ({ ok: true, contentOutputId: 'vc-1', runId: 'run-1' })),
  store: vi.fn(async () => ({ videoUrl: 'https://cdn/feed.mp4', thumbnailUrl: 'https://cdn/feed.png', storagePath: 'p', thumbnailPath: 't', storageProvider: 'supabase' })),
  delStored: vi.fn(async () => ({ ok: true })),
  probe: vi.fn(async () => ({ durationSeconds: 20, width: 1080, height: 1440, hasAudio: true })),
  cost: vi.fn(async () => ({})),
}))
vi.mock('../create-reel-output', async (orig) => ({ ...(await orig<typeof import('../create-reel-output')>()), createClipReelContentOutput: m.create }))
vi.mock('../store-reel', () => ({ storeClipReel: m.store, deleteStoredReel: m.delStored }))
vi.mock('../compose-seventy-thirty', async (orig) => ({ ...(await orig<typeof import('../compose-seventy-thirty')>()), ffmpegBinaryPath: () => '/bin/ffmpeg', probeMedia: m.probe }))
vi.mock('../reel-cover', () => ({ pickCoverFrame: async () => ({ seconds: 2, png: Buffer.from('p'), sharpness: 1 }) }))
vi.mock('../prepare-reel', () => ({ recordComposeCost: m.cost, fetchKeptSource: vi.fn(async (_s: unknown, _c: unknown, dest: string) => ({ path: dest, bytes: 10 })) }))
const cand = vi.hoisted(() => ({ value: null as Record<string, unknown> | null }))
vi.mock('../candidate-store', () => ({ getCandidate: async () => cand.value }))
vi.mock('../clean-copy', async (orig) => ({ ...(await orig<typeof import('../clean-copy')>()), cropClip: vi.fn(async () => undefined) }))
vi.mock('../reel-brand', () => ({ loadReelBranding: async () => ({ colors: { groundHex: '#101820', accentHex: '#f00', inkHex: '#fff' }, fontSource: 'template_default', logo: null, logoSource: 'none' }) }))
vi.mock('../reel-style-store', () => ({ resolveReelStyle: async () => ({ ref: 'builtin:headline_top', template: 'headline_top', recipe: null, styleId: null, name: 'H' }) }))
const kitPage = vi.hoisted(() => vi.fn(async (..._a: unknown[]) => ({ seconds: 20, warnings: [], drawn: {} })))
vi.mock('../kit-video-page', () => ({ renderKitVideoPage: kitPage }))
const billing = vi.hoisted(() => ({ gate: vi.fn(async (..._a: unknown[]): Promise<Record<string, unknown>> => ({ run: true, billing: { payer: 'client-1' } })), charge: vi.fn(async (..._a: unknown[]) => ({ status: 'ok', cents: 55 })) }))
/** ENG-1591 — the carousel's first slide, as downloaded (null: could not be read, the render record decides). */
const slide = vi.hoisted(() => ({ download: vi.fn(async (_url: string): Promise<{ base64: string; mime: string } | null> => null) }))
vi.mock('@/lib/net/safe-fetch', async (orig) => ({ ...(await orig<typeof import('@/lib/net/safe-fetch')>()), downloadImageAsBase64: slide.download }))
const storage = vi.hoisted(() => ({ download: vi.fn(), from: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ createServiceClient: async () => ({ storage: { from: storage.from } }) }))
vi.mock('@/lib/usage/workspace-billing', () => ({ backgroundWorkGate: billing.gate, chargeBackgroundWork: billing.charge }))

import { feedCropArgs, makeVideoCarousel, makeVideoCarouselFromCandidate, reelCreditLines, videoCarouselCaption, videoCarouselRefusal } from '../video-carousel'

const CAROUSEL = {
  id: 'car-1', review_status: 'approved', generated_image_urls: ['https://img/1.png', 'https://img/2.png'],
  carousel_copy: { caption: 'Garden reopens this weekend.', slides: [] }, sources: [{ url: 'https://news.example/a', title: 'A' }],
  content_class: 'factual', content: {}, language: 'en',
}
const REEL = {
  id: 'reel-1', run_id: 'run-r', review_status: 'pending_review', video_url: 'https://p.supabase.co/storage/v1/object/public/ai_videos/o/r.mp4', video_status: 'completed',
  content: { kind: 'clip_reel', headline: 'Garden reopens', text: 'The garden is back.\n\n🎥 @dxbgarden on Instagram', footage: { source_post_url: 'https://instagram.com/p/x', owner_handle: 'dxbgarden', platform: 'instagram' } },
}

function service() {
  return {
    from: (table: string) => {
      let id = ''
      const chain: Record<string, unknown> = {}
      chain.select = () => chain
      chain.eq = (col: string, value: string) => { if (col === 'id') id = value; return chain }
      chain.maybeSingle = async () => ({ data: table === 'content_render_variants' ? m.variant : m.rows[id] ?? null, error: null })
      // ENG-2367: the reel's run, whose publisher's folder its video must be in.
      chain.in = () => Promise.resolve({ data: table === 'runs' ? [{ id: 'run-r', publisher_id: 'o' }] : [], error: null })
      chain.neq = () => chain
      chain.order = () => chain
      chain.limit = () => chain
      chain.then = (resolve: (v: unknown) => unknown) => resolve({ data: (table === 'editorial_reels' ? m.reelPaid : m.existing) ? [{ id: 'old' }] : [], error: null })
      return chain
    },
    storage: { from: () => ({ download: async () => ({ data: new Blob([new Uint8Array([1, 2, 3])]), error: null }) }) },
  } as never
}

beforeEach(() => {
  vi.clearAllMocks()
  m.rows = { 'car-1': { ...CAROUSEL }, 'reel-1': { ...REEL } }
  m.existing = false
  m.reelPaid = false
  m.variant = { render_metadata: { width: 1080, height: 1440 } }
})

describe('pure parts', () => {
  it('cuts a new carousel to the 4:5 feed band, and a stored 3:4 deck to 1080×1440 from y 240', () => {
    const args = feedCropArgs('/in.mp4', '/out.mp4')
    expect(args.join(' ')).toContain('crop=1080:1350:0:285')
    expect(feedCropArgs('/in.mp4', '/out.mp4', 1350).join(' ')).toContain('crop=1080:1350:0:285')
    expect(feedCropArgs('/in.mp4', '/out.mp4', 1440).join(' ')).toContain('crop=1080:1440:0:240')
    expect(args).toContain('aac')
  })
  it('the caption: the carousel\'s, then the video\'s creators, never twice', () => {
    const credits = reelCreditLines(REEL.content)
    expect(credits).toEqual(['🎥 @dxbgarden on Instagram'])
    expect(videoCarouselCaption('Garden reopens.', '', credits)).toBe('Garden reopens.\n\n🎥 @dxbgarden on Instagram')
    expect(videoCarouselCaption('Garden reopens.\n\n🎥 @dxbgarden on Instagram', '', credits)).toBe('Garden reopens.\n\n🎥 @dxbgarden on Instagram')
  })
  it('ENG-1358 — "Some images are AI-generated." once, after the photo credit and before the creators', () => {
    const credits = reelCreditLines(REEL.content)
    const line = 'Some images are AI-generated.'
    expect(videoCarouselCaption('Garden reopens.', 'Photo: a.com', credits, [line])).toBe('Garden reopens.\n\nPhoto: a.com\nSome images are AI-generated.\n\n🎥 @dxbgarden on Instagram')
    expect(videoCarouselCaption('Garden reopens.', '', credits, [line])).toBe('Garden reopens.\n\nSome images are AI-generated.\n\n🎥 @dxbgarden on Instagram')
    const once = videoCarouselCaption('Garden reopens.', '', [], [line])
    expect(videoCarouselCaption(once, '', [], [line])).toBe(once)
  })
  it('an edited reel caption that lost the credit: the footage record credits the creator', () => {
    expect(reelCreditLines({ text: 'No credit here', footage: { owner_handle: 'dxbgarden', platform: 'tiktok' } })).toEqual(['🎥 @dxbgarden on TikTok'])
  })
  it('a video we made is never a source carousel', () => {
    expect(videoCarouselRefusal({ review_status: 'approved', generated_image_urls: ['a'], content: { kind: 'video_carousel' } })).toMatch(/Only a carousel/)
  })
  it('a carousel approved or still waiting for review (ENG-1215), never a rejected one, with 1 to 9 finished slides', () => {
    expect(videoCarouselRefusal({ review_status: 'pending_review', generated_image_urls: ['a'] })).toBeNull()
    expect(videoCarouselRefusal({ review_status: 'draft', generated_image_urls: ['a'] })).toBeNull()
    expect(videoCarouselRefusal({ review_status: 'rejected', generated_image_urls: ['a'] })).toMatch(/rejected/)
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
    expect(((run.mock.calls[0] as unknown[])[0] as string[]).join(' ')).toContain('crop=1080:1440:0:240')
    expect((m.create.mock.calls[0] as unknown[])[1]).toMatchObject({
      kind: 'video_carousel', videoCarouselOf: { carouselId: 'car-1', reelPieceId: 'reel-1' },
      imageUrls: ['https://img/1.png', 'https://img/2.png'], carouselCopy: CAROUSEL.carousel_copy,
      sources: CAROUSEL.sources, contentClass: 'factual', videoUrl: 'https://cdn/feed.mp4',
      caption: 'Garden reopens this weekend.\n\n🎥 @dxbgarden on Instagram',
      footage: { source_post_url: 'https://instagram.com/p/x', owner_handle: 'dxbgarden' }, platform: 'instagram',
      carouselFrameHeight: 1440,
    })
    expect(m.cost).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ operation: 'video_carousel_compose', runId: 'run-1' }))
    expect(m.delStored).not.toHaveBeenCalled()
  })

  it('stores the cut height read off the first slide when the render saved no size', async () => {
    m.variant = { render_metadata: { renderer: 'html_css' } }
    const png = await sharp({ create: { width: 1080, height: 1350, channels: 3, background: '#112233' } }).png().toBuffer()
    slide.download.mockResolvedValueOnce({ base64: png.toString('base64'), mime: 'image/png' })
    m.probe.mockResolvedValueOnce({ durationSeconds: 20, width: 1080, height: 1350, hasAudio: true })
    expect(await makeVideoCarousel(service(), params, { run: vi.fn(async () => undefined) })).toEqual({ ok: true, contentOutputId: 'vc-1' })
    expect((m.create.mock.calls[0] as unknown[])[1]).toMatchObject({ carouselFrameHeight: 1350 })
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

  it('a rejected carousel or an unfinished reel: refused before any work', async () => {
    m.rows['car-1'] = { ...CAROUSEL, review_status: 'rejected' }
    const run = vi.fn()
    expect(await makeVideoCarousel(service(), params, { run })).toMatchObject({ ok: false, reason: expect.stringMatching(/rejected/) })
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

  it('ENG-1591 — the first slide\'s own size decides over the render record (a deck redrawn without a new render)', async () => {
    const sharp = (await import('sharp')).default
    const png = async (height: number) => (await sharp({ create: { width: 1080, height, channels: 3, background: '#000' } }).png().toBuffer()).toString('base64')
    slide.download.mockResolvedValueOnce({ base64: await png(1350), mime: 'image/png' })
    m.probe.mockResolvedValueOnce({ durationSeconds: 20, width: 1080, height: 1350, hasAudio: true })
    const run = vi.fn(async () => undefined)
    expect(await makeVideoCarousel(service(), params, { run })).toEqual({ ok: true, contentOutputId: 'vc-1' })
    expect(slide.download).toHaveBeenCalledWith('https://img/1.png')
    expect(((run.mock.calls[0] as unknown[])[0] as string[]).join(' ')).toContain('crop=1080:1350:0:285')
    // A 2160x2880 slide is 3:4 too.
    m.variant = { render_metadata: { width: 1080, height: 1350 } }
    slide.download.mockResolvedValueOnce({ base64: await (async () => (await sharp({ create: { width: 2160, height: 2880, channels: 3, background: '#000' } }).png().toBuffer()).toString('base64'))(), mime: 'image/png' })
    const run2 = vi.fn(async () => undefined)
    expect(await makeVideoCarousel(service(), params, { run: run2 })).toEqual({ ok: true, contentOutputId: 'vc-1' })
    expect(((run2.mock.calls[0] as unknown[])[0] as string[]).join(' ')).toContain('crop=1080:1440:0:240')
  })

  it('ENG-588 — a first slide stored in A47 is measured from the service client, never fetched by its public link', async () => {
    const sharp = (await import('sharp')).default
    const supabase = 'https://proj.supabase.co'
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', supabase)
    try {
      const png = await sharp({ create: { width: 1080, height: 1350, channels: 3, background: '#000' } }).png().toBuffer()
      storage.from.mockImplementation(() => ({ download: storage.download }))
      storage.download.mockResolvedValue({ data: new Blob([new Uint8Array(png)], { type: 'image/png' }), error: null })
      m.rows['car-1'] = { ...CAROUSEL, generated_image_urls: [`${supabase}/storage/v1/object/public/A47/CarouselVariants/run-1/v-1/slide-1.png`] }
      m.probe.mockResolvedValueOnce({ durationSeconds: 20, width: 1080, height: 1350, hasAudio: true })
      const run = vi.fn(async () => undefined)
      expect(await makeVideoCarousel(service(), params, { run })).toEqual({ ok: true, contentOutputId: 'vc-1' })
      expect(storage.from).toHaveBeenCalledWith('A47')
      expect(slide.download).not.toHaveBeenCalled()
      expect(((run.mock.calls[0] as unknown[])[0] as string[]).join(' ')).toContain('crop=1080:1350:0:285')
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('ENG-1591 — a carousel painted 4:5 before the switch (or with no size saved) gets the 4:5 cut, so its slides are not trimmed', async () => {
    for (const variant of [{ render_metadata: { width: 1080, height: 1350 } }, null]) {
      vi.clearAllMocks()
      m.variant = variant
      m.probe.mockResolvedValueOnce({ durationSeconds: 20, width: 1080, height: 1350, hasAudio: true })
      const run = vi.fn(async () => undefined)
      expect(await makeVideoCarousel(service(), params, { run })).toEqual({ ok: true, contentOutputId: 'vc-1' })
      expect(((run.mock.calls[0] as unknown[])[0] as string[]).join(' ')).toContain('crop=1080:1350:0:285')
    }
  })
})

describe('ENG-1198 — from the morning\'s paired clip', () => {
  const params = { workspaceId: 'ws-1', carouselId: 'car-1', candidateId: 'cand-9', ownerUserId: 'owner-1', planItemId: 'item-1' }

  it('the kept clip made in the brand\'s style (titled with the carousel\'s cover), cut to 4:5, credited to its creator; counted against the plan item', async () => {
    m.rows['car-1'] = { ...CAROUSEL, carousel_copy: { caption: 'Garden reopens this weekend.', slides: [{ content: { headline: 'Miracle Garden is back' } }] } }
    cand.value = {
      id: 'cand-9', client_workspace_id: 'ws-1', account: '@lovindubai', platform: 'instagram', post_url: 'https://www.instagram.com/reel/x/',
      window_start: 4, window_end: 24, source_storage_path: 'u/k.mp4', source_storage_provider: 'supabase', source_video_url: 'https://cdn/k.mp4',
      analysis: { keepClear: [], ownLogoCorners: [] },
    }
    m.probe.mockResolvedValueOnce({ durationSeconds: 40, width: 1080, height: 1920, hasAudio: true })
    const render = vi.fn(async () => ({}))
    const run = vi.fn(async () => undefined)
    expect(await makeVideoCarouselFromCandidate(service(), params, { render: render as never, run })).toEqual({ ok: true, contentOutputId: 'vc-1' })
    expect((render.mock.calls[0] as unknown[])[0]).toMatchObject({ startSeconds: 4, durationSeconds: 20, headline: 'Miracle Garden is back' })
    expect((m.create.mock.calls[0] as unknown[])[1]).toMatchObject({
      kind: 'video_carousel', videoCarouselOf: { carouselId: 'car-1', reelPieceId: null }, headline: 'Miracle Garden is back',
      caption: 'Garden reopens this weekend.\n\n🎥 @lovindubai on Instagram', footage: { source_post_url: 'https://www.instagram.com/reel/x/', owner_handle: 'lovindubai' },
    })
    expect(m.cost).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ planItemId: 'item-1', operation: 'morning_video_carousel_compose' }))
  })

  it('ENG-1442 — slide 1 from a clip showing captions burned in: used whole (not cropped for them), ours off, their rows kept clear of the fade', async () => {
    m.rows['car-1'] = { ...CAROUSEL, carousel_copy: { caption: 'Garden reopens this weekend.', slides: [{ content: { headline: 'Miracle Garden is back' } }] } }
    cand.value = {
      id: 'cand-9', client_workspace_id: 'ws-1', account: '@lovindubai', platform: 'instagram', post_url: 'https://www.instagram.com/reel/x/',
      window_start: 4, window_end: 24, source_storage_path: 'u/k.mp4', source_storage_provider: 'supabase', source_video_url: 'https://cdn/k.mp4',
      analysis: { keepClear: [], ownLogoCorners: [], spoken_words: 'The garden is open again', language: 'English', clutter: [{ kind: 'captions', top: 0.85, bottom: 0.95, from_seconds: null, to_seconds: null }] },
    }
    process.env.MORNING_VIDEO_KITS_ENABLED = 'true'
    try {
      m.probe.mockResolvedValueOnce({ durationSeconds: 40, width: 1080, height: 1920, hasAudio: true }).mockResolvedValueOnce({ durationSeconds: 20, width: 1080, height: 1440, hasAudio: true })
      expect(await makeVideoCarouselFromCandidate(service(), params, { render: vi.fn(async () => ({})) as never, run: vi.fn(async () => undefined) })).toEqual({ ok: true, contentOutputId: 'vc-1' })
      const page = (kitPage.mock.calls[0] as unknown[])[0] as Record<string, any>
      expect(page.clips[0]).toMatchObject({ clean: { x: 0, y: 0, width: 1080, height: 1920 }, ownSubtitles: true, ownSubtitleRows: [{ top: expect.closeTo(1632, 3), bottom: expect.closeTo(1824, 3) }] })
      // ...and never framed out of the page's box: they are what matters (staging, 19 Oct).
      expect(page.clips[0].content).toEqual({ x: 0, y: 1632, width: 1080, height: 192 })
      // No words of ours are heard or drawn over them.
      expect(page.subtitles).toBeNull()

      // A logo bar the hunt planned to crop off the top: their rows move into the cropped file's frame.
      kitPage.mockClear()
      cand.value = { ...cand.value, analysis: { ...(cand.value!.analysis as object), clean_plan: { kind: 'crop', top: 0.1, bottom: 0 }, clutter: [{ kind: 'outlet_logo', top: 0, bottom: 0.08, from_seconds: null, to_seconds: null }, { kind: 'captions', top: 0.8, bottom: 0.9, from_seconds: null, to_seconds: null }] } }
      m.probe.mockResolvedValueOnce({ durationSeconds: 20, width: 1080, height: 1728, hasAudio: true }).mockResolvedValueOnce({ durationSeconds: 20, width: 1080, height: 1440, hasAudio: true })
      expect((await makeVideoCarouselFromCandidate(service(), params, { render: vi.fn(async () => ({})) as never, run: vi.fn(async () => undefined) })).ok).toBe(true)
      const cropped = (kitPage.mock.calls[0] as unknown[])[0] as Record<string, any>
      expect(cropped.clips[0]).toMatchObject({ ownSubtitles: true, ownSubtitleRows: [{ top: expect.closeTo(1344, 1), bottom: expect.closeTo(1536, 1) }] })
    } finally {
      delete process.env.MORNING_VIDEO_KITS_ENABLED
    }
  })

  it('ENG-1290 — with the video styles on: slide 1 drawn as a 4:5 page of the carousel style (no feed cut; ENG-1591: made 3:4 whole), charged 55¢ once saved; free when its reel already paid', async () => {
    m.rows['car-1'] = { ...CAROUSEL, carousel_copy: { caption: 'Garden reopens this weekend.', slides: [{ content: { headline: 'Miracle Garden is back' } }] } }
    cand.value = {
      id: 'cand-9', client_workspace_id: 'ws-1', account: '@lovindubai', platform: 'instagram', post_url: 'https://www.instagram.com/reel/x/',
      window_start: 4, window_end: 24, source_storage_path: 'u/k.mp4', source_storage_provider: 'supabase', source_video_url: 'https://cdn/k.mp4',
      analysis: { keepClear: [{ top: 0.2, bottom: 0.5, kind: 'face' }, { top: 0.6, bottom: 0.7, kind: 'text' }], ownLogoCorners: [], clutter: [{ kind: 'outlet_logo', top: 0.85, bottom: 0.95, from_seconds: null, to_seconds: null }], ownText: [{ top: 0.3, bottom: 0.4, from_seconds: 5, to_seconds: 6 }, { top: 0.1, bottom: 0.2, from_seconds: 30, to_seconds: 35 }] },
    }
    process.env.MORNING_VIDEO_KITS_ENABLED = 'true'
    try {
      m.probe.mockResolvedValueOnce({ durationSeconds: 40, width: 1080, height: 1920, hasAudio: true }).mockResolvedValueOnce({ durationSeconds: 20, width: 1080, height: 1440, hasAudio: true })
      const render = vi.fn(async () => ({}))
      const run = vi.fn(async () => undefined)
      expect(await makeVideoCarouselFromCandidate(service(), params, { render: render as never, run })).toEqual({ ok: true, contentOutputId: 'vc-1' })
      expect(render).not.toHaveBeenCalled()
      // ENG-1591 — the 4:5 page is made 1080×1440 whole: centred, with a blurred copy above and below.
      expect(run).toHaveBeenCalledTimes(1)
      const grow = ((run.mock.calls[0] as unknown[])[0] as string[]).join(' ')
      expect(grow).toContain('scale=1080:1440,boxblur')
      expect(grow).toContain('overlay=0:45')
      expect(grow).not.toContain('crop=')
      const page = (kitPage.mock.calls[0] as unknown[])[0] as Record<string, any>
      expect(page).toMatchObject({ format: 'carousel', text: { headline: 'Miracle Garden is back', page: { index: 1, total: 3 } } })
      expect(page.clips[0]).toMatchObject({ startSeconds: 4, endSeconds: 24, clean: { x: 0, y: 0, width: 1080, height: 1632 } })
      // ENG-1338 — the clip's own words (not its face) go to the page, in its pixels, for our subtitles to stay above.
      // and its own headline card showing in the window (one after it does not).
      expect(page.clips[0].textBands).toEqual([{ top: expect.closeTo(1152, 3), bottom: expect.closeTo(1344, 3) }, { top: expect.closeTo(576, 3), bottom: expect.closeTo(768, 3), from: 4, to: 7 }])
      expect(billing.charge).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ cents: 55, kind: 'reel', dedupeKey: 'video-carousel:car-1:cand-9' }))

      // Its reel already paid for this clip: no gate, no charge.
      billing.charge.mockClear(); billing.gate.mockClear()
      m.reelPaid = true
      m.probe.mockResolvedValueOnce({ durationSeconds: 40, width: 1080, height: 1920, hasAudio: true }).mockResolvedValueOnce({ durationSeconds: 20, width: 1080, height: 1440, hasAudio: true })
      expect((await makeVideoCarouselFromCandidate(service(), params, { render: render as never, run })).ok).toBe(true)
      expect(billing.gate).not.toHaveBeenCalled()
      expect(billing.charge).not.toHaveBeenCalled()

      // Out of usage: refused before any work; a failed save is never charged.
      m.reelPaid = false
      billing.gate.mockResolvedValueOnce({ run: false, message: 'Paused: out of usage.' })
      m.probe.mockResolvedValueOnce({ durationSeconds: 40, width: 1080, height: 1920, hasAudio: true })
      kitPage.mockClear()
      expect(await makeVideoCarouselFromCandidate(service(), params, { render: render as never, run })).toEqual({ ok: false, reason: 'Paused: out of usage.' })
      expect(kitPage).not.toHaveBeenCalled()
      m.create.mockResolvedValueOnce({ ok: false })
      m.probe.mockResolvedValueOnce({ durationSeconds: 40, width: 1080, height: 1920, hasAudio: true }).mockResolvedValueOnce({ durationSeconds: 20, width: 1080, height: 1440, hasAudio: true })
      expect((await makeVideoCarouselFromCandidate(service(), params, { render: render as never, run })).ok).toBe(false)
      expect(billing.charge).not.toHaveBeenCalled()
    } finally {
      delete process.env.MORNING_VIDEO_KITS_ENABLED
    }
  })

  it('ENG-1591 — with the video styles on, a carousel painted 4:5 keeps its 4:5 page as drawn: no second step', async () => {
    m.rows['car-1'] = { ...CAROUSEL }
    m.variant = { render_metadata: { width: 1080, height: 1350 } }
    cand.value = { id: 'cand-9', client_workspace_id: 'ws-1', account: '@a', platform: 'instagram', post_url: 'u', window_start: 0, window_end: 20, source_storage_path: 'u/k.mp4', source_storage_provider: 'supabase', source_video_url: 'https://cdn/k.mp4', analysis: { keepClear: [], ownLogoCorners: [] } }
    process.env.MORNING_VIDEO_KITS_ENABLED = 'true'
    try {
      m.probe.mockResolvedValueOnce({ durationSeconds: 40, width: 1080, height: 1920, hasAudio: true }).mockResolvedValueOnce({ durationSeconds: 20, width: 1080, height: 1350, hasAudio: true })
      const run = vi.fn(async () => undefined)
      expect(await makeVideoCarouselFromCandidate(service(), params, { render: vi.fn(async () => ({})) as never, run })).toEqual({ ok: true, contentOutputId: 'vc-1' })
      expect(run).not.toHaveBeenCalled()
    } finally {
      delete process.env.MORNING_VIDEO_KITS_ENABLED
    }
  })

  it('review: no time left in the slot — nothing is rendered past the route\'s limit', async () => {
    m.rows['car-1'] = { ...CAROUSEL }
    cand.value = { id: 'cand-9', client_workspace_id: 'ws-1', account: '@a', platform: 'instagram', post_url: 'u', window_start: 0, window_end: 20, analysis: {} }
    m.probe.mockResolvedValueOnce({ durationSeconds: 40, width: 1080, height: 1920, hasAudio: true })
    const render = vi.fn(async () => ({}))
    expect(await makeVideoCarouselFromCandidate(service(), params, { render: render as never, run: vi.fn(async () => undefined), deadlineMs: Date.now() + 30_000 })).toMatchObject({ ok: false, reason: expect.stringMatching(/no time/) })
    expect(render).not.toHaveBeenCalled()
  })

  it('refused for a rejected carousel, another workspace\'s clip, or one already made', async () => {
    cand.value = { id: 'cand-9', client_workspace_id: 'ws-OTHER', window_start: 0, window_end: 10 }
    expect(await makeVideoCarouselFromCandidate(service(), params)).toMatchObject({ ok: false, reason: expect.stringMatching(/could not be read/) })
    cand.value = { id: 'cand-9', client_workspace_id: 'ws-1', window_start: 0, window_end: 10 }
    m.rows['car-1'] = { ...CAROUSEL, review_status: 'rejected' }
    expect(await makeVideoCarouselFromCandidate(service(), params)).toMatchObject({ ok: false, reason: expect.stringMatching(/rejected/) })
    m.rows['car-1'] = { ...CAROUSEL }
    m.existing = true
    expect(await makeVideoCarouselFromCandidate(service(), params)).toMatchObject({ ok: false, reason: expect.stringMatching(/already has/) })
  })
})
