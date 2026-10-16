import { describe, expect, it } from 'vitest'
import type { ProductSize } from '@/lib/studio/product-size'
import {
  buildScaleChartPrompt,
  characterLockReferenceLine,
  pickScaleChartPose,
  resolveScaleChartSpec,
  scaleChartLandmark,
  scaleChartReferenceLine,
  type ScaleChartSpec,
} from './scale-chart'

const size = (heightCm: number | null, widthCm: number | null, depthCm: number | null): ProductSize => ({
  heightCm,
  widthCm,
  depthCm,
  source: 'text',
})

// The three ENG-1165 test products (2026-10-09).
const GOAL = { name: 'Sondico Ultimate Steel Football Goal', size: size(70, 90, 48) }
const BOTTLE = { name: '30 ml perfume bottle', size: size(7.3, 4.4, 4.5) }
const BACKPACK = { name: 'UA Triumph Campus Backpack', size: size(46.5, 29, 17.5) }

const spec = (product: { name: string; size: ProductSize }, pose = pickScaleChartPose(product.name, product.size)): ScaleChartSpec => ({
  productName: product.name,
  size: product.size,
  pose,
  personHeightCm: 175,
})

describe('pickScaleChartPose', () => {
  it('picks the pose the ENG-1165 tests found works', () => {
    expect(pickScaleChartPose(GOAL.name, GOAL.size)).toBe('floor')
    expect(pickScaleChartPose(BOTTLE.name, BOTTLE.size)).toBe('held')
    expect(pickScaleChartPose(BACKPACK.name, BACKPACK.size)).toBe('worn')
  })

  it('wears clothing and hats whatever their size', () => {
    expect(pickScaleChartPose('Rain jacket', size(70, 55, 3))).toBe('worn')
    expect(pickScaleChartPose('Bucket hat', size(9, 30, 30))).toBe('worn')
  })

  it('stands big things on the floor, and holds everything else', () => {
    expect(pickScaleChartPose('Office chair', size(110, 60, 60))).toBe('floor')
    expect(pickScaleChartPose('Phone', size(14.7, 7.1, 0.8))).toBe('held')
    expect(pickScaleChartPose('Desk lamp', size(30, 12, 12))).toBe('held')
    expect(pickScaleChartPose('Mystery item', null)).toBe('held')
  })

  it('uses width when the page gave no height', () => {
    expect(pickScaleChartPose('Rug', size(null, 160, 230))).toBe('floor')
  })
})

describe('buildScaleChartPrompt', () => {
  it('writes the goal as a full-body side-by-side chart tied to the thighs', () => {
    const prompt = buildScaleChartPrompt(spec(GOAL))
    expect(prompt).toContain('Size comparison photo.')
    expect(prompt).toContain('both standing on one shared floor line')
    expect(prompt).toContain('the person is 175 cm tall')
    expect(prompt).toContain('70 cm tall, 90 cm wide and 48 cm deep')
    expect(prompt).toContain("its top is at 40% of the person's height, level with the middle of their thighs")
    expect(prompt).toContain('about half as wide as the person is tall')
    expect(prompt).toContain('do not stretch it')
  })

  it('writes the bottle as a close-up held next to the ear', () => {
    const prompt = buildScaleChartPrompt(spec(BOTTLE))
    expect(prompt).toContain('Close-up portrait, head and shoulders')
    expect(prompt).toContain('7.3 cm tall, 4.4 cm wide and 4.5 cm deep')
    expect(prompt).toContain('right next to their ear')
    expect(prompt).toContain('only slightly taller than their ear')
    expect(prompt).toContain('about 1.7 times as tall as it is wide; do not stretch it')
  })

  it('only calls a held product small, and pinched, when it is under 15 cm', () => {
    const shampoo = buildScaleChartPrompt(spec({ name: 'shampoo bottle', size: size(21.5, 7.5, 5) }, 'held')) ?? ''
    expect(shampoo).toContain('The shampoo bottle is 21.5 cm tall, 7.5 cm wide and 5 cm deep.')
    expect(shampoo).toContain('fingers wrapped around it')
    expect(shampoo).toContain('taller than their face')
    expect(shampoo).not.toMatch(/small|pinched|fingers look large/)
    expect(buildScaleChartPrompt(spec(BOTTLE))).toContain('pinched between thumb and index finger')
  })

  it('writes the backpack worn, top at the shoulders', () => {
    const prompt = buildScaleChartPrompt(spec(BACKPACK))
    expect(prompt).toContain('Three-quarter back view photo, full body')
    expect(prompt).toContain('wearing the UA Triumph Campus Backpack')
    expect(prompt).toContain('46.5 cm tall, 29 cm wide and 17.5 cm deep')
    expect(prompt).toContain("about 27% of the person's height")
    expect(prompt).toContain('its top level with their shoulders and its bottom just above their hips')
    expect(prompt).toContain('do not enlarge it')
  })

  it('puts the person in image 1 and the product in image 2', () => {
    const prompt = buildScaleChartPrompt(spec(GOAL)) ?? ''
    expect(prompt).toContain('the person from image 1')
    expect(prompt).toContain('the Sondico Ultimate Steel Football Goal from image 2')
  })

  it('never asks for a ruler or tick marks, in any pose', () => {
    for (const product of [GOAL, BOTTLE, BACKPACK]) {
      for (const pose of ['floor', 'worn', 'held'] as const) {
        const prompt = buildScaleChartPrompt(spec(product, pose)) ?? ''
        expect(prompt).not.toMatch(/ruler|tick|scale bar|measuring tape|dimension line/i)
        expect(prompt).toContain('No text, no labels')
      }
    }
  })

  it('does not stretch a squat cube', () => {
    expect(buildScaleChartPrompt(spec({ name: 'cube bottle', size: size(4.4, 4.4, 4.4) }))).toContain(
      'about as tall as it is wide; do not stretch it taller',
    )
  })

  it('returns null without any size', () => {
    expect(buildScaleChartPrompt(spec({ name: 'thing', size: size(null, null, null) }, 'held'))).toBeNull()
  })

  it('uses the person height the user set', () => {
    expect(buildScaleChartPrompt({ ...spec(GOAL), personHeightCm: 160 })).toContain(
      "the person is 160 cm tall. The Sondico Ultimate Steel Football Goal is 70 cm tall, 90 cm wide and 48 cm deep, so its top is at 44% of the person's height",
    )
  })
})

