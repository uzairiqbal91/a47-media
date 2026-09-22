import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/ai/openrouter', () => ({
  callOpenRouterVision: vi.fn(),
  GEMINI_FLASH_LATEST_MODEL: 'test-model',
  parseAIResponse: vi.fn(),
}))

import {
  bindSeedreamTextToStoredCopy,
  geminiBoxToNormalized,
  parseCopyrightFlags,
  parseSeedreamTextAnalysis,
  parseSeedreamTextKeptAsImage,
  type SeedreamTextLayerSpec,
} from './carousel-seedream-canva-vision'

describe('geminiBoxToNormalized', () => {
  it('turns [ymin, xmin, ymax, xmax] on 0-1000 into a normalized box', () => {
    expect(geminiBoxToNormalized([100, 200, 500, 600])).toEqual({ x: 0.2, y: 0.1, width: 0.4, height: 0.4 })
  })

  it('rejects degenerate boxes and clamps out-of-range values', () => {
    expect(geminiBoxToNormalized([500, 500, 500, 900])).toBeNull()
    expect(geminiBoxToNormalized([-50, 900, 1200, 1100])).toEqual({ x: 0.9, y: 0, width: 0.1, height: 1 })
  })
})

describe('parseCopyrightFlags', () => {
  it('keeps flags with usable boxes and drops the rest', () => {
    expect(parseCopyrightFlags({
      flags: [
        { label: 'One Piece skull on shirt 2', reason: 'franchise emblem', box_2d: [400, 100, 600, 300] },
        { label: 'tiny', box_2d: [10, 10, 11, 11] },
      ],
    })).toEqual([{ label: 'One Piece skull on shirt 2', reason: 'franchise emblem', box: { x: 0.1, y: 0.4, width: 0.2, height: 0.2 } }])
    expect(parseCopyrightFlags({ flags: [] })).toEqual([])
  })

  it('throws on a malformed response so the caller can retry', () => {
    expect(() => parseCopyrightFlags({ flags: [{ label: 'x' }] })).toThrow()
  })
})

describe('parseSeedreamTextAnalysis', () => {
  it('keeps text layers Seedream actually returned and maps fonts to the Canva list', () => {
    const specs = parseSeedreamTextAnalysis({
      layers: [
        { z: 1, kind: 'image' },
        { z: 2, kind: 'text', font: 'bebas neue', weight: 740, align: 'center', lines: [[{ text: 'HI', color: '#ffffff' }]] },
        { z: 3, kind: 'text', font: 'Comic Sans', lines: [[{ text: 'Body', color: '#000000' }]] },
        { z: 9, kind: 'text', font: 'Inter', lines: [[{ text: 'ghost', color: '#000000' }]] },
      ],
    }, new Set([1, 2, 3]))
    expect([...specs.keys()]).toEqual([2, 3])
    expect(specs.get(2)).toMatchObject({ fontFamily: 'Bebas Neue', fontWeight: 700, align: 'center' })
    expect(specs.get(3)).toMatchObject({ fontFamily: 'Inter', fontWeight: 400, align: 'left' })
  })
})

describe('parseSeedreamTextKeptAsImage', () => {
  it('reports only worded layers that stayed pictures, not logos or graphics', () => {
    expect(parseSeedreamTextKeptAsImage({
      layers: [
        { z: 1, kind: 'image', reason: 'graphic' },
        { z: 2, kind: 'image', reason: 'logo' },
        { z: 3, kind: 'image', reason: 'text_on_shape' },
        { z: 4, kind: 'image', reason: 'stylised_text' },
        { z: 5, kind: 'text', lines: [[{ text: 'HI', color: '#ffffff' }]] },
        { z: 9, kind: 'image', reason: 'text_on_shape' },
      ],
    }, new Set([1, 2, 3, 4, 5]))).toEqual(['text_on_shape', 'stylised_text'])
  })

  it('keeps text on a flat badge as text marked for a rebuilt box', () => {
    const specs = parseSeedreamTextAnalysis({
      layers: [
        { z: 3, kind: 'text', on_shape: true, lines: [[{ text: '22 September 2026', color: '#ffffff' }]] },
        { z: 4, kind: 'text', lines: [[{ text: 'ZAHID HAMIDI', color: '#ffffff' }]] },
      ],
    }, new Set([3, 4]))
    expect(specs.get(3)?.onShape).toBe(true)
    expect(specs.get(4)?.onShape).toBeUndefined()
  })
})

