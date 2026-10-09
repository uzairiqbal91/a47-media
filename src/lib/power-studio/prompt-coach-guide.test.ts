import { describe, expect, it } from 'vitest'
import {
  buildPowerStudioPromptCoachAddon,
  buildSettingsGuidance,
} from './prompt-coach-guide'

describe('prompt-coach-guide', () => {
  describe('buildSettingsGuidance', () => {
    it('returns empty string when no options are provided', () => {
      expect(buildSettingsGuidance({})).toBe('')
    })

    it('formats aspect ratio, duration, audio, and camera settings', () => {
      const guidance = buildSettingsGuidance({
        aspect_ratio: '9:16',
        duration: 5,
        generate_audio: true,
        camera: 'pan right',
      })
      expect(guidance).toContain('## Downstream generation settings (wired cube)')
      expect(guidance).toContain('Aspect ratio: 9:16')
      expect(guidance).toContain('tall (a phone screen)')
      expect(guidance).toContain('Duration: 5s. Plan one continuous action, no cuts.')
      expect(guidance).toContain('Audio: enabled')
      expect(guidance).toContain('Camera movement: pan right')
    })

    it('handles audio off correctly', () => {
      const guidance = buildSettingsGuidance({
        generate_audio: false,
      })
      expect(guidance).toContain('Audio: disabled / silent')
    })
  })

  describe('buildPowerStudioPromptCoachAddon', () => {
    it('pins Seedance 2.5 guide and override marker', () => {
      const addon = buildPowerStudioPromptCoachAddon({
        targetModelId: 'seedance-2-5',
        targetKind: 'video',
      })
      expect(addon).toContain('Seedance 2.5 prompt guide')
      expect(addon).toContain('SEEDANCE 2.5 OVERRIDE')
      expect(addon).toContain('@Image N / @Video N')
    })

    it('pins Seedance 2.0 guide', () => {
      const addon = buildPowerStudioPromptCoachAddon({
        targetModelId: 'seedance-2-0',
        targetKind: 'video',
      })
      expect(addon).toContain('Seedance 2.0 prompt guide')
      expect(addon).toContain('<seedance_guide>')
    })

    it('pins Kling 3.0 standard guide and single take contract', () => {
      const addon = buildPowerStudioPromptCoachAddon({
        targetModelId: 'kling-3-0',
        targetKind: 'video',
      })
      expect(addon).toContain('Kling prompt guide')
      expect(addon).toContain('<kling_guide>')
      expect(addon).toContain('ONE continuous single take')
      expect(addon).not.toContain('Motion Control rules')
    })

    it('pins Kling Motion Control guide contract', () => {
      const addon = buildPowerStudioPromptCoachAddon({
        targetModelId: 'kling-3-0-motion',
        targetKind: 'video',
      })
      expect(addon).toContain('Kling Motion Control prompt guide')
      expect(addon).toContain('Kling Motion Control rules')
      expect(addon).toContain('motion reference video drives all movement')
    })

    it('pins Wan guide and mode rules', () => {
      const addon = buildPowerStudioPromptCoachAddon({
        targetModelId: 'wan3.0-r2v',
        targetKind: 'video',
      })
      expect(addon).toContain('Wan prompt guide')
      expect(addon).toContain('<wan_guide>')
      expect(addon).toContain('Image n or Video n')
    })

    it('pins HappyHorse rules', () => {
      const addon = buildPowerStudioPromptCoachAddon({
        targetModelId: 'happyhorse-1.1-t2v',
        targetKind: 'video',
      })
      expect(addon).toContain('HappyHorse rules')
      expect(addon).toContain('foreground (the sound noticed first)')
    })

    it('pins Grok Imagine guide', () => {
      const addon = buildPowerStudioPromptCoachAddon({
        targetModelId: 'grok-imagine-2.0',
        targetKind: 'image',
      })
      expect(addon).toContain('Grok Imagine prompt guide')
      expect(addon).toContain('<grok_guide>')
      expect(addon).toContain('<IMAGE_1>')
    })

    it('pins Seedream image rules', () => {
      const addon = buildPowerStudioPromptCoachAddon({
        targetModelId: 'seedream-5-0',
        targetKind: 'image',
      })
      expect(addon).toContain('## Seedream')
      expect(addon).toContain('Write coherent natural language')
      expect(addon).toContain('General image rules')
    })

    it('pins GPT Image rules', () => {
      const addon = buildPowerStudioPromptCoachAddon({
        targetModelId: 'gpt-image-2-5',
        targetKind: 'image',
      })
      expect(addon).toContain('## GPT Image')
      expect(addon).toContain('do not stack quality keywords')
    })

    it('pins Nano Banana rules', () => {
      const addon = buildPowerStudioPromptCoachAddon({
        targetModelId: 'nano-banana-pro',
        targetKind: 'image',
      })
      expect(addon).toContain('## Nano Banana')
      expect(addon).toContain('exact words in quotes')
    })

    it('includes downstream options alongside the model guide', () => {
      const addon = buildPowerStudioPromptCoachAddon({
        targetModelId: 'kling-3-0',
        targetKind: 'video',
        options: {
          aspect_ratio: '16:9',
          duration: 10,
        },
      })
      expect(addon).toContain('Aspect ratio: 16:9')
      expect(addon).toContain('Duration: 10s')
      expect(addon).toContain('Kling prompt guide')
    })
  })
})
