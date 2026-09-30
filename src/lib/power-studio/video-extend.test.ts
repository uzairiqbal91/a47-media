import { describe, expect, it } from 'vitest'
import { calculateSeedance25ReservationCredits } from '@/lib/ai/seedance-2-5-pricing'
import { seedanceExtendCredits, seedanceExtendPrompt } from './video-extend'

describe('BytePlus Seedance extend', () => {
  it('opens the prompt the way BytePlus tells extend apart from a reference clip', () => {
    expect(seedanceExtendPrompt('What happens next')).toBe('Extend @Video 1: What happens next')
    expect(seedanceExtendPrompt('Extend @Video 1: she bows')).toBe('Extend @Video 1: she bows')
  })

  it('uses the Seedance 2.5 reservation for the clip plus the new seconds', () => {
    expect(seedanceExtendCredits(5, 12, '480p')).toBe(
      calculateSeedance25ReservationCredits(5, 'with-reference-video', 12, '480p'),
    )
    expect(seedanceExtendCredits(10, 12, '480p')).toBeGreaterThan(seedanceExtendCredits(5, 12, '480p'))
  })
})
