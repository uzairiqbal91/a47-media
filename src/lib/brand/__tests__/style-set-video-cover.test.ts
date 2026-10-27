// @vitest-environment node
/**
 * ENG-1549 — a set's matching video cover: built from the set's own plan (clip on the far side of
 * the headline, the set's colours, the brand logo), only for a generated set with the switch on,
 * and today's look whenever anything is missing.
 */
import { describe, expect, it } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

import { kitFromStyleSet, measureCoverColours, readableHeadline, videoCoverKitForRun, videoCoverPage } from '@/lib/brand/style-set-video-cover'
import type { BrandStyleSpec } from '@/lib/brand/style-generations'
import { videoKitSchema } from '@/lib/clip-reel/video-kit'

const WS = '11111111-1111-4111-8111-111111111111'
const RUN = '22222222-2222-4222-8222-222222222222'
const SET = '33333333-3333-4333-8333-333333333333'
const VAR = '44444444-4444-4444-8444-444444444444'
const LOGO = { x: 0.82, y: 0.04, width: 0.14, height: 0.12 }
const PALETTE = { background: '#0b2a5b', foreground: '#ffffff', accent: '#2f7bff' }

function spec(headline: { x: number; y: number; width: number; height: number }): BrandStyleSpec {
  return {
    version: 1,
    safeZoneVersion: 1,
    roles: [
      { role: 'cover', zones: [{ name: 'headline', box: headline }] },
      { role: 'middle', type: 'quote', zones: [{ name: 'headline', box: { x: 0.08, y: 0.2, width: 0.6, height: 0.2 } }] },
      { role: 'end', zones: [{ name: 'headline', box: { x: 0.08, y: 0.4, width: 0.6, height: 0.2 } }] },
    ],
    palette: PALETTE,
    fonts: { headingCatalogId: '55555555-5555-4555-8555-555555555555', bodyCatalogId: '55555555-5555-4555-8555-555555555555' },
    mood: 'brand',
  } as BrandStyleSpec
}

