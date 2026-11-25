// @vitest-environment node
/**
 * ENG-1178 — a photo slideshow from an APPROVED carousel: its real photos (never the painted slide
 * with text), each slide's caption, at most 60 s; it keeps the carousel's sources and class, and a
 * person approves it.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({
  row: null as Record<string, unknown> | null,
  render: vi.fn(async (p: { outPath: string; photoPaths: string[] }) => ({ path: p.outPath, durationSeconds: p.photoPaths.length * 4 })),
  create: vi.fn(async (..._a: unknown[]) => ({ ok: true, contentOutputId: 'co-9', runId: 'run-9' })),
  cost: vi.fn(async () => ({ provider: 'ffmpeg', externalId: 'x', costUsd: 0.001, recorded: true })),
}))
vi.mock('../create-reel-output', async (orig) => ({ ...(await orig<typeof import('../create-reel-output')>()), createClipReelContentOutput: m.create }))
vi.mock('../reel-brand', () => ({ loadReelBranding: async () => ({ colors: { groundHex: '#000', accentHex: '#f00', inkHex: '#fff' }, fontSource: 'template_default', logo: null, logoSource: 'none' }) }))
vi.mock('../reel-style-store', () => ({ resolveReelStyle: async () => ({ ref: 'builtin:headline_top', template: 'headline_top', recipe: null, styleId: null, name: 'Headline on top' }) }))
vi.mock('../store-reel', () => ({ storeClipReel: async () => ({ videoUrl: 'https://cdn/s.mp4', thumbnailUrl: 'https://cdn/s.png' }) }))
vi.mock('../reel-cover', async (orig) => ({ ...(await orig<typeof import('../reel-cover')>()), pickCoverFrame: async () => ({ seconds: 1, png: Buffer.from('p'), sharpness: 1 }) }))
vi.mock('../compose-seventy-thirty', async (orig) => ({ ...(await orig<typeof import('../compose-seventy-thirty')>()), probeMedia: async () => ({ durationSeconds: 8, width: 1080, height: 1920, hasAudio: true }) }))
vi.mock('../prepare-reel', () => ({ recordComposeCost: m.cost }))
const kitDraw = vi.hoisted(() => ({ page: vi.fn(async (..._a: unknown[]) => ({ png: Buffer.from('page'), mediaBox: { x: 0, y: 600, width: 1080, height: 700 }, stillBox: null, textBoxes: [], warnings: [] })), still: vi.fn(async (..._a: unknown[]) => Buffer.from('jpeg')) }))
vi.mock('../render-kit-page', () => ({ renderKitPage: kitDraw.page }))
vi.mock('../compose-kit-page', async (orig) => ({ ...(await orig<typeof import('../compose-kit-page')>()), composeKitStill: kitDraw.still }))
const storage = vi.hoisted(() => ({ download: vi.fn(), from: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ createServiceClient: async () => ({ storage: { from: storage.from } }) }))
// ENG-1921 — a test can hand the slideshow a brand whose default is a reel template.
const kitOverride = vi.hoisted(() => ({ kit: null as unknown }))
vi.mock('../video-kit-store', async (orig) => {
  const real = await orig<typeof import('../video-kit-store')>()
  return { ...real, resolveVideoKit: async (...a: Parameters<typeof real.resolveVideoKit>) => kitOverride.kit ? { kit: kitOverride.kit } as never : real.resolveVideoKit(...a) }
})
// The SSRF check resolves the host; these photos come from the stubbed fetch.
vi.mock('@/lib/net/safe-fetch', () => ({ safeFetch: (url: string, init: RequestInit) => fetch(url, init) }))

import sharp from 'sharp'

import { kenBurns, makeSlideshowFromCarousel, slideTimings, slidesFromCarousel } from '../slideshow'
import { reelTemplatePreset, reelTemplatePresets } from '../reel-template-presets'
import { fullFrameKitPage, kitPageFor, slidePageWithHeadline, type KitPage } from '../video-kit'
import { videoPreset } from '../video-kit-presets'

const CAROUSEL = {
  slides: [
    { position: 1, content: { headline: 'Paramount wins' } },
    { position: 2, content: { headline: 'What the deal includes' }, photo_desk: { outcome: 'placed', image_url: 'https://img/desk.jpg' } },
    { position: 3, content: { body: 'A long body line only' }, kept_photo_url: 'https://img/kept.jpg' },
    { position: 4, content: { headline: 'No photo here' } },
  ],
  render_metadata: {
    semantic_image_assignments: { assignments: [{ position: 1, assetType: 'real_photo', imageUrl: 'https://img/real.jpg' }, { position: 4, assetType: 'illustration', imageUrl: 'https://img/drawn.png' }] },
  },
}

describe('slidesFromCarousel', () => {
  it('each slide\'s real photo (assignment, photo desk, kept photo) and its words; a slide with no photo is left out', () => {
    expect(slidesFromCarousel(CAROUSEL)).toEqual([
      { photoUrl: 'https://img/real.jpg', caption: 'Paramount wins' },
      { photoUrl: 'https://img/desk.jpg', caption: 'What the deal includes' },
      { photoUrl: 'https://img/kept.jpg', caption: 'A long body line only' },
    ])
    expect(slidesFromCarousel(null)).toEqual([])
    // A painted carousel's photos are on its selected render variant (staging T10, 9 Oct).
    expect(slidesFromCarousel({ slides: [{ position: 1, content: { headline: 'Painted' } }] }, { semantic_image_assignments: { assignments: [{ position: 1, assetType: 'real_photo', imageUrl: 'https://img/variant.jpg' }] } }))
      .toEqual([{ photoUrl: 'https://img/variant.jpg', caption: 'Painted' }])
  })
})

describe('timing and motion', () => {
  it('4 s a slide, never over 60 s, a short one held to the 8 s minimum', () => {
    expect(slideTimings(3)).toEqual([4, 4, 4])
    expect(slideTimings(20).reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(60)
    expect(slideTimings(1)).toEqual([8])
    expect(slideTimings(0)).toEqual([])
  })

  it('consecutive photos move differently (zoom in, zoom out, pan)', () => {
    const [a, b, c] = [0, 1, 2].map((i) => kenBurns(i, 4))
    expect(new Set([a, b, c]).size).toBe(3)
    expect(a).toContain('zoompan=')
    expect(a).toContain('s=1080x1920')
  })
})

describe('makeSlideshowFromCarousel', () => {
  const service = () => ({
    from: () => {
      const chain: Record<string, unknown> = {}
      const self = () => chain
      for (const name of ['select', 'eq', 'limit']) chain[name] = self
      chain.maybeSingle = async () => ({ data: m.row, error: null })
      return chain
    },
  }) as never

  beforeEach(async () => {
    vi.clearAllMocks()
    m.row = { id: 'car-1', run_id: 'run-1', runs: { publisher_id: 'owner-1' }, client_workspace_id: 'ws-1', review_status: 'approved', carousel_copy: CAROUSEL, sources: [{ url: 'https://news.example/a', title: 'A' }], content_class: 'factual', content: { caption: 'The caption' } }
    const photo = await sharp({ create: { width: 64, height: 64, channels: 3, background: '#808080' } }).composite([{ input: await sharp({ create: { width: 32, height: 32, channels: 3, background: '#000' } }).png().toBuffer(), left: 0, top: 0 }]).jpeg().toBuffer()
    vi.stubGlobal('fetch', vi.fn(async () => new Response(new Uint8Array(photo))))
  })

  it('an approved carousel → a slideshow VIDEO piece with the carousel\'s sources and class, pending a person; its compute recorded', async () => {
    const out = await makeSlideshowFromCarousel(service(), { workspaceId: 'ws-1', carouselId: 'car-1', ownerUserId: 'owner-1', conversationId: 'conv-1' }, { render: m.render as never })
    expect(out).toEqual({ ok: true, contentOutputId: 'co-9', seconds: 12 })
    expect((m.render.mock.calls[0] as unknown[])[0]).toMatchObject({ captions: ['Paramount wins', 'What the deal includes', 'A long body line only'] })
    expect((m.create.mock.calls[0] as unknown[])[1]).toMatchObject({
      kind: 'slideshow_reel', ownerUserId: 'owner-1', conversationId: 'conv-1', headline: 'Paramount wins', caption: 'The caption',
      sources: [{ url: 'https://news.example/a', title: 'A' }], contentClass: 'factual', videoUrl: 'https://cdn/s.mp4',
      slideshowOf: 'car-1', language: 'en',
    })
    expect(m.cost).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ runId: 'run-9', operation: 'slideshow_compose', externalId: 'co-9:slideshow-compose' }))
  })

  it('ENG-1225 — the slideshow stores its carousel\'s full caption (kept on carousel_copy), never the headline', async () => {
    m.row = { ...m.row!, content: 'CAROUSEL_FORMAT', carousel_copy: { ...CAROUSEL, caption: 'The full carousel caption. Via Gulf News' } }
    await makeSlideshowFromCarousel(service(), { workspaceId: 'ws-1', carouselId: 'car-1', ownerUserId: 'owner-1' }, { render: m.render as never })
    expect((m.create.mock.calls[0] as unknown[])[1]).toMatchObject({ headline: 'Paramount wins', caption: 'The full carousel caption. Via Gulf News' })
  })

  it('ENG-1224 — a morning slideshow is marked with its carousel story; one made by hand is not', async () => {
    await makeSlideshowFromCarousel(service(), { workspaceId: 'ws-1', carouselId: 'car-1', ownerUserId: 'owner-1', planItemId: 'item-1' }, { render: m.render as never })
    expect((m.create.mock.calls[0] as unknown[])[1]).toMatchObject({ morningPlanItemId: 'item-1' })
    await makeSlideshowFromCarousel(service(), { workspaceId: 'ws-1', carouselId: 'car-1', ownerUserId: 'owner-1' }, { render: m.render as never })
    expect((m.create.mock.calls[1] as unknown[])[1]).toMatchObject({ morningPlanItemId: null })
  })

  it('ENG-1291 / ENG-1332 — with the video styles on, every slideshow\'s photos (morning and chat) are drawn as still pages of the brand\'s reel style', async () => {
    process.env.MORNING_VIDEO_KITS_ENABLED = 'true'
    try {
      await makeSlideshowFromCarousel(service(), { workspaceId: 'ws-1', carouselId: 'car-1', ownerUserId: 'owner-1', planItemId: 'item-1' }, { render: m.render as never })
      const params = (m.render.mock.calls[0] as unknown[])[0] as { photoPaths: string[]; captions: string[]; still?: boolean }
      expect(params).toMatchObject({ captions: [], still: true })
      expect(params.photoPaths).toHaveLength(3)
      expect(params.photoPaths[0]).toMatch(/page-0\.jpg$/)
      // Each page: the style's reel page with the slide's words, the photo in its picture box.
      expect((kitDraw.page.mock.calls[0] as unknown[])[0]).toMatchObject({ format: 'reel', text: { headline: 'Paramount wins', page: { index: 1, total: 3 } } })
      // The house reel (no top picture spot): the photo fills its main picture box.
      expect(((kitDraw.page.mock.calls[0] as unknown[])[0] as { page: { media?: unknown; still?: unknown } }).page).toMatchObject({ media: expect.anything(), still: undefined })
      expect((kitDraw.still.mock.calls[0] as unknown[])[0]).toMatchObject({ canvas: { width: 1080, height: 1920 }, photo: { image: expect.any(Buffer) } })
      await makeSlideshowFromCarousel(service(), { workspaceId: 'ws-1', carouselId: 'car-1', ownerUserId: 'owner-1', conversationId: 'conv-1' }, { render: m.render as never })
      // ENG-1332 — a chat slideshow too: Brand Setup has one place for video looks (Video styles).
      const chat = (m.render.mock.calls[1] as unknown[])[0] as { captions: string[]; still?: boolean }
      expect(chat).toMatchObject({ captions: [], still: true })

      // A page that cannot be drawn: the morning slideshow is still made, in the reel look.
      kitDraw.page.mockRejectedValueOnce(new Error('font'))
      expect((await makeSlideshowFromCarousel(service(), { workspaceId: 'ws-1', carouselId: 'car-1', ownerUserId: 'owner-1', planItemId: 'item-1' }, { render: m.render as never })).ok).toBe(true)
      const fallback = (m.render.mock.calls[2] as unknown[])[0] as { captions: string[]; still?: boolean }
      expect(fallback.captions).toHaveLength(3)
      expect(fallback.still).toBeUndefined()
    } finally {
      delete process.env.MORNING_VIDEO_KITS_ENABLED
    }
  })

  it('ENG-1291 — a style with a top picture spot: the photo fills the whole page and the headline moves to its foot; one picture box is kept', () => {
    const a47 = videoPreset('a47_reel').pages.reel!
    const page = fullFrameKitPage(a47)
    expect(page.still).toBeUndefined()
    expect(page.media?.box).toEqual({ x: 0, y: 0, width: 1, height: 1 })
    const headline = page.texts.find((t) => t.content === 'headline')!
    const was = a47.texts.find((t) => t.content === 'headline')!
    expect(headline.box.y + headline.box.height).toBeCloseTo(was.box.y + was.box.height + (1 - (a47.still!.box.y + a47.still!.box.height)), 5)
    expect(page.scrims[0].box.y + page.scrims[0].box.height).toBeCloseTo(1, 5)
    // The logo sits high in the top spot: it stays where the style puts it.
    expect(page.logo).toEqual(a47.logo)
    const house = videoPreset('evolving_reel').pages.reel!
    expect(fullFrameKitPage(house)).toMatchObject({ media: house.media, still: undefined, texts: house.texts })
  })

  it('ENG-1921 — in a reel template every slide is drawn on its photo page WITH the slide\'s headline', async () => {
    process.env.MORNING_VIDEO_KITS_ENABLED = 'true'
    kitOverride.kit = reelTemplatePreset('framed_headline')!.kit
    try {
      await makeSlideshowFromCarousel(service(), { workspaceId: 'ws-1', carouselId: 'car-1', ownerUserId: 'owner-1', conversationId: 'conv-1' }, { render: m.render as never })
      expect((m.render.mock.calls[0] as unknown[])[0]).toMatchObject({ captions: [], still: true })
      expect(kitDraw.page).toHaveBeenCalledTimes(3)
      for (const [i, call] of kitDraw.page.mock.calls.entries()) {
        const { page, text } = (call as unknown[])[0] as { page: KitPage; text: { headline: string } }
        expect(text.headline).toBe(['Paramount wins', 'What the deal includes', 'A long body line only'][i])
        expect(page.texts.map((t) => t.content)).toContain('headline')
        expect(page.background.colours).toEqual(['ground'])
      }
    } finally {
      kitOverride.kit = null
      delete process.env.MORNING_VIDEO_KITS_ENABLED
    }
  })

  it('ENG-1921 — every ready-made template\'s photo page has room for the headline, clear of the logo and the photo, above Instagram\'s caption strip', () => {
    for (const preset of reelTemplatePresets()) {
      const photo = preset.kit.pages.reel_photo!
      const page = slidePageWithHeadline(photo, kitPageFor(preset.kit, 'reel'))
      const headline = page.texts.find((t) => t.content === 'headline')!
      expect(headline, preset.id).toBeDefined()
      const media = page.media!.box
      expect(media.y + media.height, preset.id).toBeLessThanOrEqual(1500 / 1920 + 1e-9)
      expect(media.height, preset.id).toBeGreaterThan(0.3)
      if (photo.texts.some((t) => t.content === 'headline')) { expect(page, preset.id).toBe(photo); continue }
      // Boxed on the ground: the words in the brand's ink between the logo and the photo, ≥ 2 lines of room.
      expect(headline.colour).toBe('ink')
      expect(headline.box.y).toBeGreaterThanOrEqual(photo.logo!.box.y + photo.logo!.box.height)
      expect(headline.box.y + headline.box.height).toBeLessThanOrEqual(media.y)
      expect(headline.box.height * 1920).toBeGreaterThanOrEqual(2 * 1.1 * headline.sizePx)
    }
    // The template's own headline face is used (Framed under a headline: sans, 800).
    const framed = reelTemplatePreset('framed_headline')!.kit
    expect(slidePageWithHeadline(framed.pages.reel_photo!, kitPageFor(framed, 'reel')).texts[0]).toMatchObject({ family: 'sans', weight: 800, sizePx: 78 })
  })

  it('ENG-1921 — a full-page photo gets the headline in white over a shade, above the caption strip', () => {
    const full: KitPage = { background: { kind: 'solid', colours: ['#000000'] }, media: { box: { x: 0, y: 0, width: 1, height: 1 }, radiusPx: 0 }, scrims: [], rules: [], texts: [] }
    const page = slidePageWithHeadline(full)
    expect(page.media).toEqual(full.media)
    expect(page.scrims).toHaveLength(1)
    const headline = page.texts[0]
    expect(headline).toMatchObject({ content: 'headline', colour: '#ffffff', shadow: true })
    expect(headline.box.y + headline.box.height).toBeLessThanOrEqual(1500 / 1920 + 1e-9)
  })

  it('ENG-1233 — a morning slideshow of a carousel with 1 real photo is not made (nothing rendered); one made by hand still is', async () => {
    m.row = { ...m.row!, carousel_copy: { slides: [{ position: 6, kept_photo_url: 'https://img/6.jpg', content: { headline: 'Four decades of Phantom' } }] } }
    expect(await makeSlideshowFromCarousel(service(), { workspaceId: 'ws-1', carouselId: 'car-1', ownerUserId: 'owner-1', planItemId: 'item-1' }, { render: m.render as never }))
      .toEqual({ ok: false, reason: 'it has only 1 real photo (a slideshow needs at least 3), so no slideshow was made' })
    expect(m.render).not.toHaveBeenCalled()
    await makeSlideshowFromCarousel(service(), { workspaceId: 'ws-1', carouselId: 'car-1', ownerUserId: 'owner-1' }, { render: m.render as never })
    expect(m.render).toHaveBeenCalledTimes(1)
  })

  it('ENG-588 — photos stored in A47 / hero-images are read with the service client, never fetched by their public link', async () => {
    const supabase = 'https://proj.supabase.co'
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', supabase)
    try {
      const photo = await sharp({ create: { width: 64, height: 64, channels: 3, background: '#808080' } }).composite([{ input: await sharp({ create: { width: 32, height: 32, channels: 3, background: '#000' } }).png().toBuffer(), left: 0, top: 0 }]).jpeg().toBuffer()
      storage.from.mockImplementation(() => ({ download: storage.download }))
      storage.download.mockResolvedValue({ data: new Blob([new Uint8Array(photo)], { type: 'image/jpeg' }), error: null })
      const fetchSpy = vi.fn(async () => new Response(new Uint8Array(photo)))
      vi.stubGlobal('fetch', fetchSpy)
      m.row = { ...m.row!, carousel_copy: { slides: [1, 2, 3].map((position) => ({
        position,
        content: { headline: `Slide ${position}` },
        kept_photo_url: position === 3
          ? `${supabase}/storage/v1/object/public/hero-images/run-1/hero.jpg`
          : `${supabase}/storage/v1/object/public/A47/CarouselVariants/run-1/v-1/kept-${position}.jpg`,
      })) } }
      const out = await makeSlideshowFromCarousel(service(), { workspaceId: 'ws-1', carouselId: 'car-1', ownerUserId: 'owner-1' }, { render: m.render as never })
      expect(out.ok).toBe(true)
      expect(storage.from.mock.calls.map((call) => call[0]).sort()).toEqual(['A47', 'A47', 'hero-images'])
      expect(fetchSpy).not.toHaveBeenCalled()
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('ENG-2375 — a stored photo of another piece is left out and never read; the carousel\'s own ones play', async () => {
    const supabase = 'https://proj.supabase.co'
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', supabase)
    try {
      const photo = await sharp({ create: { width: 64, height: 64, channels: 3, background: '#808080' } }).composite([{ input: await sharp({ create: { width: 32, height: 32, channels: 3, background: '#000' } }).png().toBuffer(), left: 0, top: 0 }]).jpeg().toBuffer()
      storage.from.mockImplementation(() => ({ download: storage.download }))
      storage.download.mockResolvedValue({ data: new Blob([new Uint8Array(photo)], { type: 'image/jpeg' }), error: null })
      const theirs = 'bbbbbbbb-0000-4000-8000-000000000004'
      const of = (run: string) => `${supabase}/storage/v1/object/public/A47/CarouselVariants/${run}/v-1/kept.jpg`
      const slides = (runs: string[]) => ({ slides: runs.map((run, i) => ({ position: i + 1, content: { headline: `Slide ${i + 1}` }, kept_photo_url: of(run) })) })
      const runsRead = vi.fn(async (): Promise<{ data: unknown; error: unknown }> => ({ data: [{ id: theirs, publisher_id: 'somebody', client_workspace_id: 'another' }], error: null }))
      const withRuns = () => {
        const base = service() as unknown as { from: (table: string) => Record<string, unknown> }
        return { from: (table: string) => (table === 'runs' ? { select: () => ({ in: runsRead }) } : base.from(table)) } as never
      }
      const make = () => makeSlideshowFromCarousel(withRuns(), { workspaceId: 'ws-1', carouselId: 'car-1', ownerUserId: 'owner-1' }, { render: m.render as never })
      m.row = { ...m.row!, carousel_copy: slides(['run-1', theirs]) }
      expect((await make()).ok).toBe(true)
      expect(storage.download).toHaveBeenCalledTimes(1)
      expect(JSON.stringify(storage.download.mock.calls)).not.toContain(theirs)
      // Nothing of its own left: no slideshow. A check that failed: no slideshow, and nothing is read.
      storage.download.mockClear()
      m.row = { ...m.row!, carousel_copy: slides([theirs]) }
      expect(await make()).toEqual({ ok: false, reason: expect.stringContaining('no photos') })
      runsRead.mockResolvedValueOnce({ data: null, error: { message: 'down' } })
      expect(await make()).toEqual({ ok: false, reason: expect.stringContaining('could not be checked') })
      expect(storage.download).not.toHaveBeenCalled()
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('only an approved (or posted) carousel', async () => {
    m.row = { ...m.row!, review_status: 'pending_review' }
    expect(await makeSlideshowFromCarousel(service(), { workspaceId: 'ws-1', carouselId: 'car-1', ownerUserId: 'u' })).toEqual({ ok: false, reason: expect.stringMatching(/Approve it first/) })
  })

  it('a flat-colour "photo" (a text-only slide\'s background) is never played', async () => {
    const flat = await sharp({ create: { width: 64, height: 64, channels: 3, background: '#f5ead6' } }).jpeg().toBuffer()
    vi.stubGlobal('fetch', vi.fn(async () => new Response(new Uint8Array(flat))))
    expect(await makeSlideshowFromCarousel(service(), { workspaceId: 'ws-1', carouselId: 'car-1', ownerUserId: 'u' }, { render: m.render as never })).toEqual({ ok: false, reason: expect.stringMatching(/photos could be read/) })
    expect(m.render).not.toHaveBeenCalled()
  })
})
