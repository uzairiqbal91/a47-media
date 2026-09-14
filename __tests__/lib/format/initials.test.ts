/**
 * Avatar initials.
 *
 * Extracted in ENG-436 from three near-copies that had drifted: `WorkspaceSidebar`'s version was
 * missing `.filter(Boolean)`, so a name with a leading space rendered from `undefined`. The
 * whitespace cases below are the reason this file exists, not padding.
 */
import { describe, it, expect } from 'vitest'
import { initials } from '@/lib/format/initials'

describe('initials', () => {
  it('takes the first letter of the first two words, uppercased', () => {
    expect(initials('Daman Markets')).toBe('DM')
    expect(initials('mena fintech')).toBe('MF')
  })

  it('caps at two letters however many words there are', () => {
    expect(initials('south asian desk prod')).toBe('SA')
  })

  it('handles a single word', () => {
    expect(initials('Acme')).toBe('A')
  })

  it('survives a leading or trailing space — the bug the extraction fixed', () => {
    // Without `.filter(Boolean)`, `' Acme'.split(/\s+/)` is `['', 'Acme']` and `''[0]` is
    // `undefined`, so the old copy rendered "UN" (from the string "undefinedA" uppercased).
    expect(initials(' Acme Media')).toBe('AM')
    expect(initials('Acme Media ')).toBe('AM')
  })

  it('collapses runs of whitespace rather than counting them as words', () => {
    expect(initials('Acme    Media')).toBe('AM')
    expect(initials('Acme\tMedia')).toBe('AM')
  })

  it('returns nothing for an empty or whitespace-only name', () => {
    // The caller renders an empty avatar. A wrong initial is worse than none.
    expect(initials('')).toBe('')
    expect(initials('   ')).toBe('')
  })

  it('gives Preview Smoke Operator the same two letters both shells render', () => {
    expect(initials('Preview Smoke Operator')).toBe('PS')
  })

  it('keeps a non-letter first character rather than skipping to a letter', () => {
    // "xyz-2 (test)" is a real workspace name here; the initial is what the name starts with.
    expect(initials('xyz-2 (test)')).toBe('X(')
  })
})