describe('scaleChartLandmark', () => {
  it('ties each test product to a body landmark', () => {
    expect(scaleChartLandmark(spec(GOAL))).toBe('its top level with the middle of their thighs')
    expect(scaleChartLandmark(spec(BOTTLE))).toBe('only slightly taller than their ear')
    expect(scaleChartLandmark(spec(BACKPACK))).toBe('its top level with their shoulders and its bottom just above their hips')
  })

  it('has no landmark for a worn item that is not carried', () => {
    expect(scaleChartLandmark(spec({ name: 'Rain jacket', size: size(70, 55, 3) }))).toBeNull()
  })
})

describe('resolveScaleChartSpec', () => {
  const productOptions = { heightCm: 46.5, widthCm: 29, depthCm: 17.5, sizeSource: 'text' }

  it('takes the size from the wired product block when the chart has none', () => {
    const resolved = resolveScaleChartSpec({ productName: 'backpack' }, productOptions)
    expect(resolved).toEqual({
      productName: 'backpack',
      size: { heightCm: 46.5, widthCm: 29, depthCm: 17.5, source: 'text' },
      pose: 'worn',
      personHeightCm: 175,
    })
  })

  it('lets the chart override the size, pose and person height', () => {
    const resolved = resolveScaleChartSpec(
      { productName: 'backpack', heightCm: 50, sizeSource: 'user', pose: 'floor', personHeightCm: 182 },
      productOptions,
    )
    expect(resolved?.size).toEqual({ heightCm: 50, widthCm: null, depthCm: null, source: 'user' })
    expect(resolved?.pose).toBe('floor')
    expect(resolved?.personHeightCm).toBe(182)
  })

  it('ignores an unknown pose and re-picks', () => {
    expect(resolveScaleChartSpec({ productName: 'bottle', pose: 'sideways' }, { heightCm: 7.3 })?.pose).toBe('held')
  })

  it('is null without a size anywhere', () => {
    expect(resolveScaleChartSpec({ productName: 'bottle' }, {})).toBeNull()
  })
})

describe('reference lines', () => {
  it('describes a Scale chart from its own saved settings', () => {
    expect(
      scaleChartReferenceLine(2, { productName: 'backpack', heightCm: 46.5, widthCm: 29, depthCm: 17.5, pose: 'worn' }),
    ).toBe(
      '@Image 2 is the size reference: the backpack is 46.5 cm tall, its top level with their shoulders and its bottom just above their hips. Keep it exactly this size; do not enlarge it.',
    )
    expect(scaleChartReferenceLine(1, { productName: 'perfume bottle', heightCm: 7.3, pose: 'held' })).toBe(
      '@Image 1 is the size reference: the perfume bottle is 7.3 cm tall, only slightly taller than their ear. Keep it exactly this size; do not enlarge it.',
    )
  })

  it('has no line for a chart with no size saved', () => {
    expect(scaleChartReferenceLine(1, { productName: 'backpack' })).toBeNull()
  })

  it('describes a Character lock sheet', () => {
    expect(characterLockReferenceLine(1)).toBe(
      "@Image 1 is the character sheet: keep this character's face, body, colours and outfit the same.",
    )
  })
})
