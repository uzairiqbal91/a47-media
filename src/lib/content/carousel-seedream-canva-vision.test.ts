import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/ai/openrouter', () => ({
  callOpenRouterVision: vi.fn(),
  FONT_VISION_MODEL: 'test-font-model',
  GEMINI_FLASH_LATEST_MODEL: 'test-model',
  parseAIResponse: vi.fn(),
}))

import {
  applySeedreamLayerFonts,
  absorbSeedreamColorDuplicates,
  bindSeedreamTextToStoredCopy,
  storedHeadlineIsCovered,
  geminiBoxToNormalized,
  joinSeedreamLineRuns,
  parseCopyrightFlags,
  parseSeedreamLayerFonts,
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

  it('keeps the lettering height and slant the model read off the slide', () => {
    const specs = parseSeedreamTextAnalysis({
      layers: [
        { z: 2, kind: 'text', font: 'Lora', weight: 600, cap_px: 68, italic: true, lines: [[{ text: 'Hi', color: '#000000' }]] },
        { z: 3, kind: 'text', font: 'Lora', weight: 600, cap_px: 0.4, lines: [[{ text: 'Hi', color: '#000000' }]] },
      ],
    }, new Set([2, 3]))
    expect(specs.get(2)).toMatchObject({ capHeightPx: 68, italic: true })
    expect(specs.get(3)!.capHeightPx).toBeUndefined()
    expect(specs.get(3)!.italic).toBeUndefined()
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

  it('says the headline is missing when only a body fragment was placed', () => {
    const specs = new Map([[4, spec(4, [[{ text: 'West Terminal', color: '#ffffff' }]])]])
    const copy = [
      { field: 'headline' as const, value: 'Dh2 billion approved for Airport-Metro link' },
      { field: 'body' as const, value: 'Route 2020 gets three kilometres and two new stations connecting to Al Maktoum Airport City West Terminal.' },
    ]
    expect(storedHeadlineIsCovered(specs, copy)).toBe(false)
    expect(storedHeadlineIsCovered(
      new Map([[4, spec(4, [[{ text: 'Dh2 billion approved for Airport-Metro link', color: '#ffffff' }]])]]),
      copy,
    )).toBe(true)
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

  it('puts a redrawn word back on the line it sits on, not where the hole left it', () => {
    const analysed = new Map([
      // The heading reads "you Dh253" then "over five years"; with Dh253 cut into its own layer the
      // model reads a bare "you" on the first line, so the stored words re-lay one line late.
      [3, { ...spec(3, [
        [{ text: 'you', color: '#ffffff' }],
        [{ text: 'Dh253 over five years', color: '#ffffff' }],
      ]), inkBox: [0, 300, 1000, 460] as [number, number, number, number] }],
      [5, { ...spec(5, [[{ text: 'Dh253', color: '#ef4444' }]]), inkBox: [330, 310, 620, 370] as [number, number, number, number] }],
    ])
    const bound = bindSeedreamTextToStoredCopy(analysed, [
      { field: 'headline', value: 'you Dh253 over five years' },
    ])
    const { specs, absorbed } = absorbSeedreamColorDuplicates(bound, analysed)
    expect([...absorbed]).toEqual([5])
    expect(text(specs, 3)).toBe('you Dh253 / over five years')
    expect(specs.get(3)?.lines[0]).toEqual([
      { text: 'you ', color: '#ffffff' },
      { text: 'Dh253', color: '#ef4444', exact: true },
    ])
  })

  it('colours the heading, not the paragraph further down that says the same word', () => {
    const analysed = new Map([
      // The body copy repeats "Dh253"; only the heading has it drawn in red on top.
      [2, { ...spec(2, [[{ text: 'every six months, totaling Dh253 over the full', color: '#ffffff' }]]),
        inkBox: [120, 620, 760, 1080] as [number, number, number, number] }],
      [3, { ...spec(3, [
        [{ text: 'you', color: '#ffffff' }],
        [{ text: 'Dh253 over five years', color: '#ffffff' }],
      ]), inkBox: [0, 300, 1000, 460] as [number, number, number, number] }],
      [5, { ...spec(5, [[{ text: 'Dh253', color: '#ef4444' }]]),
        inkBox: [330, 310, 620, 370] as [number, number, number, number] }],
    ])
    const bound = bindSeedreamTextToStoredCopy(analysed, [
      { field: 'headline', value: 'you Dh253 over five years' },
      { field: 'body', value: 'every six months, totaling Dh253 over the full' },
    ])
    const { specs, absorbed } = absorbSeedreamColorDuplicates(bound, analysed)
    expect([...absorbed]).toEqual([5])
    expect(text(specs, 3)).toBe('you Dh253 / over five years')
    expect(specs.get(3)?.lines[0].at(-1)).toEqual({ text: 'Dh253', color: '#ef4444', exact: true })
    // The paragraph keeps every word in the colour it is drawn in.
    expect(specs.get(2)?.lines[0]).toEqual([{ text: 'every six months, totaling Dh253 over the full', color: '#ffffff' }])
  })

  it('gives a headline back the colour of the layer that redraws one of its words', () => {
    const analysed = new Map([
      [3, spec(3, [
        [{ text: 'you', color: '#ffffff' }],
        [{ text: 'Dh253 over five years', color: '#ffffff' }],
      ])],
      [4, spec(4, [[{ text: 'Dh1,000 gets', color: '#ffffff' }]])],
      [5, spec(5, [[{ text: 'Dh253', color: '#ef4444' }]])],
    ])
    const bound = bindSeedreamTextToStoredCopy(analysed, [
      { field: 'headline', value: 'Dh1,000 gets you Dh253 over five years' },
    ])
    expect(bound.has(5)).toBe(false)
    const { specs, absorbed } = absorbSeedreamColorDuplicates(bound, analysed)
    // The duplicate is gone, and the headline keeps every one of its words.
    expect([...absorbed]).toEqual([5])
    expect(specs.has(5)).toBe(false)
    expect(text(specs, 3)).toBe('you / Dh253 over five years')
    expect(text(specs, 4)).toBe('Dh1,000 gets')
    // Marked exact, because red is nowhere in this layer's own pixels to be matched against.
    expect(specs.get(3)?.lines[1]).toEqual([
      { text: 'Dh253 ', color: '#ef4444', exact: true },
      { text: 'over five years', color: '#ffffff' },
    ])
  })

  it('still keeps a layer as a picture when its words are nowhere in the copy', () => {
    const analysed = new Map([
      [3, spec(3, [[{ text: 'Dh1,000 gets you Dh253 over five years', color: '#ffffff' }]])],
      [5, spec(5, [[{ text: 'Sponsored feature', color: '#ef4444' }]])],
    ])
    const bound = bindSeedreamTextToStoredCopy(analysed, [
      { field: 'headline', value: 'Dh1,000 gets you Dh253 over five years' },
    ])
    const { specs, absorbed } = absorbSeedreamColorDuplicates(bound, analysed)
    expect(absorbed.size).toBe(0)
    expect(text(specs, 3)).toBe('Dh1,000 gets you Dh253 over five years')
  })

  it('puts a space between colour runs when Gemini omitted the gap', () => {
    expect(joinSeedreamLineRuns([
      { text: 'BUBAR' },
      { text: 'PARLIMEN' },
    ])).toBe('BUBAR PARLIMEN')
    expect(joinSeedreamLineRuns([
      { text: 'Hello ' },
      { text: 'world' },
    ])).toBe('Hello world')
  })

  it('binds a spaceless Gemini read back to the stored words and keeps the gaps', () => {
    const body = 'Dalam ucapan penutup Perhimpunan Agung UMNO pada 12 September, Zahid mencabar parti.'
    const bound = bindSeedreamTextToStoredCopy(
      new Map([[9, spec(9, [[{ text: body.replace(/\s+/g, ''), color: '#ffffff' }]])]]),
      [{ field: 'body', value: body }],
    )
    expect(text(bound, 9)).toBe(body)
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

describe('the layer pass box', () => {
  it('keeps where the model says the letters start and end', () => {
    const specs = parseSeedreamTextAnalysis({
      layers: [
        { z: 5, kind: 'text', font: 'Inter', weight: 700, box: [74, 282, 452, 363], lines: [[{ text: 'What a', color: '#111111' }]] },
        { z: 6, kind: 'text', font: 'Inter', weight: 700, box: [10, 10, 12, 400], lines: [[{ text: 'salary cut', color: '#ffffff' }]] },
        { z: 7, kind: 'text', font: 'Inter', weight: 700, lines: [[{ text: 'really does to', color: '#111111' }]] },
      ],
    }, new Set([5, 6, 7]))
    expect(specs.get(5)!.inkBox).toEqual([74, 282, 452, 363])
    // Two pixels wide holds no words, so that one is dropped and the pixels are read as before.
    expect(specs.get(6)!.inkBox).toBeUndefined()
    expect(specs.get(7)!.inkBox).toBeUndefined()
  })
})

describe('the lettering pass', () => {
  const layers = new Set([5, 6, 7])

  it('reads the font, weight, lettering height and slant it names', () => {
    const fonts = parseSeedreamLayerFonts({
      layers: [
        { z: 5, font: 'archivo', weight: 780, cap_px: 72 },
        { z: 6, font: 'Lora', weight: 400, cap_px: 24, italic: true },
      ],
    }, layers)
    expect(fonts.get(5)).toEqual({ fontFamily: 'Archivo', fontWeight: 800, capHeightPx: 72 })
    expect(fonts.get(6)).toEqual({ fontFamily: 'Lora', fontWeight: 400, capHeightPx: 24, italic: true })
  })

  it('drops a layer it cannot name, so the layer pass keeps that one', () => {
    const fonts = parseSeedreamLayerFonts({
      layers: [
        { z: 5, font: 'Helvetica Neue', weight: 700 },
        { z: 6, weight: 700 },
        { z: 7, font: 'Inter' },
        { z: 99, font: 'Inter', weight: 400 },
      ],
    }, layers)
    expect([...fonts.keys()]).toEqual([])
  })

  it('replaces the layer pass font but leaves its words, colours and shape alone', () => {
    const spec: SeedreamTextLayerSpec = {
      zIndex: 5,
      fontFamily: 'Montserrat',
      fontWeight: 800,
      capHeightPx: 40,
      align: 'left',
      lines: [[{ text: 'salary cut', color: '#ffffff' }]],
      onShape: true,
    }
    const merged = applySeedreamLayerFonts(
      new Map([[5, spec], [6, { ...spec, zIndex: 6 }]]),
      new Map([[5, { fontFamily: 'Archivo', fontWeight: 700, capHeightPx: 72 }]]),
    )
    expect(merged.get(5)).toEqual({ ...spec, fontFamily: 'Archivo', fontWeight: 700, capHeightPx: 72 })
    expect(merged.get(6)).toEqual({ ...spec, zIndex: 6 })
  })
})
