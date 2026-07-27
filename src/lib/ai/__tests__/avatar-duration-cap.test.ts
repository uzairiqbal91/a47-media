import { describe, expect, it } from 'vitest'

import {
  assertAvatarDurationWithinLimit,
  calculateAvatarCreditCost,
  MAX_AVATAR_DURATION_SECONDS,
} from '@/lib/ai/ai-avatar-models'

describe('avatar duration safety cap', () => {
  it('accepts the finite boundary and rejects invalid or over-cap WAV durations', () => {
    expect(assertAvatarDurationWithinLimit(MAX_AVATAR_DURATION_SECONDS)).toBe(
      MAX_AVATAR_DURATION_SECONDS,
    )
    expect(() => assertAvatarDurationWithinLimit(MAX_AVATAR_DURATION_SECONDS + 0.001))
      .toThrow(/duration/i)
    expect(() => assertAvatarDurationWithinLimit(Number.NaN)).toThrow(/duration/i)
    expect(() => assertAvatarDurationWithinLimit(Number.POSITIVE_INFINITY)).toThrow(/duration/i)
    expect(() => assertAvatarDurationWithinLimit(0)).toThrow(/duration/i)
  })

  it('uses the ceil-billed cap exposed by the production credit helper', () => {
    expect(calculateAvatarCreditCost(MAX_AVATAR_DURATION_SECONDS - 0.001)).toBe(
      calculateAvatarCreditCost(MAX_AVATAR_DURATION_SECONDS),
    )
  })
})
