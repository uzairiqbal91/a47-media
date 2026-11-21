// @vitest-environment node
/**
 * ENG-2237 — an on-slide edit redraws only the layers someone changed; every other pixel of the painted slide is kept.
 */
import sharp from 'sharp'
import { describe, expect, it } from 'vitest'

import { composeSlideLayerEdits } from './compose-slide-layer-edits'
import { slideLayerEditSchema, type SlideBox } from './slide-layer-edits'

const canvas = { width: 200, height: 250 }
const LAYER = '00000000-0000-4000-8000-000000000001'
const LOGO = '00000000-0000-4000-8000-000000000002'

async function solid(width: number, height: number, rgba: [number, number, number, number]): Promise<Buffer> {
  return sharp({ create: { width, height, channels: 4, background: { r: rgba[0], g: rgba[1], b: rgba[2], alpha: rgba[3] } } }).png().toBuffer()
}

/** A painted slide: grey picture (the base under the words) with a white word block and a red logo painted on it. */
async function fixture() {
  const base = await solid(canvas.width, canvas.height, [40, 60, 80, 1])
  const words = await solid(100, 20, [255, 255, 255, 1])
  const logo = await solid(30, 20, [200, 0, 0, 1])
  const wordsBox: SlideBox = { x: 0.25, y: 0.6, width: 0.5, height: 0.08 }
  const logoBox: SlideBox = { x: 0.8, y: 0.04, width: 0.15, height: 0.08 }
  const original = await sharp(base).composite([
    { input: words, left: 50, top: 150 },
    { input: logo, left: 160, top: 10 },
  ]).png().toBuffer()
  const layers = new Map([
    [LAYER, { png: words, box: wordsBox, zIndex: 1 }],
    [LOGO, { png: logo, box: logoBox, zIndex: 2 }],
  ])
  return { base, original, layers, wordsBox, logoBox }
}

async function pixels(png: Buffer) {
  const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  return { at: (x: number, y: number) => Array.from(data.subarray((y * info.width + x) * 4, (y * info.width + x) * 4 + 4)), data, info }
}

describe('composeSlideLayerEdits', () => {
  it('moves the words: the old place shows the picture under them, the new place shows the words', async () => {
    const { base, original, layers, wordsBox } = await fixture()
    const edit = slideLayerEditSchema.parse({ layerId: LAYER, box: { ...wordsBox, y: 0.2 } })
    const out = await pixels(await composeSlideLayerEdits({ original, base, layers, edits: [edit], canvas }))
    expect(out.at(100, 160)).toEqual([40, 60, 80, 255])
    expect(out.at(100, 60)).toEqual([255, 255, 255, 255])
  })

  it('keeps a part that overlapped the moved one: it is drawn back over the filled place', async () => {
    const { base, original, layers, wordsBox } = await fixture()
    // A green label painted half over the word block's left end.
    const label = await solid(20, 10, [0, 200, 0, 1])
    const labelBox: SlideBox = { x: 0.2, y: 0.62, width: 0.1, height: 0.04 }
    const painted = await sharp(original).composite([{ input: label, left: 40, top: 155 }]).png().toBuffer()
    const withLabel = new Map(layers)
    withLabel.set('00000000-0000-4000-8000-000000000009', { png: label, box: labelBox, zIndex: 3 })
    const edit = slideLayerEditSchema.parse({ layerId: LAYER, box: { ...wordsBox, y: 0.2 } })
    const out = await pixels(await composeSlideLayerEdits({ original: painted, base, layers: withLabel, edits: [edit], canvas }))
    expect(out.at(55, 160)).toEqual([0, 200, 0, 255])
    expect(out.at(100, 160)).toEqual([40, 60, 80, 255])
  })

  it('keeps every pixel outside the changed areas exactly as painted', async () => {
    const { base, original, layers, wordsBox } = await fixture()
    const edit = slideLayerEditSchema.parse({ layerId: LAYER, box: { ...wordsBox, y: 0.2 } })
    const out = await pixels(await composeSlideLayerEdits({ original, base, layers, edits: [edit], canvas }))
    const before = await pixels(original)
    // The logo corner and the bottom strip were not touched.
    for (const [x, y] of [[170, 20], [10, 240], [190, 245], [5, 5]]) expect(out.at(x, y)).toEqual(before.at(x, y))
  })

  it('recolours the words through their own shape and darkens them by the shared factor', async () => {
    const { base, original, layers, wordsBox } = await fixture()
    const black = slideLayerEditSchema.parse({ layerId: LAYER, box: wordsBox, color: '#000000' })
    expect((await pixels(await composeSlideLayerEdits({ original, base, layers, edits: [black], canvas }))).at(100, 160)).toEqual([0, 0, 0, 255])
    const darker = slideLayerEditSchema.parse({ layerId: LAYER, box: wordsBox, tone: 'darker' })
    const [r] = (await pixels(await composeSlideLayerEdits({ original, base, layers, edits: [darker], canvas }))).at(100, 160)
    expect(r).toBeGreaterThanOrEqual(177)
    expect(r).toBeLessThanOrEqual(179)
  })

  it('draws a dark backing around the words and a shadow under them', async () => {
    const { base, original, layers, wordsBox } = await fixture()
    const edit = slideLayerEditSchema.parse({ layerId: LAYER, box: wordsBox, backing: 'dark', shadow: true })
    const out = await pixels(await composeSlideLayerEdits({ original, base, layers, edits: [edit], canvas }))
    // Just outside the words, inside the backing's padding: darker than the picture.
    const [r, g, b] = out.at(48, 152)
    expect(r + g + b).toBeLessThan(40 + 60 + 80)
    expect(out.at(100, 160)).toEqual([255, 255, 255, 255])
  })

  it('hides the logo by showing the picture under it, and changes nothing with no edits', async () => {
    const { base, original, layers, logoBox } = await fixture()
    const hide = slideLayerEditSchema.parse({ layerId: LOGO, box: logoBox, hidden: true })
    expect((await pixels(await composeSlideLayerEdits({ original, base, layers, edits: [hide], canvas }))).at(170, 20)).toEqual([40, 60, 80, 255])
    const untouched = await composeSlideLayerEdits({ original, base, layers, edits: [], canvas })
    expect(Buffer.compare((await pixels(untouched)).data, (await pixels(original)).data)).toBe(0)
  })

  it('scales a base painted at another size to the slide', async () => {
    const { original, layers, logoBox } = await fixture()
    const bigBase = await solid(400, 500, [40, 60, 80, 1])
    const hide = slideLayerEditSchema.parse({ layerId: LOGO, box: logoBox, hidden: true })
    const out = await composeSlideLayerEdits({ original, base: bigBase, layers, edits: [hide], canvas })
    expect((await sharp(out).metadata()).width).toBe(200)
  })
})
