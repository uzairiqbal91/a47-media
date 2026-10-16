import { describe, expect, it } from 'vitest'
import { aspectRatioLabel } from '../aspect-ratio-label'

describe('aspectRatioLabel', () => {
  it('names common video shapes from real pixel sizes', () => {
    expect(aspectRatioLabel(1920, 1080)).toBe('16:9')
    expect(aspectRatioLabel(480, 854)).toBe('9:16')
    expect(aspectRatioLabel(1080, 1350)).toBe('4:5')
    expect(aspectRatioLabel(720, 720)).toBe('1:1')
    expect(aspectRatioLabel(2560, 1080)).toBe('21:9')
  })

  it('keeps the Home catalog labels the recipe dialog showed before', () => {
    expect(aspectRatioLabel(1086, 1448)).toBe('3:4')
    expect(aspectRatioLabel(1448, 1086)).toBe('4:3')
    expect(aspectRatioLabel(1254, 1254)).toBe('1:1')
    expect(aspectRatioLabel(1672, 941)).toBe('16:9')
  })

  it('falls back to the reduced pixel ratio for unusual shapes', () => {
    expect(aspectRatioLabel(1000, 300)).toBe('10:3')
  })

  it('returns null before a size is known', () => {
    expect(aspectRatioLabel(0, 0)).toBeNull()
    expect(aspectRatioLabel(Number.NaN, 720)).toBeNull()
  })
})
