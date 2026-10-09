import { describe, expect, it } from 'vitest'
import { canOpenShowcaseReview, canReviewShowcase } from '../showcase-reviewers'

describe('canReviewShowcase', () => {
  it('allows the five named reviewers, ignoring case and surrounding space', () => {
    for (const email of [
      'ken@a47.ae',
      'andre@a47.ae',
      'andreteow01@gmail.com',
      'haris@a47.ae',
      'a.zorays@a47.ae',
      '  Ken@A47.ae  ',
    ]) {
      expect(canReviewShowcase(email), email).toBe(true)
    }
  })

  it('refuses other staff emails and empty emails on the name list alone', () => {
    for (const email of ['ali@a47.ae', 'uzair@a47.ae', 'someone@example.com', null, undefined, '']) {
      expect(canReviewShowcase(email), String(email)).toBe(false)
    }
  })
})

describe('canOpenShowcaseReview', () => {
  it('admits staff and the named accounts, and nobody else', () => {
    expect(canOpenShowcaseReview({ email: 'ken@a47.ae', isStaff: false })).toBe(true)
    expect(canOpenShowcaseReview({ email: 'Andre@A47.ae', isStaff: false })).toBe(true)
    expect(canOpenShowcaseReview({ email: 'andreteow01@gmail.com', isStaff: false })).toBe(true)
    expect(canOpenShowcaseReview({ email: 'haris@a47.ae', isStaff: false })).toBe(true)
    expect(canOpenShowcaseReview({ email: 'a.zorays@a47.ae', isStaff: false })).toBe(true)
    expect(canOpenShowcaseReview({ email: 'stranger@gmail.com', isStaff: true })).toBe(true)
    expect(canOpenShowcaseReview({ email: 'stranger@gmail.com', isStaff: false })).toBe(false)
    expect(canOpenShowcaseReview({ email: null, isStaff: false })).toBe(false)
  })
})
