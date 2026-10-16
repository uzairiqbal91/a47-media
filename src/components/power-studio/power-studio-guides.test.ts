import { describe, expect, it } from 'vitest'
import { alignToGuides } from './power-studio-guides'

const video = { x: 100, y: 100, w: 288, h: 400 }

describe('alignToGuides', () => {
  it('snaps a nearby top edge onto the other block and draws one line across both', () => {
    const result = alignToGuides({ x: 500, y: 106, w: 256, h: 200 }, [video])
    expect(result.y).toBe(100)
    expect(result.guides).toEqual([{ axis: 'y', at: 100, from: 84, to: 772, label: 'top' }])
  })

  it('lines up centres, and names edges that meet different edges', () => {
    const centred = alignToGuides({ x: 120, y: 600, w: 256, h: 200 }, [video])
    expect(centred.x).toBe(116)
    expect(centred.guides[0]).toMatchObject({ axis: 'x', label: 'centre' })
    const leftToRight = alignToGuides({ x: 395, y: 700, w: 100, h: 100 }, [video])
    expect(leftToRight.x).toBe(388)
    expect(leftToRight.guides[0]?.label).toBe('left to right')
  })

  it('leaves a block alone when nothing is within the snap distance', () => {
    expect(alignToGuides({ x: 700, y: 700, w: 100, h: 100 }, [video])).toEqual({ x: 700, y: 700, guides: [] })
  })

  it('picks the closest line when several are in range', () => {
    const near = alignToGuides({ x: 500, y: 498, w: 100, h: 40 }, [video])
    expect(near.y).toBe(500)
    expect(near.guides[0]?.label).toBe('top to bottom')
  })
})
