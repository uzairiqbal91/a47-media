import { describe, expect, it } from 'vitest'
import {
  coerceProductSize,
  parseProductSizeText,
  productSizeFromOptions,
  productSizeLine,
  withProductSizeOptions,
} from '@/lib/studio/product-size'

describe('parseProductSizeText', () => {
  it('reads labelled letters before the numbers (Sports Direct goal 840025)', () => {
    const text = 'Specifications: Size: Small; Dimensions: W90 x D48 x H70 cm Tube Diameter & Thickness: 38 x 0.8mm Includes 1 steel goal'
    expect(parseProductSizeText(text)).toEqual({ heightCm: 70, widthCm: 90, depthCm: 48, source: 'text' })
  })

  it('reads inches with the label after the unit and calls length the depth (UA 1384462)', () => {
    expect(parseProductSizeText('Dimensions: 18.3 in H x 11.4 in W x 6.9 in L')).toEqual({
      heightCm: 46.5,
      widthCm: 29,
      depthCm: 17.5,
      source: 'text',
    })
  })

  it('reads inch marks', () => {
    expect(parseProductSizeText('Size: H 18.3" x W 11.4" x L 6.9"')).toEqual({
      heightCm: 46.5,
      widthCm: 29,
      depthCm: 17.5,
      source: 'text',
    })
  })

  it('follows an order header after an unlabelled run', () => {
    expect(parseProductSizeText('Dimensions: 46 x 28.5 x 15 cm (H x W x D)')).toEqual({
      heightCm: 46,
      widthCm: 28.5,
      depthCm: 15,
      source: 'text',
    })
  })

  it('reads separate labelled fields and millimetres', () => {
    expect(parseProductSizeText('Height: 73 mm. Width: 44 mm. Depth: 45 mm.')).toEqual({
      heightCm: 7.3,
      widthCm: 4.4,
      depthCm: 4.5,
      source: 'text',
    })
  })

  it('reads Malay labels', () => {
    expect(parseProductSizeText('Tinggi: 7.3 cm, Lebar: 4.4 cm')).toEqual({
      heightCm: 7.3,
      widthCm: 4.4,
      depthCm: null,
      source: 'text',
    })
  })

  it('skips an unlabelled run with no order header rather than guess the height', () => {
    expect(parseProductSizeText('Dimensions: 90 x 48 x 70 cm')).toBeNull()
  })

  it('does not read a word ending in a label letter as a label', () => {
    expect(parseProductSizeText('Steel 38 x 0.8mm tube')).toBeNull()
  })

  it('returns null for a page with no size', () => {
    expect(parseProductSizeText('A 30ml cube perfume bottle with a black spray. RM 12.90. In stock: 120')).toBeNull()
  })
})

describe('product size on the block options', () => {
  it('writes the known numbers and the source, and drops an old size', () => {
    const options = withProductSizeOptions(
      { aspect: '1:1', heightCm: 99, depthCm: 99, sizeSource: 'text' },
      { heightCm: 7.3, widthCm: 4.4, depthCm: null, source: 'photo' },
    )
    expect(options).toEqual({ aspect: '1:1', heightCm: 7.3, widthCm: 4.4, sizeSource: 'photo' })
    expect(productSizeFromOptions(options)).toEqual({ heightCm: 7.3, widthCm: 4.4, depthCm: null, source: 'photo' })
  })

  it('clears the size when there is none', () => {
    expect(withProductSizeOptions({ heightCm: 5, sizeSource: 'user', aspect: '1:1' }, null)).toEqual({ aspect: '1:1' })
    expect(productSizeFromOptions({ aspect: '1:1' })).toBeNull()
  })
})

describe('productSizeLine (ENG-1194)', () => {
  it('names the reference image and its real size', () => {
    expect(productSizeLine(2, { heightCm: 7.3, widthCm: 4.4, depthCm: 4.5, source: 'photo' })).toBe(
      '@Image 2 (the product) is 7.3 cm tall, 4.4 cm wide and 4.5 cm deep in real life. Keep it exactly that size next to the person; do not enlarge or shrink it.',
    )
  })

  it('writes only the numbers it has', () => {
    expect(productSizeLine(1, { heightCm: 46.5, widthCm: null, depthCm: null, source: 'user' })).toBe(
      '@Image 1 (the product) is 46.5 cm tall in real life. Keep it exactly that size next to the person; do not enlarge or shrink it.',
    )
    expect(productSizeLine(1, { heightCm: null, widthCm: null, depthCm: null, source: 'user' })).toBeNull()
  })
})

describe('coerceProductSize', () => {
  it('keeps in-range numbers and number strings', () => {
    expect(coerceProductSize({ heightCm: '7.3', widthCm: 4.4, depthCm: 4.5 }, 'photo')).toEqual({
      heightCm: 7.3,
      widthCm: 4.4,
      depthCm: 4.5,
      source: 'photo',
    })
  })

  it('drops out-of-range values and returns null when nothing is left', () => {
    expect(coerceProductSize({ heightCm: 0, widthCm: 9000 }, 'photo')).toBeNull()
    expect(coerceProductSize('7 cm', 'photo')).toBeNull()
  })
})
