import { describe, expect, it } from 'vitest'
import {
  colorContrastRatio,
  detectedBrandColorRoles,
  parseBrandColorOverrides,
} from './brand-color-overrides'

describe('parseBrandColorOverrides', () => {
  it('accepts a partial semantic override and normalizes hex case', () => {
    expect(parseBrandColorOverrides({ accent: '#AA33CC', text: '#FFFFFF' })).toEqual({
      accent: '#aa33cc',
      text: '#ffffff',
    })
  })

  it('treats null and an empty object as reset-to-detected', () => {
    expect(parseBrandColorOverrides(null)).toBeNull()
    expect(parseBrandColorOverrides({})).toBeNull()
  })

  it('rejects invalid roles and values', () => {
    expect(() => parseBrandColorOverrides({ danger: '#ff0000' })).toThrow('Unknown colour role')
    expect(() => parseBrandColorOverrides({ accent: 'red' })).toThrow('Invalid hex color')
  })
})

describe('brand colour evidence helpers', () => {
  it('maps an unordered detected palette onto stable semantic roles', () => {
    expect(detectedBrandColorRoles(['#ffffff', '#00aa77', '#050505'])).toEqual({
      primary: '#00aa77',
      secondary: '#18181b',
      accent: '#00aa77',
      background: '#050505',
      text: '#ffffff',
    })
  })

  it('computes WCAG contrast for the editor warning', () => {
    expect(colorContrastRatio('#ffffff', '#000000')).toBeCloseTo(21)
    expect(colorContrastRatio('#777777', '#777777')).toBeCloseTo(1)
  })
})
