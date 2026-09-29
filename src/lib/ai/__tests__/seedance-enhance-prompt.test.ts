import { describe, expect, it } from 'vitest'
import {
  buildSeedanceEnhanceSystemPrompt,
  buildSeedancePromptChatAddon,
} from '@/lib/ai/seedance-enhance-prompt'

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
    expect(prompt).toContain('Seedance 2.5 prompt guide')
    expect(prompt).toContain('multi-view')
    expect(prompt).not.toContain('Seedance 2.0 Prompt Optimizer')
    expect(prompt).not.toContain('eight core elements')
  })

  it('does not apply the 2.5 override to Seedance 2.0', () => {
    expect(buildSeedanceEnhanceSystemPrompt('2.0')).not.toContain('SEEDANCE 2.5 OVERRIDE')
  })

  it('adds an image-to-video motion rule only when a first frame is attached', () => {
    expect(buildSeedanceEnhanceSystemPrompt('2.0', { i2v: true })).toContain('IMAGE-TO-VIDEO')
    expect(buildSeedanceEnhanceSystemPrompt('2.0', { i2v: true })).toContain('Write MOTION only')
    expect(buildSeedanceEnhanceSystemPrompt('2.0')).not.toContain('IMAGE-TO-VIDEO')
  })

  it('builds an interactive chat addon with the guide (not return-only mode)', () => {
    const addon = buildSeedancePromptChatAddon('2.5')
    expect(addon).toContain('seedance_guide')
    expect(addon).toContain('SEEDANCE 2.5 OVERRIDE')
    expect(addon).toContain('@Image N / @Video N')
    expect(addon).toContain('Skip Step 0')
    expect(addon).toContain('Skip Step 3')
    expect(addon).toContain('PROMPT:')
    expect(addon).not.toContain('Return ONLY the optimized prompt text')
  })
})
