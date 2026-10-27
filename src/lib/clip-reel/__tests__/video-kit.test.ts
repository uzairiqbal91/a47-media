import { describe, expect, it } from 'vitest'

import { kitPageFor, reelPageForClip, reelPages, resolveKitColour, videoKitSchema } from '../video-kit'
import { DEFAULT_VIDEO_PRESET, VIDEO_PRESET_IDS, presetIdOf, presetRef, videoPreset } from '../video-kit-presets'
import { resolveVideoKit, type VideoKitRow } from '../video-kit-store'

const BRAND = { accent: '#d7141a', ground: '#000000', ink: '#ffffff' }

describe('video kit presets', () => {
  it.each(VIDEO_PRESET_IDS)('%s is a valid kit', (id) => {
    const kit = videoPreset(id)
    expect(videoKitSchema.safeParse(kit).success).toBe(true)
  })

  it('keeps every box inside its canvas', () => {
    for (const id of VIDEO_PRESET_IDS) {
      const kit = videoPreset(id)
      for (const page of Object.values(kit.pages)) {
        if (!page) continue
        const boxes = [page.media?.box, page.still?.box, page.logo?.box, ...page.texts.map((t) => t.box), ...page.rules.map((r) => r.box), ...page.scrims.map((s) => s.box)].filter(Boolean)
        for (const b of boxes) {
          expect(b!.x + b!.width).toBeLessThanOrEqual(1.001)
          expect(b!.y + b!.height).toBeLessThanOrEqual(1.001)
        }
      }
    }
  })

  it('carousels have an inside page with a media box; reels have a reel page with a media box', () => {
    expect(videoPreset('cream_editorial').pages.inside?.media).toBeDefined()
    expect(videoPreset('evolving_carousel').pages.inside?.media).toBeDefined()
    expect(videoPreset('evolving_reel').pages.reel?.media).toBeDefined()
    expect(videoPreset('a47_reel').pages.reel?.still).toBeDefined()
  })

  it('has subtitles on by default (Andre, 13 Oct)', () => {
    for (const id of VIDEO_PRESET_IDS) expect(videoPreset(id).subtitles.show).toBe(true)
  })

  it('defaults to cream editorial for carousels and a reel preset for reels', () => {
    expect(DEFAULT_VIDEO_PRESET.carousel).toBe('cream_editorial')
    expect(videoPreset(DEFAULT_VIDEO_PRESET.reel).format).toBe('reel')
  })

  it('round-trips preset refs', () => {
    expect(presetIdOf(presetRef('a47_reel'))).toBe('a47_reel')
    expect(presetIdOf('preset:nope')).toBeNull()
    expect(presetIdOf('builtin:headline_top')).toBeNull()
  })
})

describe('kit helpers', () => {
  it('falls back to the inside page for photo and end pages a kit does not define', () => {
    const kit = videoPreset('evolving_carousel')
    expect(kitPageFor(kit, 'photo')).toBe(kit.pages.inside)
    expect(kitPageFor(kit, 'end')).toBe(kit.pages.end)
  })

  it('resolves brand roles and keeps fixed colours', () => {
    expect(resolveKitColour('accent', BRAND)).toBe('#d7141a')
    expect(resolveKitColour('#f3eee4', BRAND)).toBe('#f3eee4')
  })

  it('refuses a kit carrying the other format\'s page', () => {
    const carousel = videoPreset('cream_editorial')
    expect(videoKitSchema.safeParse({ ...carousel, pages: { ...carousel.pages, reel: videoPreset('a47_reel').pages.reel } }).success).toBe(false)
  })

  it('fills subtitles and pacing when a stored kit leaves them out', () => {
    const { subtitles: _s, pacing: _p, ...bare } = videoPreset('evolving_reel')
    const parsed = videoKitSchema.parse(bare)
    expect(parsed.subtitles.show).toBe(true)
    expect(parsed.pacing.maxSeconds).toBe(60)
  })

  it('ENG-1548: a reel style draws wide footage on its wide page, and tall footage on its reel page', () => {
    const reel = videoPreset('a47_reel')
    const wide = videoPreset('evolving_reel').pages.reel!
    const kit = videoKitSchema.parse({ ...reel, pages: { ...reel.pages, reel_wide: wide } })
    expect(reelPageForClip(kit, { width: 1920, height: 1080 })).toEqual(wide)
    expect(reelPageForClip(kit, { width: 720, height: 1280 })).toEqual(kit.pages.reel)
    // Square-ish footage stays on the reel page.
    expect(reelPageForClip(kit, { width: 1080, height: 1000 })).toEqual(kit.pages.reel)
    expect(reelPageForClip(kit, null)).toEqual(kit.pages.reel)
    expect(reelPages(kit)).toEqual([kit.pages.reel, wide])
    // No wide page: every clip is drawn on the reel page.
    expect(reelPageForClip(reel, { width: 1920, height: 1080 })).toBe(reel.pages.reel)
    expect(reelPages(reel)).toEqual([reel.pages.reel])
  })

  it('ENG-1548: a carousel kit refuses a wide reel page', () => {
    const carousel = videoPreset('cream_editorial')
    expect(videoKitSchema.safeParse({ ...carousel, pages: { ...carousel.pages, reel_wide: videoPreset('a47_reel').pages.reel } }).success).toBe(false)
  })

  it('refuses a carousel kit with no inside page', () => {
    const kit = { ...videoPreset('cream_editorial'), pages: { cover: videoPreset('cream_editorial').pages.cover } }
    expect(videoKitSchema.safeParse(kit).success).toBe(false)
  })
})

