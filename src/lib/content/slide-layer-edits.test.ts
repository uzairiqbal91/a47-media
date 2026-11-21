// @vitest-environment node
/**
 * ENG-2237 — which split layers staff may change on a painted slide, and which edits a save accepts.
 */
import { describe, expect, it } from 'vitest'

import {
  checkSlideLayerEdits,
  classifySlideLayers,
  readSlideLayerEditRecord,
  slideLayerEditSchema,
  type SplitLayerDescriptor,
} from './slide-layer-edits'

const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`

// The Nvidia staging slide (Design 3, slide 2): the split lifted the photo's own NVIDIA sign as a "logo".
const designThreeSlide: SplitLayerDescriptor[] = [
  { id: id(0), kind: 'base', zIndex: 0, name: null, description: null, boxPermille: null },
  { id: id(1), kind: 'layer', zIndex: 1, name: 'Base background image', description: 'Extract the photo of the NVIDIA sign', boxPermille: [0, 96, 1000, 499] },
  { id: id(2), kind: 'layer', zIndex: 2, name: 'Small label text block', description: null, boxPermille: [405, 879, 594, 898] },
  { id: id(3), kind: 'layer', zIndex: 3, name: 'Body text block', description: null, boxPermille: [130, 736, 869, 833] },
  { id: id(4), kind: 'layer', zIndex: 4, name: 'Headline text block', description: null, boxPermille: [58, 605, 947, 699] },
  { id: id(5), kind: 'layer', zIndex: 5, name: 'NVIDIA logo', description: 'The NVIDIA sign on the wall', boxPermille: [189, 101, 904, 305] },
  { id: id(6), kind: 'layer', zIndex: 6, name: 'A47 news ai logo', description: 'Top right logo', boxPermille: [835, 42, 960, 118] },
]
const stampedLogo = { x: 0.84, y: 0.045, width: 0.11, height: 0.07 }

describe('classifySlideLayers', () => {
  it('lets the lettering and our own logo move; the photo and the logo in the photo stay locked', () => {
    const roles = Object.fromEntries(classifySlideLayers(designThreeSlide, stampedLogo).map((layer) => [layer.name, layer.role]))
    expect(roles).toEqual({
      'Layer 0': 'base',
      'Base background image': 'locked',
      'Small label text block': 'text',
      'Body text block': 'text',
      'Headline text block': 'text',
      'NVIDIA logo': 'locked',
      'A47 news ai logo': 'logo',
    })
  })

  it('locks decorations whose descriptions mention the words beside them (staging, 21 Nov)', () => {
    const layers: SplitLayerDescriptor[] = [
      { id: id(1), kind: 'layer', zIndex: 1, name: 'Pink-purple donut chart decoration', description: 'Only extract the donut chart behind the headline text', boxPermille: [0, 600, 400, 900] },
      { id: id(2), kind: 'layer', zIndex: 2, name: 'Headline divider line', description: 'The thin line under the headline text', boxPermille: [100, 700, 500, 705] },
      { id: id(3), kind: 'layer', zIndex: 3, name: 'Orange headline text block', description: null, boxPermille: [100, 600, 900, 690] },
    ]
    expect(classifySlideLayers(layers, null).map((layer) => layer.role)).toEqual(['locked', 'locked', 'text'])
  })

  it('judges an unnamed layer by its description on both sides: a photo described with "text" stays locked', () => {
    const layers: SplitLayerDescriptor[] = [
      { id: id(1), kind: 'layer', zIndex: 1, name: null, description: 'Background photo with headline text overlay', boxPermille: [0, 0, 1000, 400] },
      { id: id(2), kind: 'layer', zIndex: 2, name: '', description: 'Body text block', boxPermille: [100, 600, 900, 700] },
    ]
    expect(classifySlideLayers(layers, null).map((layer) => layer.role)).toEqual(['locked', 'text'])
  })

  it('accepts a thin caption\'s own box', () => {
    expect(slideLayerEditSchema.safeParse({ layerId: id(4), box: { x: 0.1, y: 0.9, width: 0.3, height: 0.008 } }).success).toBe(true)
  })

  it('locks every logo when the slide has no stamped logo', () => {
    const logo = classifySlideLayers(designThreeSlide, null).find((layer) => layer.name === 'A47 news ai logo')
    expect(logo?.role).toBe('locked')
  })

  it('reads the split boxes as fractions of the slide', () => {
    const headline = classifySlideLayers(designThreeSlide, stampedLogo).find((layer) => layer.name === 'Headline text block')
    expect(headline?.box.x).toBeCloseTo(0.058)
    expect(headline?.box.width).toBeCloseTo(0.889)
  })
})

describe('checkSlideLayerEdits', () => {
  const layers = classifySlideLayers(designThreeSlide, stampedLogo)
  const headline = layers.find((layer) => layer.name === 'Headline text block')!
  const edit = (overrides: Record<string, unknown>) => slideLayerEditSchema.parse({ layerId: headline.id, box: headline.box, ...overrides })

  it('keeps only the edits that change something', () => {
    const checked = checkSlideLayerEdits([edit({}), edit({ layerId: id(3), box: layers[3].box, shadow: true })], layers)
    expect(checked).toEqual({ ok: true, changed: [expect.objectContaining({ layerId: id(3), shadow: true })] })
  })

  it('refuses a locked layer, a repeated layer, and hiding anything but the logo', () => {
    expect(checkSlideLayerEdits([edit({ layerId: id(5), box: layers[5].box, shadow: true })], layers).ok).toBe(false)
    expect(checkSlideLayerEdits([edit({ shadow: true }), edit({ tone: 'brighter' })], layers).ok).toBe(false)
    expect(checkSlideLayerEdits([edit({ hidden: true })], layers).ok).toBe(false)
    expect(checkSlideLayerEdits([edit({ layerId: id(6), box: layers[6].box, hidden: true })], layers).ok).toBe(true)
  })

  it('refuses a box that leaves the slide', () => {
    expect(slideLayerEditSchema.safeParse({ layerId: id(4), box: { x: 0.5, y: 0.2, width: 0.6, height: 0.1 } }).success).toBe(false)
  })
})

describe('readSlideLayerEditRecord', () => {
  const metadata = {
    slide_layer_edits: {
      2: { original_url: 'https://x/painted.png', decomposition_id: id(9), result_url: 'https://x/edited.png', edits: [], saved_at: '2026-11-21T00:00:00Z' },
    },
  }

  it('reopens from the painted original while the slide still shows the saved edit', () => {
    expect(readSlideLayerEditRecord(metadata, 2, 'https://x/edited.png')?.original_url).toBe('https://x/painted.png')
  })

  it('forgets the record once the slide shows another picture', () => {
    expect(readSlideLayerEditRecord(metadata, 2, 'https://x/repainted.png')).toBeNull()
    expect(readSlideLayerEditRecord(metadata, 1, 'https://x/edited.png')).toBeNull()
  })
})
