import { describe, expect, it } from 'vitest'
import { buildSeedanceEnhanceSystemPrompt } from '@/lib/ai/seedance-enhance-prompt'

describe('Seedance enhance prompt dispatch', () => {
  it('gives Seedance 2.5 its own enhancement contract over the official series guide', () => {
    const prompt = buildSeedanceEnhanceSystemPrompt('2.5')

    expect(prompt).toContain('SEEDANCE 2.5 OVERRIDE')
    expect(prompt).toContain('specifically for Seedance 2.5, not Seedance 2.0')
    expect(prompt).toContain('reference video')
    expect(prompt).toContain('@Video N')
    expect(prompt).toContain('Locked tasks')
    expect(prompt).toContain('Unlocked reference tasks')
    expect(prompt).toContain('continuous integer-second intervals')
    expect(prompt).toContain('upload order')
    expect(prompt).toContain('subject, voice, action, scene, motion, camera, lighting, or style')
    expect(prompt).toContain('Negative constraints are reliable for subtitle and audio control')
  })

  it('does not apply the 2.5 override to Seedance 2.0', () => {
    expect(buildSeedanceEnhanceSystemPrompt('2.0')).not.toContain('SEEDANCE 2.5 OVERRIDE')
  })
})
