import { describe, expect, it } from 'vitest'
import { canOpenShowcaseReview } from '../showcase-reviewers'

describe('showcase reviewers', () => {
  it('admits staff and the named accounts, and nobody else', () => {
    expect(canOpenShowcaseReview({ email: 'ken@a47.ae', isStaff: false })).toBe(true)
    expect(canOpenShowcaseReview({ email: 'Andre@A47.ae', isStaff: false })).toBe(true)
    expect(canOpenShowcaseReview({ email: 'andreteow01@gmail.com', isStaff: false })).toBe(true)
    expect(canOpenShowcaseReview({ email: 'stranger@gmail.com', isStaff: true })).toBe(true)
    expect(canOpenShowcaseReview({ email: 'stranger@gmail.com', isStaff: false })).toBe(false)
    expect(canOpenShowcaseReview({ email: null, isStaff: false })).toBe(false)
  })
})
