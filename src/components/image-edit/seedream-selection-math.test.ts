import { describe, expect, it } from 'vitest'

import {
  containedImageRect,
  normalizeBox,
  normalizePoint,
  pointInsideRect,
} from './seedream-selection-math'

describe('Seedream selection math', () => {
  it('fits an image without counting object-contain letterboxing', () => {
    expect(containedImageRect({
      viewportWidth: 1000,
      viewportHeight: 1000,
      imageWidth: 1600,
      imageHeight: 900,
    })).toEqual({ left: 0, top: 218.75, width: 1000, height: 562.5 })
  })

  it('accounts for zoom and pan before normalizing a point', () => {
    const rect = containedImageRect({
      viewportWidth: 1000,
      viewportHeight: 800,
      imageWidth: 1000,
      imageHeight: 800,
      zoom: 2,
      pan: { x: 100, y: -50 },
    })
    expect(normalizePoint({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }, rect))
      .toEqual({ x: 500, y: 500 })
  })

  it('uses the documented 0-999 boundaries', () => {
    const rect = { left: 10, top: 20, width: 200, height: 100 }
    expect(normalizePoint({ x: 10, y: 20 }, rect)).toEqual({ x: 0, y: 0 })
    expect(normalizePoint({ x: 210, y: 120 }, rect)).toEqual({ x: 999, y: 999 })
    expect(pointInsideRect({ x: 9, y: 20 }, rect)).toBe(false)
  })

  it('orders and clips boxes to the image', () => {
    expect(normalizeBox(
      { x: 190, y: 90 },
      { x: -20, y: 20 },
      { left: 0, top: 0, width: 200, height: 100 },
    )).toEqual({ type: 'bbox', x1: 0, y1: 200, x2: 949, y2: 899 })
  })

  it('rejects accidental tiny drags', () => {
    expect(normalizeBox(
      { x: 10, y: 10 },
      { x: 14, y: 15 },
      { left: 0, top: 0, width: 100, height: 100 },
    )).toBeNull()
  })
})
