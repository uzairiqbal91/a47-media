/**
 * ENG-645 (U7) — "You asked for 10; today's sources gave 6 that clear the bar."
 *
 * The numbers are the real Fintech Futures measurement runs of 2026-09-14: asked 10, given 8;
 * asked 20, given 6. Both already sit on the plan (`max_pieces` in the context, the picks on the
 * row), so the line reads them rather than a key of its own.
 */
import { describe, expect, it } from 'vitest'

import { readPickShortfallLine } from '../today-copy'

describe('readPickShortfallLine', () => {
  it('names the ask and what cleared the bar when the day fell short', () => {
    expect(readPickShortfallLine({ max_pieces: 10, candidate_count: 81 }, 8)).toBe(
      'You asked for 10 pieces; today’s sources gave 8 that clear the bar.',
    )
    expect(readPickShortfallLine({ max_pieces: 20 }, 6)).toBe('You asked for 20 pieces; today’s sources gave 6 that clear the bar.')
    expect(readPickShortfallLine({ max_pieces: 3 }, 1)).toBe('You asked for 3 pieces; today’s sources gave 1 that clears the bar.')
    expect(readPickShortfallLine({ max_pieces: 2 }, 0)).toBe('You asked for 2 pieces; today’s sources gave nothing that clears the bar.')
  })

  it('says nothing when the day was filled, or when the run never recorded a cap', () => {
    expect(readPickShortfallLine({ max_pieces: 3 }, 3)).toBeNull()
    expect(readPickShortfallLine({ max_pieces: 2 }, 3)).toBeNull()
    expect(readPickShortfallLine({}, 1)).toBeNull()
    expect(readPickShortfallLine(null, 0)).toBeNull()
  })
})
