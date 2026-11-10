import { describe, expect, it } from 'vitest'

import type { FeedItem } from './ContentFeedItem'
import { applyFinishedPictures, applySlideEditAnswers, markSlideEditQueued, slideEditIdsKey } from './useSlideEditStatusPoll'

const item = (over: Partial<FeedItem>): FeedItem => ({ id: 'a', reviewStatus: 'pending_review', ...over } as FeedItem)
const now = Date.parse('2026-11-10T08:00:00.000Z')

describe('useSlideEditStatusPoll helpers (ENG-2010)', () => {
  it('asks only about cards with an edit running', () => {
    expect(slideEditIdsKey([
      item({ id: 'b', slideEdit: { state: 'working', slides: [1], at: '' } }),
      item({ id: 'a', slideEdit: { state: 'applied', slides: [1], at: '' } }),
      item({ id: 'c' }),
    ])).toBe('b')
  })

  it('marks a card working when the editor starts an edit, keeping slides already running', () => {
    const [card] = markSlideEditQueued([item({ slideEdit: { state: 'working', slides: [3], at: 'x' } })], { contentOutputId: 'a', slideNumber: 1 }, 't')
    expect(card.slideEdit).toEqual({ state: 'working', slides: [1, 3], at: 't' })
  })

  it('patches answers, keeping a just-marked card working while its row is not readable yet', () => {
    const fresh = item({ id: 'a', slideEdit: { state: 'working', slides: [1], at: '2026-11-10T07:59:30.000Z' } })
    const stale = item({ id: 'b', slideEdit: { state: 'working', slides: [1], at: '2026-11-10T07:50:00.000Z' } })
    const done = item({ id: 'c', slideEdit: { state: 'working', slides: [2], at: '' } })
    const out = applySlideEditAnswers([fresh, stale, done], { a: null, b: null, c: { state: 'applied', slides: [2], at: 'z' } }, now)
    expect(out[0].slideEdit?.state).toBe('working')
    expect(out[1].slideEdit).toBeNull()
    expect(out[2].slideEdit?.state).toBe('applied')
  })

  it('takes the new picture, and the review state unless the viewer decided meanwhile', () => {
    const ready = { a: { thumbnailUrl: 'new.png', reviewStatus: 'pending_review', rejectionReason: null, reviewedAt: null, reviewedBy: null } }
    expect(applyFinishedPictures([item({ thumbnailUrl: 'old.png', reviewStatus: 'draft' })], ready, () => false)[0]).toMatchObject({ thumbnailUrl: 'new.png', reviewStatus: 'pending_review' })
    expect(applyFinishedPictures([item({ thumbnailUrl: 'old.png', reviewStatus: 'approved' })], ready, () => true)[0]).toMatchObject({ thumbnailUrl: 'new.png', reviewStatus: 'approved' })
  })
})
