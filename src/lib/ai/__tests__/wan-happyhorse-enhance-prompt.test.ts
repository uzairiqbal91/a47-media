import { describe, expect, it } from 'vitest'
import { buildHappyHorseEnhanceSystemPrompt } from '@/lib/ai/happyhorse-enhance-prompt'
import { buildWanEnhanceSystemPrompt } from '@/lib/ai/wan-enhance-prompt'

describe('Wan enhance prompt', () => {
  it('uses the official shared guide and the selected Wan 3.0 label', () => {
    const prompt = buildWanEnhanceSystemPrompt('wan3.0-i2v', 5000)
    expect(prompt).toContain('Wan 3.0 I2V')
    expect(prompt).toContain('image-to-video')
    expect(prompt).toContain('Image 1')
    expect(prompt).not.toContain('Wan 2.7 Text-to-Video')
  })
})

describe('HappyHorse enhance prompt', () => {
  it('names 1.1 and keeps Wan and Seedance token syntax out of the contract', () => {
    const prompt = buildHappyHorseEnhanceSystemPrompt('happyhorse-1.1-i2v', 5000, true)
    expect(prompt).toContain('HappyHorse 1.1 I2V')
    expect(prompt).toContain('foreground')
    expect(prompt).toContain('Do not re-describe the uploaded picture')
    expect(prompt).not.toContain('HappyHorse 1.0 Prompt Optimizer')
  })
})
