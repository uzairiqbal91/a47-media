import { describe, expect, it } from 'vitest'
import { partFragment } from './TallVideoPopup'

describe('partFragment (ENG-2039)', () => {
  it('plays only the part a plan uses', () => {
    expect(partFragment(3, 9)).toBe('#t=3,9')
    expect(partFragment(0, 12)).toBe('#t=0,12')
  })
  it('plays the whole video with no part, and from the start when the end is missing or before it', () => {
    expect(partFragment()).toBe('')
    expect(partFragment(4)).toBe('#t=4')
    expect(partFragment(5, 5)).toBe('#t=5')
    expect(partFragment(0)).toBe('')
  })
})
