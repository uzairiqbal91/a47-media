import { describe, expect, it } from 'vitest'
import { customShapeRatio } from './ReframeBlockControls'

describe('customShapeRatio (ENG-1249 custom width × height)', () => {
  it('takes a plain shape', () => {
    expect(customShapeRatio('2', '3')).toBe('2:3')
  })
  it('reduces pixel sizes to their shape', () => {
    expect(customShapeRatio('1080', '1350')).toBe('4:5')
    expect(customShapeRatio('1920', '1080')).toBe('16:9')
  })
  it('keeps an odd pixel size within three digits a side', () => {
    expect(customShapeRatio('1081', '1350')).toBe('108:135')
  })
  it('refuses empty, zero and slivers past 4:1', () => {
    expect(customShapeRatio('', '5')).toBeNull()
    expect(customShapeRatio('0', '5')).toBeNull()
    expect(customShapeRatio('5', '1')).toBeNull()
  })
})
