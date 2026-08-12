import { describe, expect, it } from 'vitest'
import { buildSeedanceEnhanceSystemPrompt } from '@/lib/ai/seedance-enhance-prompt'

describe('Seedance enhance prompt dispatch', () => {
  it('gives Seedance 2.5 its own enhancement contract over the official series guide', () => {
    const prompt = buildSeedanceEnhanceSystemPrompt('2.5')

    expect(prompt).toContain('SEEDANCE 2.5 OVERRIDE')
    expect(prompt).toContain('specifically for Seedance 2.5, not Seedance 2.0')
    expect(prompt).toContain('reference video')
    expect(prompt).toContain('@Video N')
  })

  it('does not apply the 2.5 override to Seedance 2.0', () => {
    expect(buildSeedanceEnhanceSystemPrompt('2.0')).not.toContain('SEEDANCE 2.5 OVERRIDE')
  })
})
