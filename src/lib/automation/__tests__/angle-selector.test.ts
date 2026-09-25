import { describe, expect, it } from 'vitest'
import { selectBestAngle } from '../angle-selector'

const angle = (overrides: Record<string, unknown> = {}) => ({
  angle_id: 'A',
  is_recommended: false,
  lens_alignment: { score: 'moderate' },
  engagement_potential: { level: 'medium' },
  ...overrides,
})

describe('selectBestAngle', () => {
  it('takes the angle the generator recommended', () => {
    expect(selectBestAngle({ angle_menu: [angle(), angle(), angle({ is_recommended: true })] })).toBe(2)
  })

  it('reads a bare array as well as angle_menu', () => {
    expect(selectBestAngle([angle(), angle({ is_recommended: true })])).toBe(1)
  })

  it('without a recommendation, prefers the strongest lens alignment over engagement', () => {
    const menu = [
      angle({ engagement_potential: { level: 'high' } }),
      angle({ lens_alignment: { score: 'strong' }, engagement_potential: { level: 'low' } }),
    ]
    expect(selectBestAngle({ angle_menu: menu })).toBe(1)
  })

  it('breaks an alignment tie on engagement, then keeps menu order', () => {
    expect(selectBestAngle({ angle_menu: [angle(), angle({ engagement_potential: { level: 'high' } })] })).toBe(1)
    expect(selectBestAngle({ angle_menu: [angle(), angle()] })).toBe(0)
  })

  it('treats a string "true" as no recommendation and unknown scores as lowest', () => {
    const menu = [
      angle({ is_recommended: 'true', lens_alignment: { score: 'excellent' } }),
      angle({ lens_alignment: { score: 'Weak' } }),
    ]
    expect(selectBestAngle({ angle_menu: menu })).toBe(1)
  })

  it('throws on an empty menu', () => {
    expect(() => selectBestAngle({ angle_menu: [] })).toThrow('No angles available')
  })
})
