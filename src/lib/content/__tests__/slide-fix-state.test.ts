import { describe, expect, it } from 'vitest'

import { redoneSlidePhotoUrls } from '../render-ai-reference-carousel'
import { readSlideFixState, slideFixMessageForPerson, slideNumbers } from '../slide-fix-state'

const NOW = Date.parse('2026-11-03T08:00:00.000Z')

describe('ENG-1849 — what the "Fix slides" panel reads off the selected render', () => {
  it('a live hold is "painting"; a lapsed one is not', () => {
    expect(readSlideFixState({ slide_change_claim: { owner: 'fix-slides:1', expires_at: '2026-11-03T08:05:00.000Z' } }, NOW).painting).toBe(true)
    expect(readSlideFixState({ slide_change_claim: { owner: 'fix-slides:1', expires_at: '2026-11-03T07:55:00.000Z' } }, NOW).painting).toBe(false)
    expect(readSlideFixState(null, NOW)).toEqual({ painting: false, lastResult: null, repaintOf: null })
    expect(readSlideFixState({ repaint_of: { variant_id: 'v1', positions: [2, 3] } }, NOW).repaintOf).toEqual({ variantId: 'v1', positions: [2, 3] })
  })

  it('reads the last round: made, or refused with its reason; anything malformed is nothing', () => {
    expect(readSlideFixState({ slide_fix_result: { status: 'failed', round: 'r1', slides: [2], message: 'Slide 2 could not be painted.', at: 't' } }, NOW).lastResult)
      .toEqual({ status: 'failed', round: 'r1', slides: [2], message: 'Slide 2 could not be painted.', at: 't' })
    expect(readSlideFixState({ slide_fix_result: { status: 'made', round: 'r1', slides: [2, 3], variantId: 'v2', at: 't' } }, NOW).lastResult)
      .toEqual({ status: 'made', round: 'r1', slides: [2, 3], variantId: 'v2', at: 't' })
    expect(readSlideFixState({ slide_fix_result: { status: 'failed' } }, NOW).lastResult).toBeNull()
  })

  it('names slides in plain English', () => {
    expect(slideNumbers([3])).toBe('slide 3')
    expect(slideNumbers([5, 2, 3])).toBe('slides 2, 3 and 5')
  })

  it('the engine\'s words for the chat assistant are said to a person, without the render error', () => {
    expect(slideFixMessageForPerson('Slides 2 and 3 could not be painted (painter timed out after 240 s). Nothing was changed: the carousel the operator had is still selected.'))
      .toBe('Slides 2 and 3 could not be painted. Nothing was changed: the carousel you had is still selected.')
    expect(slideFixMessageForPerson('Shorten it and call again.')).toBe('Shorten it and try again.')
  })
})

describe('ENG-1849 — a repaint avoids only the old photos of the slides that asked for a new picture', () => {
  const source = {
    keptFrom: [1, null, null],
    imageUrls: ['a', 'b', 'c'],
    slides: [2, 3].map((position) => ({ position, photo_desk: { outcome: 'placed', image_url: `https://img/${position}.jpg` } })),
    photoUrls: [],
  } as unknown as Parameters<typeof redoneSlidePhotoUrls>[0]

  it('every redone slide by default; only the named ones when given', () => {
    expect(redoneSlidePhotoUrls(source)).toEqual(['https://img/2.jpg', 'https://img/3.jpg'])
    expect(redoneSlidePhotoUrls(source, [3])).toEqual(['https://img/3.jpg'])
    expect(redoneSlidePhotoUrls(source, [])).toEqual([])
  })
})
