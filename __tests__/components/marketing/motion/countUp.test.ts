import { describe, it, expect, beforeEach } from 'vitest'
import { formatCount } from '@/components/marketing/motion/formatCount'
import { hasPlayed, markPlayed, resetPlayed } from '@/components/marketing/motion/sessionOnce'

// countUp formatting contract (the design tokens and component contract stat block, brief §5 countUp):
// numbers must show thousands separators (50,000+, not 50000+) and stop at the target.
describe('formatCount', () => {
  it('adds thousands separators with a suffix', () => {
    expect(formatCount(50000, { suffix: '+' })).toBe('50,000+')
  })

  it('formats small integers without separators', () => {
    expect(formatCount(400)).toBe('400')
  })

  it('handles zero (the count start)', () => {
    expect(formatCount(0)).toBe('0')
  })

  it('rounds fractional in-flight progress values to the nearest integer', () => {
    expect(formatCount(49999.6, { suffix: '+' })).toBe('50,000+')
  })

  it('supports a prefix', () => {
    expect(formatCount(1200000, { prefix: '$' })).toBe('$1,200,000')
  })

  it('formats large numbers', () => {
    expect(formatCount(1234567)).toBe('1,234,567')
  })
})

// once-per-session contract: a stat does not re-animate on a second scroll-into-view.
describe('sessionOnce', () => {
  beforeEach(() => resetPlayed())

  it('is false before play, true after markPlayed', () => {
    expect(hasPlayed('stat-stories')).toBe(false)
    markPlayed('stat-stories')
    expect(hasPlayed('stat-stories')).toBe(true)
  })

  it('tracks ids independently', () => {
    markPlayed('stat-stories')
    expect(hasPlayed('stat-sources')).toBe(false)
  })

  it('resetPlayed clears all (test isolation)', () => {
    markPlayed('stat-stories')
    resetPlayed()
    expect(hasPlayed('stat-stories')).toBe(false)
  })
})
