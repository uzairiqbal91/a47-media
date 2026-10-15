import { describe, expect, it } from 'vitest'
import { findOpenSpot, findSpotNear, resolveBlockOverlaps, settleNewBlocks, spotBeside } from './power-studio-layout'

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

describe('findOpenSpot', () => {
  const size = { width: 256, height: 330 }

  it('keeps an open spot, snapped to the 20px grid', () => {
    expect(findOpenSpot([box('a', 0, 0)], { x: 407, y: 13 }, size)).toEqual({ x: 400, y: 20 })
  })

  it('moves a new block below the block it would cover', () => {
    expect(findOpenSpot([box('a', 40, 40)], { x: 40, y: 100 }, size)).toEqual({ x: 40, y: 420 })
  })

  it('keeps moving down past a stack of blocks', () => {
    const stack = [box('a', 0, 0, 256, 300), box('b', 0, 340, 256, 300)]
    expect(findOpenSpot(stack, { x: 0, y: 0 }, size)).toEqual({ x: 0, y: 680 })
  })

  it('also moves a block that would sit closer than the gap under another', () => {
    expect(findOpenSpot([box('a', 0, 0, 256, 300)], { x: 0, y: 310 }, size)).toEqual({ x: 0, y: 340 })
  })

  it('lets a block sit right beside another, as when wired from a port', () => {
    expect(findOpenSpot([box('a', 0, 0, 288, 330)], { x: 300, y: 0 }, size)).toEqual({ x: 300, y: 0 })
  })
})

describe('settleNewBlocks', () => {
  it('moves a new block that measured taller than guessed off the block below it', () => {
    const nodes = [box('old', 0, 400, 256, 200), box('new', 0, 0, 256, 500)]
    const { moves, settled } = settleNewBlocks(nodes, new Set(['new']))
    expect(settled).toEqual(['new'])
    expect(moves.get('new')).toEqual({ x: 0, y: 640 })
  })

  it('waits for a new block to be measured', () => {
    const { moves, settled } = settleNewBlocks([box('old', 0, 0), { id: 'new', position: { x: 0, y: 0 } }], new Set(['new']))
    expect(settled).toEqual([])
    expect(moves.size).toBe(0)
  })

  it('leaves a new block that fits where it is', () => {
    const { moves, settled } = settleNewBlocks([box('old', 0, 0), box('new', 400, 0)], new Set(['new']))
    expect(settled).toEqual(['new'])
    expect(moves.size).toBe(0)
  })
})

describe('spotBeside', () => {
  it('starts a new block to the right of the selected one, level with its top, on the grid', () => {
    expect(spotBeside(box('video', 100, 205, 288))).toEqual({ x: 480, y: 200 })
  })

  it('moves down past a block already on that spot', () => {
    const taken = box('taken', 480, 200)
    expect(findOpenSpot([taken], spotBeside(box('video', 100, 200, 288)))).toEqual({ x: 480, y: 580 })
  })
})

describe('findSpotNear', () => {
  it('keeps the wanted spot when it is open', () => {
    expect(findSpotNear([], { x: 480, y: 200 }, { width: 256, height: 330 })).toEqual({ x: 480, y: 200 })
  })

  it('moves one column right rather than below a tall stack', () => {
    const stack = [box('a', 480, 200, 256, 600), box('b', 480, 840, 256, 600)]
    expect(findSpotNear(stack, { x: 480, y: 200 }, { width: 256, height: 330 })).toEqual({ x: 820, y: 200 })
  })

  it('still slides down a little when that is closer than a new column', () => {
    const short = [box('a', 480, 200, 256, 60)]
    expect(findSpotNear(short, { x: 480, y: 200 }, { width: 256, height: 330 })).toEqual({ x: 480, y: 300 })
  })
})
