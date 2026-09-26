import { describe, expect, it } from 'vitest'
import {
  LOGO_POSITIONS,
  LOGO_SIZES,
  describeLogoPlacement,
  logoObjectPosition,
  logoPlacementBox,
  parseLogoPlacement,
  safeLogoPlacement,
} from './logo-placement'

describe('ENG-803 — the logo placement setting', () => {
  it('parses a valid placement and treats null/undefined as "not set"', () => {
    expect(parseLogoPlacement({ position: 'bottom-left', size: 'small' })).toEqual({ position: 'bottom-left', size: 'small' })
    expect(parseLogoPlacement(null)).toBeNull()
    expect(parseLogoPlacement(undefined)).toBeNull()
  })

  it('refuses anything else rather than coercing it', () => {
    expect(() => parseLogoPlacement({ position: 'middle', size: 'small' })).toThrow(/position/)
    expect(() => parseLogoPlacement({ position: 'top-left', size: 'huge' })).toThrow(/size/)
    expect(() => parseLogoPlacement({ position: 'top-left', size: 'small', x: 1 })).toThrow(/unknown field/)
    expect(() => parseLogoPlacement('top-left')).toThrow()
    // Readers never crash on a malformed stored value — it reads as "not set".
    expect(safeLogoPlacement({ position: 'middle' })).toBeNull()
  })

  it('every position and size gives a box inside the canvas, 4% from the edges it names', () => {
    for (const position of LOGO_POSITIONS) {
      for (const size of LOGO_SIZES) {
        const { box, alignX, alignY } = logoPlacementBox({ position, size })
        expect(box.x).toBeGreaterThanOrEqual(0)
        expect(box.y).toBeGreaterThanOrEqual(0)
        expect(box.x + box.width).toBeLessThanOrEqual(1)
        expect(box.y + box.height).toBeLessThanOrEqual(1)
        if (alignX === 'left') expect(box.x).toBeCloseTo(0.04)
        if (alignX === 'right') expect(box.x + box.width).toBeCloseTo(0.96)
        if (alignX === 'center') expect(box.x + box.width / 2).toBeCloseTo(0.5)
        if (alignY === 'top') expect(box.y).toBeCloseTo(0.04)
        if (alignY === 'bottom') expect(box.y + box.height).toBeCloseTo(0.96)
      }
    }
  })

  it('"medium" is the old corner default size, so choosing it moves the logo without resizing it', () => {
    expect(logoPlacementBox({ position: 'top-right', size: 'medium' }).box).toEqual({ x: 0.82, y: 0.04, width: 0.14, height: 0.12 })
    const small = logoPlacementBox({ position: 'top-left', size: 'small' }).box
    const large = logoPlacementBox({ position: 'top-left', size: 'large' }).box
    expect(small.width).toBeLessThan(0.14)
    expect(large.width).toBeGreaterThan(0.14)
  })

  it('says the spot in plain words and hugs the same edge in an editable layer', () => {
    expect(describeLogoPlacement({ position: 'bottom-left', size: 'small' })).toBe('bottom-left corner')
    expect(describeLogoPlacement({ position: 'top-center', size: 'small' })).toBe('top centre')
    expect(logoObjectPosition(logoPlacementBox({ position: 'bottom-left', size: 'small' }))).toBe('0% 100%')
    expect(logoObjectPosition(logoPlacementBox({ position: 'top-right', size: 'small' }))).toBe('100% 0%')
    expect(logoObjectPosition(logoPlacementBox({ position: 'top-center', size: 'small' }))).toBe('50% 0%')
  })
})
