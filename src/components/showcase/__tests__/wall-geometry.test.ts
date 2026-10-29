/**
 * ENG-1783 — the showcase's curved wall keeps each piece's own shape, centres the piece being looked
 * at, turns the rest in towards the visitor, and turns a drag back into the same place.
 */
import { describe, expect, it } from 'vitest'
import { cardBoxes, focusAlong, focusAt, nearestCard, placeCard, wallSize } from '../wall-geometry'

const size = wallSize(1440)
const WIDE = 16 / 9
const TALL = 9 / 16

describe('cardBoxes', () => {
  it('keeps each piece’s shape and gives every piece about the same area of wall', () => {
    const [reel, film, square] = cardBoxes([TALL, WIDE, 1], size)
    expect(reel.height).toBe(size.bandHeight)
    expect(reel.width / reel.height).toBeCloseTo(TALL, 2)
    expect(film.width / film.height).toBeCloseTo(WIDE, 2)
    expect(film.height).toBeLessThan(reel.height)
    for (const box of [film, square]) expect((box.width * box.height) / (reel.width * reel.height)).toBeCloseTo(1, 1)
  })

  it('caps a very wide piece at the widest a card may be, and keeps its shape by shortening it', () => {
    const [banner] = cardBoxes([8], size)
    expect(banner.width).toBe(size.maxWidth)
    expect(banner.height).toBeLessThan(size.bandHeight)
  })

  it('lays cards edge to edge with the gap between them', () => {
    const [a, b] = cardBoxes([TALL, TALL], size)
    expect(b.along - a.along).toBeCloseTo(a.width / 2 + size.gap + b.width / 2, 0)
  })
})

describe('placeCard', () => {
  const boxes = cardBoxes([TALL, WIDE, 1, TALL, WIDE, TALL, TALL, WIDE], size)

  it('puts the piece being looked at straight ahead, full brightness', () => {
    const at = placeCard(boxes[3], focusAlong(boxes, 3), size)
    expect(at).toMatchObject({ x: 0, z: 0, hidden: false, dim: 1 })
    expect(Math.abs(at.rotate)).toBe(0)
  })

  it('turns the pieces either side in towards the visitor, mirror images of each other', () => {
    const boxesEven = cardBoxes([TALL, TALL, TALL], size)
    const left = placeCard(boxesEven[0], focusAlong(boxesEven, 1), size)
    const right = placeCard(boxesEven[2], focusAlong(boxesEven, 1), size)
    expect(left.x).toBeCloseTo(-right.x, 1)
    expect(left.z).toBeCloseTo(right.z, 1)
    expect(left.z).toBeGreaterThan(0)
    expect(left.rotate).toBeCloseTo(-right.rotate, 1)
    expect(right.rotate).toBeLessThan(0)
    expect(right.dim).toBeLessThan(1)
  })

  it('does not draw pieces too far round the curve', () => {
    const many = cardBoxes(Array(30).fill(WIDE), size)
    expect(placeCard(many[29], focusAlong(many, 0), size).hidden).toBe(true)
    expect(placeCard(many[1], focusAlong(many, 0), size).hidden).toBe(false)
  })
})

describe('focus', () => {
  const boxes = cardBoxes([TALL, WIDE, 1, TALL], size)

  it('turns a place on the wall back into the same focus', () => {
    for (const f of [0, 0.5, 1, 1.25, 2.9, 3]) expect(focusAt(boxes, focusAlong(boxes, f))).toBeCloseTo(f, 5)
  })

  it('stops at either end', () => {
    expect(focusAt(boxes, -500)).toBe(0)
    expect(focusAt(boxes, 1e6)).toBe(3)
    expect(focusAlong(boxes, 9)).toBe(boxes[3].along)
  })

  it('finds the card nearest a place', () => {
    expect(nearestCard(boxes, boxes[2].along + 3)).toBe(2)
  })
})

describe('wallSize', () => {
  it('fits a phone: a narrower band and no card wider than the screen', () => {
    const phone = wallSize(390)
    expect(phone.maxWidth).toBeLessThan(390)
    expect(phone.bandHeight).toBeLessThanOrEqual(440)
  })
})
