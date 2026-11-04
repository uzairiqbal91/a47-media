import { describe, expect, it } from 'vitest'

import { layoutPartsArg, normaliseLayoutParts, sameLayoutParts, shiftLayoutParts, storedLayoutParts } from '../reel-layout-parts'
import { reelEditParts } from '../reel-store'

describe('reel layout parts (ENG-1858)', () => {
  it('are kept rounded and in time order, and read leniently off a row', () => {
    expect(normaliseLayoutParts([{ from: 8.04, to: 12.26, layout: 'boxed' }, { from: 1, to: 3, layout: 'full' }])).toEqual([{ from: 1, to: 3, layout: 'full' }, { from: 8, to: 12.3, layout: 'boxed' }])
    expect(storedLayoutParts(null)).toEqual([])
    expect(storedLayoutParts([{ from: 1, to: 2, layout: 'diagonal' }])).toEqual([])
    expect(sameLayoutParts([{ from: 1, to: 3, layout: 'full' }], [{ from: 1.01, to: 3, layout: 'full' }])).toBe(true)
  })
  it('a chat argument keeps only usable parts', () => {
    expect(layoutPartsArg([{ from: 2, to: 2.5, layout: 'full' }, { from: 4, to: 9, layout: 'framed' }])).toEqual([{ from: 4, to: 9, layout: 'framed' }])
    expect(layoutPartsArg('full screen')).toEqual([])
  })
  it('an edit carries them, alone or with other changes', () => {
    const at = { requested_by: 'u', requested_at: '' }
    expect(reelEditParts({ kind: 'layout', parts: [{ from: 1, to: 3, layout: 'full' }], ...at })).toEqual({ layout: [{ from: 1, to: 3, layout: 'full' }] })
    expect(reelEditParts({ kind: 'changes', headline: 'x', layout: [], ...at })).toEqual({ headline: 'x', layout: [] })
  })
})

describe('the chat tool\'s copy of the layouts (ENG-1858)', () => {
  it('matches the reel library\'s, which the tool registry may not import', async () => {
    const { readFileSync } = await import('node:fs')
    const { REEL_LAYOUT_PARTS_MAX, REEL_PART_LAYOUTS } = await import('../reel-layout-parts')
    const registry = readFileSync('src/lib/agent/tool-registrations.ts', 'utf8')
    expect(registry).toContain(`layout: z.enum([${REEL_PART_LAYOUTS.map((l) => `'${l}'`).join(', ')}])`)
    expect(registry).toContain(`})).max(${REEL_LAYOUT_PARTS_MAX}).optional()`)
  })
})

describe('a new trim moves the kept parts with their footage (review of ENG-1858)', () => {
  it('shifts, cuts to the new length and drops what is left under a second', () => {
    expect(shiftLayoutParts([{ from: 5, to: 10, layout: 'full' }, { from: 18, to: 22, layout: 'boxed' }], -3, 18)).toEqual([{ from: 2, to: 7, layout: 'full' }, { from: 15, to: 18, layout: 'boxed' }])
    expect(shiftLayoutParts([{ from: 1, to: 3, layout: 'full' }], -2.5, 20)).toEqual([])
  })
})
