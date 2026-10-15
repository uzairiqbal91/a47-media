import { describe, expect, it } from 'vitest'
import { formatCreatedAt } from '../created-at'

describe('formatCreatedAt', () => {
  const now = new Date(2026, 9, 14, 18, 0)
  it('reads "Today, 15:20" for today, "12 Oct" this year and "3 Sep 2025" before', () => {
    expect(formatCreatedAt(new Date(2026, 9, 14, 15, 20).toISOString(), now)).toBe('Today, 15:20')
    expect(formatCreatedAt(new Date(2026, 9, 12, 9, 0).toISOString(), now)).toBe('12 Oct')
    expect(formatCreatedAt(new Date(2025, 8, 3, 9, 0).toISOString(), now)).toBe('3 Sep 2025')
    expect(formatCreatedAt('not a date', now)).toBe('')
  })
})
