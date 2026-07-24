import { describe, it, expect } from 'vitest'
import { serializeWatermarkSettings, parseWatermarkSettings } from './watermark-settings'
import { watermarkConfigFor, DEFAULT_WATERMARK } from './watermark-defaults'

describe('serializeWatermarkSettings (write path)', () => {
  it('fills defaults for an empty / non-object input', () => {
    const expected = { enabled: true, barColor: '#FFFFFF', textColor: '#626060', barOpacity: 0.85 }
    expect(serializeWatermarkSettings(undefined)).toEqual(expected)
    expect(serializeWatermarkSettings('nonsense')).toEqual(expected)
    expect(serializeWatermarkSettings(null)).toEqual(expected)
  })

  it('preserves an explicit enabled:false (must NOT be coerced back to the true default)', () => {
    expect(serializeWatermarkSettings({ enabled: false }).enabled).toBe(false)
  })

  it('drops malformed hex and out-of-range opacity back to defaults', () => {
    const out = serializeWatermarkSettings({ barColor: 'red', textColor: '#zzz', barOpacity: 5 })
    expect(out.barColor).toBe('#FFFFFF')
    expect(out.textColor).toBe('#626060')
    expect(out.barOpacity).toBe(0.85)
  })

  it('keeps valid hex and boundary opacities (0 and 1 inclusive)', () => {
    expect(serializeWatermarkSettings({ barOpacity: 0 }).barOpacity).toBe(0)
    expect(serializeWatermarkSettings({ barOpacity: 1 }).barOpacity).toBe(1)
    expect(serializeWatermarkSettings({ barColor: '#abcdef' }).barColor).toBe('#abcdef')
  })

  it('trims + caps custom text at 64 chars, and omits blank/whitespace text', () => {
    expect(serializeWatermarkSettings({ text: '  Desk  ' }).text).toBe('Desk')
    expect('text' in serializeWatermarkSettings({ text: '   ' })).toBe(false)
    expect(serializeWatermarkSettings({ text: 'x'.repeat(100) }).text).toBe('x'.repeat(64))
  })
})

describe('parseWatermarkSettings (read path)', () => {
  it('returns {} for null / non-object jsonb', () => {
    expect(parseWatermarkSettings(null)).toEqual({})
    expect(parseWatermarkSettings(42)).toEqual({})
  })

  it('keeps only valid fields, drops malformed ones, and caps text at 64 (symmetry with serialize)', () => {
    const out = parseWatermarkSettings({
      enabled: false,
      text: `  ${'y'.repeat(80)}  `,
      barColor: '#123456',
      barOpacity: 0.5,
      textColor: 'nope',
    })
    expect(out.enabled).toBe(false)
    expect(out.text).toBe('y'.repeat(64))
    expect(out.barColor).toBe('#123456')
    expect(out.barOpacity).toBe(0.5)
    expect('textColor' in out).toBe(false) // malformed hex dropped, not defaulted
  })

  it('round-trips a serialized config (incl. enabled:false)', () => {
    const serialized = serializeWatermarkSettings({
      enabled: false,
      text: 'Masthead',
      barColor: '#000000',
      textColor: '#ffffff',
      barOpacity: 0.3,
    })
    expect(parseWatermarkSettings(serialized)).toEqual({
      enabled: false,
      text: 'Masthead',
      barColor: '#000000',
      textColor: '#ffffff',
      barOpacity: 0.3,
    })
  })
})

describe('watermarkConfigFor (default/override merge)', () => {
  it('uses the brand name as text and DEFAULT_WATERMARK for the rest when no overrides', () => {
    expect(watermarkConfigFor('Acme News')).toEqual({ ...DEFAULT_WATERMARK, text: 'Acme News' })
  })

  it('lets an override text win over the brand name', () => {
    expect(watermarkConfigFor('Acme News', { text: 'Custom Label' }).text).toBe('Custom Label')
  })

  it('applies partial overrides while keeping other defaults', () => {
    const cfg = watermarkConfigFor('Acme', { barColor: '#111111' })
    expect(cfg.barColor).toBe('#111111')
    expect(cfg.barOpacity).toBe(DEFAULT_WATERMARK.barOpacity)
    expect(cfg.textColor).toBe(DEFAULT_WATERMARK.textColor)
    expect(cfg.enabled).toBe(DEFAULT_WATERMARK.enabled)
  })

  it('lets an override disable the watermark', () => {
    expect(watermarkConfigFor('Acme', { enabled: false }).enabled).toBe(false)
  })
})
