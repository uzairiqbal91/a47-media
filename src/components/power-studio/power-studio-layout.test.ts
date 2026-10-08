import { describe, expect, it } from 'vitest'
import { resolveBlockOverlaps } from './power-studio-layout'

const box = (id: string, x: number, y: number, w = 256, h = 330) => ({
  id,
  position: { x, y },
  measured: { width: w, height: h },
})

describe('resolveBlockOverlaps', () => {
  it('moves the lower of two stacked blocks below the upper one', () => {
    // The UGC template's old person / product positions.
    const next = resolveBlockOverlaps([box('person', 40, 40), box('product', 40, 280)])
    expect(next?.get('product')).toEqual({ x: 40, y: 40 + 330 + 32 })
    expect(next?.has('person')).toBe(false)
  })

  it('leaves side-by-side blocks alone', () => {
    expect(resolveBlockOverlaps([box('a', 0, 0), box('b', 320, 40)])).toBeNull()
  })

  it('cascades when a moved block lands on another one', () => {
    const next = resolveBlockOverlaps([box('a', 0, 0, 200, 200), box('b', 0, 100, 200, 200), box('c', 0, 260, 200, 100)])
    expect(next?.get('b')).toEqual({ x: 0, y: 232 })
    expect(next?.get('c')?.y).toBe(232 + 200 + 32)
  })

  it('waits until every block has been measured', () => {
    expect(resolveBlockOverlaps([box('a', 0, 0), { id: 'b', position: { x: 0, y: 10 } }])).toBeNull()
  })
})