describe('ENG-1549 video cover from a style set', () => {
  it('puts the clip above a low headline, on the set\'s colours, with the brand logo', () => {
    const page = videoCoverPage({ palette: PALETTE, headline: { x: 0.08, y: 0.74, width: 0.84, height: 0.17 }, logo: LOGO })
    expect(page.media?.box).toEqual({ x: 0, y: 0, width: 1, height: 0.71 })
    expect(page.background).toEqual({ kind: 'solid', colours: ['#0b2a5b'] })
    expect(page.texts[0]).toMatchObject({ content: 'headline', box: { x: 0.08, y: 0.74 }, colour: '#ffffff' })
    expect(page.logo?.box).toEqual(LOGO)
    expect(page.scrims).toEqual([])
  })

  it('puts the clip below a high headline', () => {
    const page = videoCoverPage({ palette: PALETTE, headline: { x: 0.08, y: 0.16, width: 0.84, height: 0.2 }, logo: LOGO })
    expect(page.media?.box).toEqual({ x: 0, y: 0.39, width: 1, height: 0.61 })
  })

  it('fills the page with the clip under a fade when the headline leaves too little room', () => {
    const page = videoCoverPage({ palette: PALETTE, headline: { x: 0.08, y: 0.3, width: 0.84, height: 0.4 }, logo: LOGO })
    expect(page.media?.box).toEqual({ x: 0, y: 0, width: 1, height: 1 })
    expect(page.scrims[0]).toMatchObject({ toward: 'bottom', colour: '#0b2a5b' })
  })

  it('draws a condensed brand face as condensed caps, and uses the colours measured off the painted cover', () => {
    const kit = kitFromStyleSet({ spec: { ...spec({ x: 0.08, y: 0.74, width: 0.84, height: 0.17 }), headingFont: 'Bebas Neue' }, logo: LOGO, subtitlesShow: true, measured: { band: '#337cf4', text: '#fcfdfe' } })
    expect(kit.pages.cover?.texts[0]).toMatchObject({ family: 'condensed_sans', case: 'upper', colour: '#fcfdfe' })
    expect(kit.pages.cover?.background).toEqual({ kind: 'solid', colours: ['#337cf4'] })
  })

  it('reads the band and its words off a painted cover', async () => {
    const sharp = (await import('sharp')).default
    const png = await sharp({ create: { width: 200, height: 260, channels: 3, background: '#337cf4' } })
      .composite([{ input: { create: { width: 120, height: 14, channels: 3, background: '#ffffff' } }, left: 20, top: 200 }])
      .png().toBuffer()
    const measured = await measureCoverColours(png, { x: 0.05, y: 0.72, width: 0.9, height: 0.2 })
    expect(measured?.band).toMatch(/^#3[0-9a-f]7[0-9a-f]f[0-9a-f]$/)
    expect(measured?.text).toMatch(/^#f[0-9a-f]f[0-9a-f]f[0-9a-f]$/)
  })

  it('measures nothing over a photo (no one colour holds the band), and keeps a far-right zone valid', async () => {
    const sharp = (await import('sharp')).default
    const noisy = await sharp(Buffer.from(Array.from({ length: 100 * 100 * 3 }, (_, i) => (i * 37) % 256)), { raw: { width: 100, height: 100, channels: 3 } }).png().toBuffer()
    await expect(measureCoverColours(noisy, { x: 0, y: 0, width: 1, height: 1 })).resolves.toBeNull()
    const grey = await sharp({ create: { width: 80, height: 80, channels: 3, background: '#808080' } }).greyscale().png().toBuffer()
    await expect(measureCoverColours(grey, { x: 0, y: 0, width: 1, height: 1 })).resolves.toMatchObject({ band: expect.stringMatching(/^#[0-9a-f]{6}$/) })
    const kit = kitFromStyleSet({ spec: spec({ x: 0.9, y: 0.74, width: 0.08, height: 0.17 }), logo: LOGO, subtitlesShow: false })
    expect(videoKitSchema.safeParse(kit).success).toBe(true)
  })

  it('grows a hairline headline zone into a band a headline fits, on the plan\'s side of the page', () => {
    // A real staging plan (Torchlight 10, 23 Oct): the cover headline drawn 2% of the slide tall.
    const top = videoCoverPage({ palette: PALETTE, headline: { x: 0.059259, y: 0.055556, width: 0.35, height: 0.02 }, logo: LOGO })
    expect(top.texts[0]!.box.height).toBeGreaterThanOrEqual(0.14)
    expect(top.texts[0]!.box.width).toBeGreaterThanOrEqual(0.6)
    expect(top.texts[0]!.box.y).toBeCloseTo(0.0556, 3)
    expect(top.media!.box.y).toBeGreaterThan(top.texts[0]!.box.y + top.texts[0]!.box.height)
    const bottom = readableHeadline({ x: 0.9, y: 0.95, width: 0.05, height: 0.02 })
    expect(bottom.y + bottom.height).toBeLessThanOrEqual(0.96 + 1e-9)
    expect(bottom.x + bottom.width).toBeLessThanOrEqual(0.96 + 1e-9)
    // A plan's own readable band is kept as drawn.
    expect(readableHeadline({ x: 0.08, y: 0.74, width: 0.84, height: 0.17 })).toEqual({ x: 0.08, y: 0.74, width: 0.84, height: 0.17 })
  })

  it('makes a carousel video style the renderer accepts, keeping the brand\'s subtitles choice', () => {
    const kit = kitFromStyleSet({ spec: spec({ x: 0.08, y: 0.74, width: 0.84, height: 0.17 }), logo: LOGO, subtitlesShow: false })
    expect(videoKitSchema.safeParse(kit).success).toBe(true)
    expect(kit.format).toBe('carousel')
    expect(kit.pages.cover?.media).toBeTruthy()
    expect(kit.subtitles.show).toBe(false)
  })
})

/** A tiny read-only database with the tables the lookup reads. */
function db(tables: Record<string, Array<Record<string, unknown>>>, failOn?: string): SupabaseClient {
  return {
    from(table: string) {
      const filters: Array<[string, unknown]> = []
      const builder: Record<string, unknown> = {
        select: () => builder,
        eq: (column: string, value: unknown) => { filters.push([column, value]); return builder },
        maybeSingle: async () => {
          if (failOn === table) return { data: null, error: { message: 'down' } }
          // An embedded filter ('brand_style_generations.client_workspace_id') reads the joined row.
          const read = (item: Record<string, unknown>, column: string) => column.split('.').reduce<unknown>((value, key) => (value as Record<string, unknown> | undefined)?.[key], item)
          const row = (tables[table] ?? []).find((item) => filters.every(([column, value]) => read(item, column) === value))
          return { data: row ?? null, error: null }
        },
      }
      return builder
    },
  } as unknown as SupabaseClient
}

function world(over: { videoCover?: boolean; medium?: string; variation?: boolean; roundWorkspace?: string } = {}) {
  return {
    runs: [{ id: RUN, client_workspace_id: WS, metadata: { style_choice: { setId: SET, medium: over.medium ?? 'carousel', name: 'Set A' } } }],
    brand_kit_reference_sets: [{ id: SET, client_workspace_id: WS, video_cover: over.videoCover ?? true, generated_variation_id: over.variation === false ? null : VAR }],
    brand_style_variations: [{ id: VAR, spec: spec({ x: 0.08, y: 0.74, width: 0.84, height: 0.17 }), brand_style_generations: { client_workspace_id: over.roundWorkspace ?? WS, inputs: {} } }],
    brand_kits: [{ client_workspace_id: WS, logo_placement: null }],
  }
}

describe('ENG-1549 which cover a video carousel opens with', () => {
  it('the set\'s cover, when the carousel was painted in a generated set with its video cover on', async () => {
    const kit = await videoCoverKitForRun(db(world()), WS, RUN, true)
    expect(kit?.pages.cover?.background).toEqual({ kind: 'solid', colours: ['#0b2a5b'] })
    expect(kit?.subtitles.show).toBe(true)
  })

  it('today\'s look when the switch is off, the set was not generated, the choice is not a carousel set, or a read fails', async () => {
    await expect(videoCoverKitForRun(db(world({ videoCover: false })), WS, RUN, true)).resolves.toBeNull()
    await expect(videoCoverKitForRun(db(world({ variation: false })), WS, RUN, true)).resolves.toBeNull()
    await expect(videoCoverKitForRun(db(world({ medium: 'video' })), WS, RUN, true)).resolves.toBeNull()
    await expect(videoCoverKitForRun(db(world(), 'brand_kit_reference_sets'), WS, RUN, true)).resolves.toBeNull()
    await expect(videoCoverKitForRun(db(world()), WS, null, true)).resolves.toBeNull()
  })

  it('never borrows a look painted in another workspace', async () => {
    await expect(videoCoverKitForRun(db(world({ roundWorkspace: '99999999-9999-4999-8999-999999999999' })), WS, RUN, true)).resolves.toBeNull()
  })
})