describe('bindSeedreamTextToStoredCopy', () => {
  const spec = (zIndex: number, lines: Array<Array<{ text: string; color: string }>>): SeedreamTextLayerSpec => ({
    zIndex,
    fontFamily: 'Inter',
    fontWeight: 700,
    align: 'left',
    lines,
  })

  it('uses the stored words, keeping the layer line breaks, colours, and capitals', () => {
    const specs = new Map([[3, spec(3, [
      [{ text: 'MAYOR SIGNS ', color: '#ffffff' }, { text: 'BUDGET', color: '#ffcc00' }],
      [{ text: 'FOR 2027', color: '#ffffff' }],
    ])]])
    const bound = bindSeedreamTextToStoredCopy(specs, [
      { field: 'headline', value: 'Mayor signs budget for 2026' },
      { field: 'body', value: 'Council approved the plan on Tuesday.' },
    ])
    const lines = bound.get(3)?.lines ?? []
    expect(lines.map((line) => line.map((run) => run.text).join(''))).toEqual(['MAYOR SIGNS BUDGET', 'FOR 2026'])
    expect(lines[0].at(-1)).toEqual({ text: 'BUDGET', color: '#ffcc00' })
  })

  it('leaves a layer as a picture when it matches no stored copy', () => {
    const specs = new Map([[2, spec(2, [[{ text: 'Totally different words', color: '#000000' }]])]])
    expect(bindSeedreamTextToStoredCopy(specs, [{ field: 'headline', value: 'Mayor signs budget' }]).size).toBe(0)
  })

  it('binds each stored field to one layer only', () => {
    const specs = new Map([
      [1, spec(1, [[{ text: 'Mayor signs budget', color: '#000000' }]])],
      [2, spec(2, [[{ text: 'Mayor signs budget', color: '#000000' }]])],
    ])
    expect(bindSeedreamTextToStoredCopy(specs, [{ field: 'headline', value: 'Mayor signs budget' }]).size).toBe(1)
  })

  const text = (bound: Map<number, SeedreamTextLayerSpec>, zIndex: number) => (
    bound.get(zIndex)?.lines.map((line) => line.map((run) => run.text).join('')).join(' / ')
  )

  it('makes every line of a headline Seedream split into separate layers editable', () => {
    const specs = new Map([
      [4, spec(4, [[{ text: 'ZAHID HAMIDI', color: '#ffffff' }]])],
      [5, spec(5, [[{ text: 'BERI ', color: '#ffffff' }, { text: 'DUA PILIHAN', color: '#f59e0b' }]])],
      [6, spec(6, [[{ text: 'KEPADA RAKAN KOALISI', color: '#ffffff' }]])],
    ])
    const bound = bindSeedreamTextToStoredCopy(specs, [
      { field: 'headline', value: 'Zahid Hamidi beri dua pilihan kepada rakan koalisi' },
    ])
    expect(text(bound, 4)).toBe('ZAHID HAMIDI')
    expect(text(bound, 5)).toBe('BERI DUA PILIHAN')
    expect(text(bound, 6)).toBe('KEPADA RAKAN KOALISI')
    expect(bound.get(5)?.lines[0].at(-1)).toEqual({ text: 'DUA PILIHAN', color: '#f59e0b' })
  })

  it('binds a two-line heading that scored below the old whole-field threshold', () => {
    const specs = new Map([
      [7, spec(7, [[{ text: 'Focus on', color: '#0b1f4d' }]])],
      [8, spec(8, [[{ text: 'Wrong Mechanisms', color: '#1d6bf3' }]])],
    ])
    const bound = bindSeedreamTextToStoredCopy(specs, [{ field: 'headline', value: 'Focus on Wrong Mechanisms' }])
    expect([text(bound, 7), text(bound, 8)]).toEqual(['Focus on', 'Wrong Mechanisms'])
  })

  it('lets the body claim its words before a one-word headline line can take one', () => {
    const body = 'Presiden UMNO menawarkan dua pilihan: PRU baharu atau undi tidak percaya.'
    const specs = new Map([
      [2, spec(2, [[{ text: 'PRU', color: '#ffffff' }]])],
      [3, spec(3, [[{ text: 'BAHARU ATAU', color: '#ffffff' }]])],
      [9, spec(9, [[{ text: body, color: '#ffffff' }]])],
    ])
    const bound = bindSeedreamTextToStoredCopy(specs, [
      { field: 'headline', value: 'PRU baharu atau undi tidak percaya' },
      { field: 'body', value: body },
    ])
    expect(text(bound, 9)).toBe(body)
    expect(text(bound, 2)).toBe('PRU')
    expect(text(bound, 3)).toBe('BAHARU ATAU')
  })
})
