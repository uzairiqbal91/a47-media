/**
 * ENG-1543 — the planner axis, the rule that previews do not write news, the logo laid on top,
 * the word and safe-zone checks, and the hold/settle path from ENG-1541.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import sharp from 'sharp'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { brandStyleSpecSchema } from '@/lib/brand/style-generations'
import { classifyStylePaintFailure, createStylePaintCostTally, runChargedPaint } from '@/lib/brand/style-generation-charge'
import { STYLE_LETTERS, styleGenerationView, type StyleGenerationInputs } from '@/lib/brand/style-generation-contract'
import { carouselBoxesOverlap, resolveInstagramCarouselSafeZone } from '@/lib/content/carousel-safe-areas'
import { styleSetHoldCents, styleRoundHoldCents, usageCents, USAGE_MARKUP } from '@/lib/usage/prices'
import { STYLE_ROUND_MINUTES } from '@/lib/usage/style-set-billing'
import { checkLogoArea, fitPaintedToCarousel, greyReferencePng, layLogoOnPaintedSlide } from '@/lib/brand/style-generation-logo'
import {
  approvedPreviewFromPiece,
  pickPreviewStory,
  assignPreviewCopy,
  buildVariationPlan,
  carouselPaintSize,
  checkPlannedBoxes,
  describeLook,
  guardPreviewCopy,
  logoBoxFor,
  plannedCopyIsApproved,
  readingFromReference,
  preferWordCheck,
  seedreamStylePaintSize,
  setSettleCostUsd,
  slideAlreadyPainted,
  slidePaintPrompt,
  styleAxis,
  unplannedWords,
  wordCheckNeedsRepaint,
  wordCheckRepaintHint,
  SEEDREAM_PRO_MAX_PIXELS,
} from '@/lib/brand/style-generation-plan'
import { reportOpsAlert } from '@/lib/ops/report-ops-alert'
import { BillingFakeDb, seedWorkspace } from '@/lib/usage/__tests__/billing-fake-db'
import { styleRoundWindow } from '@/lib/usage/style-set-billing'

vi.mock('@/lib/ops/report-ops-alert', () => ({
  reportOpsAlert: vi.fn(async () => ({ outcome: 'inserted' })),
}))

const HEADING = '11111111-1111-4111-8111-111111111111'
const BODY = '22222222-2222-4222-8222-222222222222'
const APPROVED = ['Kenya sells a stake', 'The deal closed in June']
const NOW = Date.parse('2026-10-22T04:00:00.000Z')
const PERIOD = '2026-10-20T00:00:00.000Z'
const ROUND = 'this-round'
const VARIATION = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1'
const REDO = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2'

const brand = {
  colours: ['#111111', '#ffffff', '#00b889', '#000000'],
  headingFont: 'Newsreader',
  bodyFont: 'Inter',
  headingCatalogId: HEADING,
  bodyCatalogId: BODY,
  lookInWords: 'quiet navy, generous margins',
  palette: { background: '#111111', foreground: '#ffffff', accent: '#00b889' },
  logoPath: null,
  logoPlacement: null,
}

function dbWith(rounds: number): BillingFakeDb {
  const db = new BillingFakeDb()
  seedWorkspace(db)
  db.rows('credits').push({ publisher_id: 'client-1', balance: 0 })
  db.rows('usage_allowances').push({
    publisher_id: 'client-1',
    weekly_limit_cents: 5000,
    used_cents: 0,
    period_start: PERIOD,
    anchor_at: PERIOD,
  })
  db.left['client-1'] = 5000
  const window = styleRoundWindow(PERIOD, NOW)
  for (let i = 0; i < rounds; i += 1) {
    db.rows('brand_style_generations').push({
      id: `round-${i}`,
      client_workspace_id: 'ws-1',
      status: 'ready',
      created_at: new Date(Date.parse(window.windowStart) + 60_000 * (i + 1)).toISOString(),
    })
  }
  db.rows('brand_style_generations').push({
    id: ROUND,
    client_workspace_id: 'ws-1',
    status: 'running',
    created_at: new Date(Date.parse(window.windowStart) + 60_000 * 40).toISOString(),
  })
  db.rows('brand_style_variations').push(
    { id: VARIATION, generation_id: ROUND, letter: 'A', version: 1, charge_status: null, charge: null },
    { id: REDO, generation_id: ROUND, letter: 'A', version: 2, charge_status: null, charge: null },
  )
  return db
}

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.mocked(reportOpsAlert).mockClear()
})
afterEach(() => {
  vi.restoreAllMocks()
})

describe('the A to E axis', () => {
  it('puts A on the example and E on the brand, and greys the example from C onward', () => {
    expect(styleAxis('A').weight).toBe(0)
    expect(styleAxis('E').weight).toBe(1)
    expect(styleAxis('A').weight).toBeLessThan(styleAxis('B').weight)
    expect(styleAxis('B').weight).toBeLessThan(styleAxis('C').weight)
    expect(styleAxis('C').weight).toBeLessThan(styleAxis('D').weight)
    expect(styleAxis('D').weight).toBeLessThan(styleAxis('E').weight)
    expect(styleAxis('A').greyReference).toBe(false)
    expect(styleAxis('B').greyReference).toBe(false)
    expect(styleAxis('C').greyReference).toBe(true)
    expect(styleAxis('D').greyReference).toBe(true)
    expect(styleAxis('E').greyReference).toBe(true)

    const closest = describeLook('A', 'bold red blocks', 'quiet navy')
    const own = describeLook('E', 'bold red blocks', 'quiet navy')
    expect(closest).toContain('bold red blocks')
    expect(closest).toContain('own colours')
    expect(own).toContain('quiet navy')
    expect(own.toLowerCase()).toContain('usual layout')
  })

  it('opens exactly five letters A–E, holds 53¢ per set, and settles vendor cost × 2.25', () => {
    expect(STYLE_LETTERS).toEqual(['A', 'B', 'C', 'D', 'E'])
    expect(styleSetHoldCents()).toBe(53)
    expect(styleRoundHoldCents()).toBe(265)
    expect(STYLE_ROUND_MINUTES).toBe(3)
    expect(USAGE_MARKUP).toBe(2.25)
    expect(usageCents(0.10)).toBe(23)
    const plans = STYLE_LETTERS.map((letter) => buildVariationPlan({
      letter,
      approvedLines: APPROVED,
      referenceMood: 'bold red blocks',
      brand,
      layout: [],
    }))
    expect(plans.map((plan) => plan.letter)).toEqual(['A', 'B', 'C', 'D', 'E'])
    expect(plans.map((plan) => plan.greyReference)).toEqual([false, false, true, true, true])
    expect(plans[0]?.description).toContain('own colours')
    expect(plans[4]?.description.toLowerCase()).toContain('usual layout')
    for (const plan of plans) {
      expect(plan.lines.every((line) => APPROVED.includes(line))).toBe(true)
      expect(plan.lines.join(' ')).not.toContain('Download the A47 app now')
    }
    const workflow = readFileSync(join(process.cwd(), 'src/workflows/style-generation.ts'), 'utf8')
    expect(workflow).toContain('Promise.all(STYLE_LETTERS.map')
  })

  it('places the logo inside the Instagram safe zone and off the 1/N counter', () => {
    const logo = logoBoxFor(null)
    const zone = resolveInstagramCarouselSafeZone({ enforcement: 'hard' })
    const fitted = { ...logo }
    expect(carouselBoxesOverlap(logo, zone.counter)).toBe(false)
    expect(logo.x).toBeGreaterThanOrEqual(zone.margins.left - 0.002)
    expect(logo.y).toBeGreaterThanOrEqual(zone.margins.top - 0.002)
    expect(logo.x + logo.width).toBeLessThanOrEqual(1 - zone.margins.right + 0.002)
    expect(logo.y + logo.height).toBeLessThanOrEqual(1 - zone.margins.bottom + 0.002)
    expect(fitted.width).toBeGreaterThan(0)
  })

  it('paints the carousel size, and asks Seedream for a 4:5 picture under its pixel cap', () => {
    expect(carouselPaintSize()).toEqual({ width: 1080, height: 1350, aspectRatio: '4:5' })
    const seedream = seedreamStylePaintSize()
    expect(seedream.pixels).toBeLessThanOrEqual(SEEDREAM_PRO_MAX_PIXELS)
    expect(seedream.pixels).toBeGreaterThanOrEqual(3_686_400)
    expect(seedream.width / seedream.height).toBeCloseTo(4 / 5)
    expect(seedream.seedreamSize).toBe('1728x2160')
  })
})

describe('previews do not write news', () => {
  it('uses only lines from the approved piece', () => {
    expect(() => assignPreviewCopy([], 4)).toThrow(/approved piece/)
    const lines = assignPreviewCopy(APPROVED, 4)
    expect(plannedCopyIsApproved(lines, APPROVED)).toBe(true)
    expect(lines).toEqual([APPROVED[0], APPROVED[1], APPROVED[0], APPROVED[1]])
    expect(() => guardPreviewCopy(['Download the A47 app now'], APPROVED)).toThrow(/approved piece/)
  })

  it('puts the cover headline where the example\'s headline is, not on its byline (ENG-1760)', () => {
    // Fish's example (28 Oct): avatar and a small "Name · @handle" line on top, the headline at the bottom.
    const layout = [{
      position: 1,
      slideClass: 'cover' as const,
      parts: [
        { role: 'media', box: { x: 0.0824, y: 0.0681, width: 0.075, height: 0.06 } },
        { role: 'body', box: { x: 0.1796, y: 0.0719, width: 0.4852, height: 0.0519 } },
        { role: 'headline', box: { x: 0.0824, y: 0.7089, width: 0.8176, height: 0.2074 } },
      ],
    }]
    const cover = (parts: typeof layout[0]['parts']) => buildVariationPlan({ letter: 'A', approvedLines: APPROVED, referenceMood: 'soft grey', brand, layout: [{ ...layout[0]!, parts }] }).spec.roles[0]!.zones[0]!.box
    expect(cover(layout[0]!.parts).y).toBeGreaterThan(0.6)
    // With no part read as the headline, the biggest block of text is the headline.
    const unnamed = layout[0]!.parts.map((part) => (part.role === 'headline' ? { ...part, role: 'body' } : part))
    expect(cover(unnamed).y).toBeGreaterThan(0.6)
  })

  it('spreads the five sets from the example to the brand: colours, type and layout (ENG-1760)', () => {
    const exampleLayout = [{ position: 1, slideClass: 'cover' as const, parts: [{ role: 'headline', box: { x: 0.08, y: 0.7, width: 0.8, height: 0.2 } }] }]
    const brandLayout = [{ position: 1, slideClass: 'cover' as const, parts: [{ role: 'headline', box: { x: 0.08, y: 0.12, width: 0.7, height: 0.16 } }] }]
    const plans = STYLE_LETTERS.map((letter) => buildVariationPlan({
      letter,
      approvedLines: APPROVED,
      referenceMood: 'soft grey gradient',
      brand,
      layout: exampleLayout,
      brandLayout,
      exampleFonts: { headingCatalogId: '7e3c1a2b-1111-4aaa-8bbb-000000000001', bodyCatalogId: '7e3c1a2b-1111-4aaa-8bbb-000000000002' },
      exampleBackgrounds: ['#e8e8e8'],
      exampleColours: { text: '#111111', accent: '#ff5a1f' },
    }))
    const [a, b, c, d, e] = plans.map((plan) => plan.spec)
    // Colours: the example's at A, its colours with the brand's highlight at B, the brand's at D and E.
    expect(a!.palette).toEqual({ background: '#e8e8e8', foreground: '#111111', accent: '#ff5a1f' })
    expect(b!.palette).toMatchObject({ background: '#e8e8e8', accent: brand.palette.accent })
    expect(d!.palette).toEqual(brand.palette)
    expect(e!.palette).toEqual(brand.palette)
    // Type: close to the example's at A and B, the brand's from C.
    expect([a, b, c, d, e].map((spec) => spec!.fonts.headingCatalogId)).toEqual(['7e3c1a2b-1111-4aaa-8bbb-000000000001', '7e3c1a2b-1111-4aaa-8bbb-000000000001', brand.headingCatalogId, brand.headingCatalogId, brand.headingCatalogId])
    // Layout: the example's at A to C, the brand's usual one at D and E.
    expect([a, b, c, d, e].map((spec) => spec!.roles[0]!.zones[0]!.box.y > 0.5)).toEqual([true, true, true, false, false])
  })

  it('without a found face or a brand layout, falls back to the brand\'s type and a plain layout', () => {
    const plan = (letter: 'A' | 'E') => buildVariationPlan({ letter, approvedLines: APPROVED, referenceMood: 'x', brand, layout: [{ position: 1, slideClass: 'cover' as const, parts: [{ role: 'headline', box: { x: 0.08, y: 0.7, width: 0.8, height: 0.2 } }] }] }).spec
    expect(plan('A').fonts.headingCatalogId).toBe(brand.headingCatalogId)
    expect(plan('E').roles[0]!.zones[0]!.box.y).toBeLessThan(0.5)
  })

  it('drops a planner reply that repeats the approved sentence', () => {
    const plan = buildVariationPlan({
      letter: 'E',
      approvedLines: APPROVED,
      referenceMood: 'bold red blocks',
      brand,
      layout: [],
      modelReply: {
        mood: 'Kenya sells a stake in a loud way',
        name: 'Most your brand',
        description: 'Quiet type.',
      },
    })
    expect(plan.lines.every((line) => APPROVED.includes(line))).toBe(true)
    expect(plan.spec.mood.toLowerCase()).not.toContain('kenya sells a stake')
    expect(brandStyleSpecSchema.safeParse(plan.spec).success).toBe(true)
    expect(plan.greyReference).toBe(true)
  })

  it('tells the painter the approved line and does not quote the example', () => {
    const prompt = slidePaintPrompt({
      letter: 'A',
      plannedLine: APPROVED[0],
      layoutNotes: ['Cover: headline, photo.'],
      referenceMood: 'bold red blocks',
      brandLook: brand.lookInWords,
      palette: brand.palette,
      logoBox: logoBoxFor(null),
      sameSeries: false,
      greyReference: false,
    })
    expect(prompt).toContain(APPROVED[0])
    expect(prompt).not.toContain('Download the A47 app now')
    expect(prompt).toContain('1080')
    expect(prompt).toContain('1350')
    expect(prompt).toContain('Never blur a photo')
    expect(prompt).toContain('no box, no frame')
    const grey = slidePaintPrompt({ ...{
      letter: 'C' as const,
      plannedLine: APPROVED[0],
      layoutNotes: [],
      referenceMood: 'bold red blocks',
      brandLook: brand.lookInWords,
      palette: brand.palette,
      logoBox: logoBoxFor(null),
      sameSeries: true,
      greyReference: true,
    } })
    expect(grey.toLowerCase()).toContain('greyscale')
    expect(grey.toLowerCase()).toContain('same series')
    expect(grey).not.toContain('Never blur a photo')
    expect(grey).toContain('never copy a blur')
  })

  it('reads layout to keep and leaves the example\'s words, logo, and off-brand colour', () => {
    const reading = readingFromReference({
      brandColours: ['#111111', '#ffffff'],
      slides: [{
        position: 1,
        slideClass: 'cover',
        parts: [
          { role: 'headline', box: { x: 0.1, y: 0.2, width: 0.5, height: 0.1 }, text: 'Download the A47 app now' },
          { role: 'logo', box: { x: 0.8, y: 0.08, width: 0.12, height: 0.08 } },
          { role: 'media', box: { x: 0, y: 0.2, width: 0.4, height: 0.4 }, color: '#ff0000' },
        ],
      }],
    })
    expect(reading.keep[0]?.text).toContain('headline')
    expect(reading.leaveOut.map((item) => item.text)).toEqual(expect.arrayContaining([
      'Download the A47 app now',
      "The example's logo",
      '#ff0000',
    ]))
  })

  it('says where the headline sits and how big the picture is (ENG-1760)', () => {
    // Fish's example (round 0084f01d): a byline with a round avatar on top, read as a headline too,
    // and the real headline at the bottom of a text-only cover.
    const reading = readingFromReference({
      brandColours: ['#111111'],
      slides: [
        {
          position: 1,
          slideClass: 'cover',
          parts: [
            { role: 'media', box: { x: 0.082, y: 0.068, width: 0.075, height: 0.06 } },
            { role: 'headline', box: { x: 0.178, y: 0.071, width: 0.49, height: 0.054 } },
            { role: 'headline', box: { x: 0.081, y: 0.708, width: 0.826, height: 0.21 } },
          ],
        },
        { position: 2, slideClass: 'content', parts: [{ role: 'body', box: { x: 0.1, y: 0.1, width: 0.8, height: 0.2 } }, { role: 'media', box: { x: 0, y: 0, width: 1, height: 1 } }] },
        { position: 3, slideClass: 'content', parts: [{ role: 'headline', box: { x: 0.1, y: 0.4, width: 0.8, height: 0.1 } }, { role: 'media', box: { x: 0, y: 0.55, width: 1, height: 0.4 } }] },
      ],
    })
    expect(reading.keep.map((item) => item.text)).toEqual([
      'Cover: headline at the bottom, a small picture at the top.',
      'Slide 2: body, a photo filling most of the slide.',
      'Slide 3: headline in the middle, photo at the bottom.',
    ])
  })

  it('takes copy from an approved piece and skips pictures the generator made', () => {
    const preview = approvedPreviewFromPiece({
      id: 'piece-1',
      carousel_copy: { slides: [{ content: { headline: 'Kenya sells a stake', body: 'The deal closed in June' }, image_url: 'ws/real.jpg' }] },
      generated_image_urls: ['https://cdn.example/ai.png'],
      hero_image: { image_url: 'https://cdn.example/ai.png' },
    })
    expect(preview).toEqual({
      title: 'Kenya sells a stake',
      lines: ['Kenya sells a stake', 'The deal closed in June'],
      photos: ['ws/real.jpg'],
    })
    expect(approvedPreviewFromPiece({ id: 'empty', content: {} })).toBeNull()
  })

  it('ENG-2511: a painted deck gives the brand photo its slides were painted from, never a web page or a dropped photo', () => {
    // The shape of staging post 649bf434: every slide picture is generated; the shoe photo is on the snapshot.
    const slidePng = (n: number) => `https://x.supabase.co/storage/v1/object/public/A47/CarouselVariants/run/v/slide-${n}.png`
    const shoe = 'ws/kit/c63ef8c8.webp'
    const piece = {
      id: '649bf434',
      generated_image_urls: [slidePng(1), slidePng(2), slidePng(3)],
      carousel_copy: {
        slides: [1, 2, 3].map((n) => ({ position: n, content: { headline: `Line ${n}`, image_url: slidePng(n) } })),
        render_metadata: {
          renderer: 'ai_reference',
          qa_snapshot: {
            slides: [
              { position: 1, content_asset: { asset_type: 'real_photo', reason_code: 'brand_product_photo', source_url: `brand-kit-assets/${shoe}` } },
              { position: 2, content_asset: { asset_type: 'real_photo', reason_code: 'brand_product_photo', source_url: `brand-kit-assets/${shoe}` } },
              // A web photo's record is the page it was found on; a dropped photo never reached the slide.
              { position: 3, content_asset: { asset_type: 'real_photo', reason_code: 'web_search_relevant_image', source_url: 'https://gulfnews.com/uae/article-1' } },
              { position: 4, content_asset: { asset_type: 'real_photo', reason_code: 'brand_product_photo', source_url: 'brand-kit-assets/ws/kit/dropped.webp', rendered: false } },
              { position: 5, content_asset: { asset_type: 'ai_fallback', source_url: 'brand-kit-assets/ws/kit/other.webp' } },
              { position: 6, content_asset: { asset_type: 'real_photo', source_url: 'agent-chat-attachments/ws/upload.png' } },
            ],
          },
        },
      },
    }
    expect(approvedPreviewFromPiece(piece)?.photos).toEqual([shoe])
    expect(pickPreviewStory([piece])).toMatchObject({ contentOutputId: '649bf434', photos: [shoe] })
    // A layered deck records the same photo on `asset`.
    const layered = { id: 'layered', carousel_copy: { slides: [{ content: { headline: 'Rates hold' } }], render_metadata: { qa_snapshot: { slides: [{ asset: { type: 'real_photo', sourceUrl: `brand-kit-assets/${shoe}` } }] } } } }
    expect(approvedPreviewFromPiece(layered)?.photos).toEqual([shoe])
  })

  it('ENG-1777: previews on the newest piece with a photo, else the newest with words', () => {
    const noPhoto = { id: 'newest', carousel_copy: { slides: [{ content: { headline: 'Cybertruck demo' } }] } }
    const withPhoto = { id: 'older', carousel_copy: { slides: [{ content: { headline: 'Kenya sells a stake' }, image_url: 'ws/real.jpg' }] } }
    expect(pickPreviewStory([noPhoto, withPhoto])).toMatchObject({ contentOutputId: 'older', photos: ['ws/real.jpg'] })
    expect(pickPreviewStory([{ id: 'empty', content: {} }, noPhoto])).toMatchObject({ contentOutputId: 'newest', photos: [] })
    expect(pickPreviewStory([{ id: 'empty', content: {} }])).toBeNull()
    const outside = { id: 'outside', carousel_copy: { slides: [{ content: { headline: 'Rates hold' }, image_url: 'https://news.example/photo.jpg' }] } }
    expect(pickPreviewStory([noPhoto, outside, withPhoto], (photo) => !photo.startsWith('https://'))).toMatchObject({ contentOutputId: 'older' })
    expect(pickPreviewStory([outside], (photo) => !photo.startsWith('https://'))).toMatchObject({ contentOutputId: 'outside', photos: [] })
  })
})

describe('checks on a slide', () => {
  it('flags words that were not in the plan', () => {
    expect(unplannedWords(
      ['Download', 'the', 'A47', 'app', 'now'],
      ['Kenya sells a stake'],
    )).toEqual(['Download', 'the', 'A47', 'app', 'now'])
    expect(unplannedWords(['Kenya', 'sells'], ['Kenya sells a stake'], ['A47'])).toEqual([])
  })

  it('flags a box in the slide counter and two boxes that cover each other', () => {
    const counter = checkPlannedBoxes(
      [{ x: 0.88, y: 0.01, width: 0.08, height: 0.04 }],
      { x: 0.08, y: 0.72, width: 0.14, height: 0.1 },
    )
    expect(counter.safeZone).toBe('flagged')
    const piled = checkPlannedBoxes(
      [
        { x: 0.1, y: 0.2, width: 0.4, height: 0.2 },
        { x: 0.2, y: 0.25, width: 0.4, height: 0.2 },
      ],
      { x: 0.08, y: 0.72, width: 0.14, height: 0.1 },
    )
    expect(piled.overlaps).toBe('flagged')
    const clear = checkPlannedBoxes(
      [{ x: 0.08, y: 0.2, width: 0.4, height: 0.12 }],
      logoBoxFor(null),
    )
    expect(clear.safeZone).toBe('pass')
    expect(clear.overlaps).toBe('pass')
  })
})

describe('the logo sits on top, and the canvas is not cropped', () => {
  it('scales a Seedream-sized paint down to 1080×1350 without cutting the corner', async () => {
    const dot = await sharp({ create: { width: 200, height: 200, channels: 3, background: '#ff0000' } }).png().toBuffer()
    const big = await sharp({ create: { width: 1728, height: 2160, channels: 3, background: '#ffffff' } })
      .composite([{ input: dot, left: 0, top: 0 }])
      .png()
      .toBuffer()
    const fitted = await fitPaintedToCarousel(big)
    const meta = await sharp(fitted).metadata()
    expect(meta.width).toBe(1080)
    expect(meta.height).toBe(1350)
    const corner = await sharp(fitted).extract({ left: 4, top: 4, width: 1, height: 1 }).raw().toBuffer()
    expect(corner[0]).toBeGreaterThan(200)
    expect(corner[1]).toBeLessThan(40)
  })

  it('lays the logo file on the slide and keeps every logo pixel inside the frame', async () => {
    const painted = await sharp({ create: { width: 1080, height: 1350, channels: 3, background: '#112244' } }).png().toBuffer()
    const logo = await sharp({ create: { width: 80, height: 40, channels: 4, background: { r: 255, g: 0, b: 0, alpha: 1 } } }).png().toBuffer()
    const laid = await layLogoOnPaintedSlide({ painted, logo })
    const meta = await sharp(laid.png).metadata()
    expect(meta.width).toBe(1080)
    expect(meta.height).toBe(1350)
    const { data, info } = await sharp(laid.png).raw().toBuffer({ resolveWithObject: true })
    let red = 0
    for (let y = 0; y < info.height; y += 1) {
      for (let x = 0; x < info.width; x += 1) {
        const index = (y * info.width + x) * info.channels
        if (data[index]! > 200 && data[index + 1]! < 80 && data[index + 2]! < 80) {
          red += 1
          expect(x / info.width).toBeGreaterThanOrEqual(laid.box.x - 0.02)
          expect(y / info.height).toBeGreaterThanOrEqual(laid.box.y - 0.02)
          expect(x / info.width).toBeLessThanOrEqual(laid.box.x + laid.box.width + 0.02)
          expect(y / info.height).toBeLessThanOrEqual(laid.box.y + laid.box.height + 0.02)
        }
      }
    }
    expect(red).toBeGreaterThan(20)
  })

  it('turns a colour reference grey without changing its size', async () => {
    const color = await sharp({
      create: { width: 6, height: 8, channels: 3, background: { r: 200, g: 20, b: 20 } },
    }).png().toBuffer()
    const grey = await greyReferencePng(color)
    const meta = await sharp(grey).metadata()
    expect(meta.width).toBe(6)
    expect(meta.height).toBe(8)
    const pixel = await sharp(grey).raw().toBuffer()
    expect(pixel[0]).toBe(pixel[1])
    expect(pixel[1]).toBe(pixel[2])
  })
})

describe('hold, settle, and refund through the existing billing helpers', () => {
  function charge(db: BillingFakeDb, variationId: string, version: number) {
    return {
      workspaceId: 'ws-1',
      actorUserId: 'staff-actor',
      generationId: ROUND,
      variationId,
      letter: 'A',
      version,
      now: NOW,
      costUsd: 0.1,
      costComplete: true,
    }
  }

  it('holds before painting, then settles, and does not paint when the week is full', async () => {
    const open = dbWith(0)
    const paint = vi.fn(async () => 'painted' as const)
    const finished = await runChargedPaint(open as never, charge(open, VARIATION, 1), paint)
    expect(paint).toHaveBeenCalledOnce()
    expect(finished).toMatchObject({ outcome: 'settled' })
    expect(open.rows('brand_style_variations').find((row) => row.id === VARIATION)?.charge_status).toBe('settled')
    expect(open.deducts).toHaveLength(1)
    expect(open.rows('workspace_usage_events')[0]).toMatchObject({ kind: 'media' })

    const full = dbWith(3)
    const blocked = vi.fn(async () => 'painted' as const)
    const refused = await runChargedPaint(full as never, charge(full, VARIATION, 1), blocked)
    expect(blocked).not.toHaveBeenCalled()
    expect(refused).toMatchObject({ ok: false, outcome: 'cap' })
  })

  it('refunds a definite failure once, keeps an unknown hold, and a redo does not count toward the cap', async () => {
    const failed = dbWith(0)
    const thrown = await runChargedPaint(failed as never, charge(failed, VARIATION, 1), async () => {
      throw new Error('the painter refused')
    })
    expect(thrown).toMatchObject({ outcome: 'refunded' })
    expect(failed.rows('brand_style_variations').find((row) => row.id === VARIATION)?.charge_status).toBe('refunded')

    const timed = dbWith(0)
    const timeout = Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' })
    const afterTimeout = await runChargedPaint(timed as never, charge(timed, VARIATION, 1), async () => {
      throw timeout
    })
    expect(afterTimeout).toMatchObject({ outcome: 'indeterminate' })
    expect(timed.refunds).toEqual([])
    expect(timed.rows('brand_style_variations').find((row) => row.id === VARIATION)?.charge_status).toBe('indeterminate')

    const unknown = dbWith(0)
    const kept = await runChargedPaint(unknown as never, charge(unknown, VARIATION, 1), async () => 'unknown')
    expect(kept).toMatchObject({ outcome: 'indeterminate' })
    expect(unknown.refunds).toEqual([])
    expect(unknown.rows('brand_style_variations').find((row) => row.id === VARIATION)?.charge_status).toBe('indeterminate')

    const redo = dbWith(3)
    const again = vi.fn(async () => 'painted' as const)
    const redone = await runChargedPaint(redo as never, charge(redo, REDO, 2), again)
    expect(again).toHaveBeenCalledOnce()
    expect(redone).toMatchObject({ outcome: 'settled' })
  })

  it('splits a shared planning cost across the five sets', () => {
    expect(setSettleCostUsd({ sharedUsd: 0.4, setCount: 5, ownUsd: 0.12 })).toBeCloseTo(0.2)
  })
})

describe('the screen contract', () => {
  it('shows a slide url only after that slide is stored', () => {
    const inputs = {
      version: 1 as const,
      mode: 'make_it_mine' as const,
      kind: 'image_carousel' as const,
      stage: 'painting' as const,
      approved: true,
      source: {},
      reference: { name: 'Example', origin: 'upload', slides: [{ assetId: 'a', path: 'ref/a.png' }] },
      brand: { ...brand, logoPath: null, logoPlacement: null },
      story: { contentOutputId: 'piece', title: APPROVED[0], lines: APPROVED, photos: [] },
      layout: [],
      reading: {
        keep: [{ id: 'keep:1', text: 'Cover: headline.', checked: true }],
        leaveOut: [{ id: 'leave:words:1:0', text: 'Download the A47 app now', why: 'example words', checked: true }],
      },
      quote: { usageCents: 265, minutes: 3, roundsLeftThisWeek: 2 },
      error: null,
    } satisfies StyleGenerationInputs
    const view = styleGenerationView({
      id: ROUND,
      status: 'running',
      inputs,
      variations: [{
        id: VARIATION,
        letter: 'A',
        version: 1,
        spec: { palette: brand.palette },
        preview_paths: [],
        paint_state: {
          status: 'painting',
          name: 'Closest to the example',
          description: 'The example, in brand colours.',
          done: 1,
          total: 4,
          slides: [
            { role: 'cover', label: 'Cover', path: 'set/cover.png', ready: true, checks: null },
            { role: 'middle', label: 'Middle', path: 'set/mid.png', ready: false, checks: null },
          ],
        },
        charge_status: 'held',
        adopted_reference_set_id: null,
      }],
      sign: (path) => `https://signed.example/${path}`,
    })
    expect(view.stage).toBe('painting')
    expect(view.reading?.leaveOut[0]?.text).toBe('Download the A47 app now')
    expect(view.variations[0]).toMatchObject({
      letter: 'A',
      status: 'painting',
      progress: { done: 1, total: 4 },
      chargeStatus: 'held',
    })
    expect(view.variations[0]?.slides[0]?.url).toBe('https://signed.example/set/cover.png')
    expect(view.variations[0]?.slides[1]?.url).toBeNull()
    expect(view.quote).toEqual({ usageCents: 265, minutes: 3, roundsLeftThisWeek: 2 })
  })
})

describe('ENG-1638 painter follow-ups', () => {
  const logoBox = { x: 0.1, y: 0.1, width: 0.2, height: 0.15 }

  it('skips a stored slide, repaints a flagged one, and keeps the hold when a cost is missing', () => {
    expect(slideAlreadyPainted({ ready: true, assetId: 'asset-1' })).toBe(true)
    expect(slideAlreadyPainted({ ready: true, assetId: null })).toBe(false)
    expect(slideAlreadyPainted({ ready: false, assetId: 'asset-1' })).toBe(false)
    const flagged = { words: 'flagged' as const, unplanned: ['TYPIGALLY'], misspelled: ['TYPIGALLY'], missing: [], repeated: [] }
    const passed = { words: 'pass' as const, unplanned: [], misspelled: [], missing: [], repeated: [] }
    expect(wordCheckNeedsRepaint(flagged)).toBe(true)
    expect(wordCheckNeedsRepaint(passed)).toBe(false)
    expect(preferWordCheck(passed, flagged)).toBe(true)
    expect(preferWordCheck(flagged, passed)).toBe(false)
    // An unread redraw has unknown faults: the flagged original and its warning stay.
    expect(preferWordCheck({ ...passed, words: 'unread' }, flagged)).toBe(false)
  })

  it('names the kind of word fault in the repaint note, never the words', () => {
    const hint = wordCheckRepaintHint({ unplanned: ['DOWNLOAD NOW'], misspelled: ['TYPIGALLY'], missing: [], repeated: ['Kenya sells a stake'] })
    expect(hint).toContain('misspelled a word')
    expect(hint).toContain('added words')
    expect(hint).toContain('painted the line twice')
    expect(hint).not.toContain('TYPIGALLY')
    expect(hint).not.toContain('DOWNLOAD NOW')
    expect(hint).not.toContain('Kenya')
  })

  it('needs a figure from every paint; a face scan cannot stand in for one', () => {
    const tally = createStylePaintCostTally('ws')
    const paint = tally.paint()
    const scan = tally.side()
    scan.attribution.onCost?.(0.002)
    expect(tally.painted()).toBe(true)
    expect(tally.complete()).toBe(false)
    paint.attribution.onCost?.(0.09)
    expect(tally.complete()).toBe(true)
    expect(tally.totalUsd()).toBeCloseTo(0.092)

    // A word check that answered must report; one that could not answer is not a gap.
    const check = tally.side()
    check.require()
    expect(tally.complete()).toBe(false)
    check.attribution.onCost?.(0.001)
    expect(tally.complete()).toBe(true)
    tally.side()
    expect(tally.complete()).toBe(true)

    expect(createStylePaintCostTally('ws').painted()).toBe(false)

    // A rung that timed out before the one that answered: its cost is unknown, so not complete.
    const fellBack = createStylePaintCostTally('ws')
    const answered = fellBack.paint()
    answered.attribution.onCost?.(0.08)
    answered.unaccounted()
    expect(fellBack.complete()).toBe(false)
  })

  it('the paint step asks for retries, not a window Workflow DevKit ignores', () => {
    const steps = readFileSync(join(process.cwd(), 'src/lib/brand/style-generation-steps.ts'), 'utf8')
    expect(steps).not.toMatch(/paintSetStep\.maxDuration/)
    expect(steps).toContain('paintSetStep.maxRetries = 2')
  })

  it('treats a slide-0 timeout after the request as unknown, and a store error after slide 0 as failed', () => {
    const timeout = Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' })
    expect(classifyStylePaintFailure(timeout, { sawBytes: false, sentVendor: true })).toBe('unknown')
    expect(classifyStylePaintFailure(timeout, { sawBytes: false, sentVendor: false })).toBe('failed')
    expect(classifyStylePaintFailure(new Error('style generations: could not store a slide'), { sawBytes: true, sentVendor: true })).toBe('failed')
    expect(classifyStylePaintFailure(new Error('the painter refused'), { sawBytes: false, sentVendor: true })).toBe('failed')
  })

  it('keeps the hold when any rung that ran may have painted, even if the last one refused fast', () => {
    const ladder = (rungs: Array<{ model: string; error: string }>, cause?: unknown) => Object.assign(
      new Error(`Image generation failed on every configured provider: ${rungs.map((r) => `${r.model} (${r.error})`).join('; ')}`, cause ? { cause } : undefined),
      { name: 'GraphicLadderExhaustedError', fellBackFrom: rungs },
    )
    const sent = { sawBytes: false, sentVendor: true }
    const fast400 = new Error('Seedream API error 400: bad request')
    expect(classifyStylePaintFailure(ladder([
      { model: 'gpt-image-2.5-flare', error: 'The operation was aborted due to timeout' },
      { model: 'seedream-pro', error: 'Seedream API error 400: bad request' },
    ], fast400), sent)).toBe('unknown')
    expect(classifyStylePaintFailure(ladder([
      { model: 'gpt-image-2.5-flare', error: 'OpenRouter Image API error: 502 bad gateway' },
      { model: 'seedream-pro', error: 'skipped: out of time budget' },
    ]), sent)).toBe('unknown')
    // Every rung that ran answered with a definite 4xx: nothing was painted.
    expect(classifyStylePaintFailure(ladder([
      { model: 'gpt-image-2.5-flare', error: 'OpenRouter Image API error: 400 invalid' },
      { model: 'seedream-pro', error: 'Seedream API error 400: bad request' },
    ], fast400), sent)).toBe('failed')
    // A provider's "not found" is not one of our local sentences.
    expect(classifyStylePaintFailure(ladder([
      { model: 'gpt-image-2.5-flare', error: 'fetch failed' },
      { model: 'seedream-pro', error: 'model not found' },
    ]), sent)).toBe('unknown')
    expect(classifyStylePaintFailure(new Error('The option was not found'), sent)).toBe('failed')
  })

  it('flags a drawn frame or a letter in the logo rectangle, and passes a calm field', async () => {
    const { width, height } = carouselPaintSize()
    const left = Math.floor(logoBox.x * width)
    const top = Math.floor(logoBox.y * height)
    const w = Math.ceil(logoBox.width * width)
    const h = Math.ceil(logoBox.height * height)
    const calm = await sharp({ create: { width, height, channels: 3, background: '#f4f4f4' } }).png().toBuffer()
    expect(await checkLogoArea(calm, logoBox)).toBe('pass')

    const frameSvg = Buffer.from(
      `<svg width="${width}" height="${height}"><rect x="${left}" y="${top}" width="${w}" height="${h}" fill="none" stroke="#111111" stroke-width="4"/></svg>`,
    )
    const framed = await sharp({ create: { width, height, channels: 3, background: '#f4f4f4' } })
      .composite([{ input: await sharp(frameSvg).png().toBuffer() }])
      .png()
      .toBuffer()
    expect(await checkLogoArea(framed, logoBox)).toBe('flagged')

    const letter = await sharp({ create: { width, height, channels: 3, background: '#f4f4f4' } })
      .composite([{
        input: await sharp({ create: { width: 28, height: 40, channels: 3, background: '#111111' } }).png().toBuffer(),
        left: left + Math.round(w / 3),
        top: top + Math.round(h / 3),
      }])
      .png()
      .toBuffer()
    expect(await checkLogoArea(letter, logoBox)).toBe('flagged')
  })
})
