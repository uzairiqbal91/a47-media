import { describe, expect, it } from 'vitest'

import {
  REEL_LAYOUTS,
  REEL_WIDE_LAYOUTS,
  checkReelLook,
  checkReelPage,
  compileReelLook,
  defaultRecipe,
  describeLayouts,
  learnedLook,
  layoutOfPage,
  readableOn,
  reelLookRecipeSchema,
  type ReelLookRecipe,
} from '../reel-style-looks'
import { videoKitSchema } from '@/lib/clip-reel/video-kit'
import { videoPreset } from '@/lib/clip-reel/video-kit-presets'

const BRANDS = [
  { accent: '#d7141a', ground: '#ffffff', ink: '#111111' },
  { accent: '#00b889', ground: '#0b0b0b', ink: '#f5f5f5' },
  // A pale accent on a pale page: the words must still read.
  { accent: '#ffe14d', ground: '#fff8dc', ink: '#fff3b0' },
]

describe('compileReelLook', () => {
  it('every layout, wide layout, logo corner and name choice stays inside the safe area and clear of itself', () => {
    const base = defaultRecipe('B', 'framed')
    for (const layout of REEL_LAYOUTS) {
      for (const wideLayout of REEL_WIDE_LAYOUTS) {
        for (const corner of ['left', 'right', 'center'] as const) {
          for (const brandName of [true, false]) {
            for (const card of ['none', 'solid'] as const) {
              const recipe: ReelLookRecipe = { ...base, layout, wideLayout, logo: { corner, shape: 'tile', brandName }, headline: { ...base.headline, card } }
              const kit = compileReelLook(recipe, BRANDS[0])
              const checks = checkReelLook(kit)
              expect(checks.notes, `${layout}/${wideLayout}/${corner}/${brandName}/${card}`).toEqual([])
              expect(checks.safeZone).toBe('pass')
              expect(checks.overlaps).toBe('pass')
              expect(kit.pages.reel_wide).toBeDefined()
            }
          }
        }
      }
    }
  })

  it('the fallback looks B–E are valid kits that pass the checks in every brand', () => {
    for (const brand of BRANDS) {
      for (const letter of ['B', 'C', 'D', 'E'] as const) {
        const kit = compileReelLook(defaultRecipe(letter, 'full'), brand)
        expect(videoKitSchema.safeParse(kit).success).toBe(true)
        expect(checkReelLook(kit).notes).toEqual([])
      }
    }
  })

  it('a wide page shows the clip whole at 16:9, full width', () => {
    const kit = compileReelLook(defaultRecipe('C', 'split'), BRANDS[0])
    const media = kit.pages.reel_wide!.media!.box
    expect(media.width).toBe(1)
    expect((media.width * 1080) / (media.height * 1920)).toBeCloseTo(16 / 9, 1)
  })

  it('headline words that would not read on their ground turn black or white', () => {
    const pale = BRANDS[2]
    expect(readableOn('ink', 'ground', pale)).toBe('#000000')
    expect(readableOn('ink', 'ground', BRANDS[0])).toBe('ink')
    const kit = compileReelLook({ ...defaultRecipe('D', 'framed'), page: 'ground', headline: { ...defaultRecipe('D', 'framed').headline, colour: 'ink' } }, pale)
    expect(kit.pages.reel!.texts.find((t) => t.content === 'headline')!.colour).toBe('#000000')
  })

  it('the schema refuses a recipe outside the named choices', () => {
    expect(reelLookRecipeSchema.safeParse({ ...defaultRecipe('B', 'full'), layout: 'diagonal' }).success).toBe(false)
  })
})

describe('learnedLook (look A)', () => {
  it('keeps the learned page, moves its words inside the safe area, and adds a wide page', () => {
    const learned = videoPreset('a47_reel')
    // Words where Instagram draws its buttons and caption.
    const page = learned.pages.reel!
    const outside = { ...learned, pages: { reel: { ...page, texts: page.texts.map((t) => ({ ...t, box: { ...t.box, y: 0.8, height: 0.15 } })) } } }
    const kit = learnedLook(videoKitSchema.parse(outside))
    expect(checkReelPage(kit.pages.reel!, 'Tall clips').safeZone).toBe(true)
    expect(kit.pages.reel!.still).toBeUndefined()
    expect(kit.pages.reel_wide).toBeDefined()
    expect(checkReelPage(kit.pages.reel_wide!, 'Wide clips').notes).toEqual([])
    // The wide page keeps the learned headline's type.
    const headline = (p: typeof kit.pages.reel) => p!.texts.find((t) => t.content === 'headline')!
    expect(headline(kit.pages.reel_wide).family).toBe(headline(kit.pages.reel).family)
  })

  it('names the layout a learned page is closest to', () => {
    expect(layoutOfPage(compileReelLook({ ...defaultRecipe('B', 'full'), layout: 'full' }, BRANDS[0]).pages.reel!)).toBe('full')
    expect(layoutOfPage(compileReelLook({ ...defaultRecipe('B', 'full'), layout: 'framed' }, BRANDS[0]).pages.reel!)).toBe('framed')
    expect(layoutOfPage(compileReelLook({ ...defaultRecipe('B', 'full'), layout: 'split' }, BRANDS[0]).pages.reel!)).toBe('split')
  })
})

describe('checkReelPage', () => {
  it('flags words on top of each other and words on a framed clip', () => {
    const kit = compileReelLook(defaultRecipe('D', 'framed'), BRANDS[0])
    const page = kit.pages.reel!
    const headline = page.texts.find((t) => t.content === 'headline')!
    const onClip = { ...page, texts: [...page.texts, { ...headline, content: 'kicker' as const, box: { ...page.media!.box, height: 0.05 } }] }
    const checked = checkReelPage(onClip, 'Tall clips')
    expect(checked.overlaps).toBe(false)
    expect(checked.notes.join(' ')).toMatch(/small line sits on the clip/)
  })

  it('describes both layouts in a line each', () => {
    const lines = describeLayouts(compileReelLook({ ...defaultRecipe('B', 'full'), wideLayout: 'headline_below' }, BRANDS[0]))
    expect(lines.wide).toMatch(/below/)
    expect(lines.tall).toBeTruthy()
  })
})

describe('look A from words under the clip (staging, 27 Oct: Gulf News)', () => {
  // The look learned on staging: the clip on the top 78%, a small headline on a pale band below it.
  const gulf = videoKitSchema.parse({
    version: 1,
    format: 'reel',
    pages: { reel: {
      background: { kind: 'solid', colours: ['#92a7ae'] },
      media: { box: { x: 0, y: 0, width: 1, height: 0.779 }, radiusPx: 0 },
      logo: { box: { x: 0.724, y: 0.065, width: 0.191, height: 0.191 }, shape: 'none' },
      texts: [{ content: 'headline', box: { x: 0.158, y: 0.826, width: 0.684, height: 0.0742 }, sizePx: 38, colour: '#141414', maxLines: 3 }],
    } },
  })

  it('keeps the words under the clip, inside the safe area, readable, with the clip ending above them', () => {
    const kit = learnedLook(gulf)
    const page = kit.pages.reel!
    const headline = page.texts[0]
    expect(headline.sizePx).toBeGreaterThanOrEqual(52)
    expect(headline.box.width).toBeCloseTo(950 / 1080, 2)
    expect(page.media!.box.y).toBe(0)
    expect(page.media!.box.y + page.media!.box.height).toBeLessThan(headline.box.y)
    expect(checkReelLook(kit)).toMatchObject({ safeZone: 'pass', overlaps: 'pass' })
  })
})
