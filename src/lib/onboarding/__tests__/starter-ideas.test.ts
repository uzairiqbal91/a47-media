import { describe, expect, it } from 'vitest'
import { STARTER_IDEAS } from '@/lib/onboarding/starter-ideas'

describe('ENG-2250 starter ideas', () => {
  it('has three ideas per studio: an ad, a creator or business post, and one for fun', () => {
    for (const ideas of Object.values(STARTER_IDEAS)) {
      expect(ideas).toHaveLength(3)
      expect(ideas.at(-1)?.label).toBe('Just for fun')
      for (const idea of ideas) {
        expect(idea.label.length).toBeLessThanOrEqual(14)
        expect(idea.prompt.length).toBeGreaterThan(20)
        expect(idea.prompt.length).toBeLessThan(200)
      }
    }
  })
})