function fakeService(rows: VideoKitRow[], failDefault = false, failAll = false) {
  const query = (filters: Record<string, unknown> = {}) => {
    const q = {
      select: () => q,
      eq: (col: string, value: unknown) => { filters[col] = value; return q },
      not: () => q,
      order: () => q,
      limit: () => q,
      maybeSingle: async () => {
        if (failAll || (failDefault && filters.is_kit_default)) return { data: null, error: { message: 'down' } }
        const row = rows.find((r) => Object.entries(filters).every(([k, v]) => (r as unknown as Record<string, unknown>)[k] === v)) ?? null
        return { data: row, error: null }
      },
    }
    return q
  }
  return { from: () => query({}) } as never
}

const row = (over: Partial<VideoKitRow>): VideoKitRow => ({
  id: 'k1', client_workspace_id: 'ws', name: 'Mine', status: 'confirmed', kit: videoPreset('evolving_carousel'),
  format: 'carousel', origin: 'learned', is_kit_default: false, description: null, error: null, created_at: '2026-10-13T00:00:00Z', ...over,
})

describe('resolveVideoKit', () => {
  it('uses the house default with no saved style', async () => {
    const r = await resolveVideoKit(fakeService([]), 'ws', 'carousel')
    expect(r.ref).toBe('preset:cream_editorial')
    expect(r.wantedMissing).toBeUndefined()
  })

  it('uses the brand default for the format', async () => {
    const r = await resolveVideoKit(fakeService([row({ is_kit_default: true })]), 'ws', 'carousel')
    expect(r.styleId).toBe('k1')
  })

  it('ENG-1288 review — a ready-made look keeps the brand\'s own subtitles switch, asked for by its ref or as the house look', async () => {
    const saved = row({ id: 'p1', origin: 'preset', description: 'preset:evolving_reel', format: 'reel', kit: { ...videoPreset('evolving_reel'), subtitles: { ...videoPreset('evolving_reel').subtitles, show: false } } })
    expect((await resolveVideoKit(fakeService([saved]), 'ws', 'reel')).kit.subtitles.show).toBe(false)
    expect((await resolveVideoKit(fakeService([saved]), 'ws', 'reel', 'preset:evolving_reel')).kit.subtitles.show).toBe(false)
    expect((await resolveVideoKit(fakeService([]), 'ws', 'reel')).kit.subtitles.show).toBe(true)
  })

  it('uses a named preset of the right format', async () => {
    const r = await resolveVideoKit(fakeService([]), 'ws', 'reel', 'preset:a47_reel')
    expect(r.ref).toBe('preset:a47_reel')
  })

  it('ignores a preset of the other format and says the wanted one is missing', async () => {
    const r = await resolveVideoKit(fakeService([]), 'ws', 'reel', 'preset:cream_editorial')
    expect(r.ref).toBe('preset:evolving_reel')
    expect(r.wantedMissing).toBe(true)
  })

  it('never uses another brand\'s, an unconfirmed or a wrong-format style', async () => {
    const x = '75ab95e6-51a3-4187-8f09-85a467939e60'
    for (const bad of [row({ id: x, client_workspace_id: 'other' }), row({ id: x, status: 'ready' }), row({ id: x, format: 'reel', kit: videoPreset('a47_reel') })]) {
      const r = await resolveVideoKit(fakeService([bad]), 'ws', 'carousel', x)
      expect(r.styleId).toBeNull()
      expect(r.wantedMissing).toBe(true)
    }
  })

  it('falls back to the house default when the default read fails, unless the asked-for style could not be read', async () => {
    const asked = '0f3a8f25-bebe-495f-a8fb-94a3728aba73'
    expect((await resolveVideoKit(fakeService([], true), 'ws', 'carousel')).ref).toBe('preset:cream_editorial')
    expect((await resolveVideoKit(fakeService([], true), 'ws', 'carousel', asked)).wantedMissing).toBe(true)
    await expect(resolveVideoKit(fakeService([], false, true), 'ws', 'carousel', asked)).rejects.toThrow()
  })

  it('treats a ref that is neither a preset nor an id as missing, without a read', async () => {
    for (const ref of ['preset:old_name', 'builtin:headline_top', 'My style']) {
      const r = await resolveVideoKit(fakeService([], false, true), 'ws', 'carousel', ref)
      expect(r.ref).toBe('preset:cream_editorial')
      expect(r.wantedMissing).toBe(true)
    }
  })
})
