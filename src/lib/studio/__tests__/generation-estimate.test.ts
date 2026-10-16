import { describe, expect, it } from 'vitest'
import { estimateGenerationSeconds, generationProgress, generationTimeCopy, liveStatusDelayMs, videoClipSeconds } from '../generation-estimate'

describe('generation estimate', () => {
  it('fills with time between 3% and 95%', () => {
    expect(generationProgress(0, 20)).toBe(0.03)
    expect(generationProgress(10, 20)).toBe(0.5)
    expect(generationProgress(400, 20)).toBe(0.95)
  })

  it('uses the static table: images 20 s, GPT Image 2 about 2 min, videos 60 s + 12 s a clip second, audio 30 s', () => {
    expect(estimateGenerationSeconds({ kind: 'image', model: 'seedream-5-0-260128' })).toBe(20)
    expect(estimateGenerationSeconds({ kind: 'image', model: 'gpt-image-2' })).toBe(120)
    expect(estimateGenerationSeconds({ kind: 'video', model: 'seedance-2-5', clipSeconds: 5 })).toBe(120)
    expect(estimateGenerationSeconds({ kind: 'video', model: 'seedance-2-5', clipSeconds: null })).toBe(120)
    expect(estimateGenerationSeconds({ kind: 'audio' })).toBe(30)
    expect(videoClipSeconds({ duration: 10 }, 4)).toBe(10)
    expect(videoClipSeconds({}, 4)).toBe(4)
  })

  it('says the estimate, then "taking longer", then that it will land in Library', () => {
    expect(generationTimeCopy(5, 20)).toBe('about 20 s')
    expect(generationTimeCopy(5, 120)).toBe('about 2 min')
    expect(generationTimeCopy(25, 20)).toBe('Taking longer than usual')
    expect(generationTimeCopy(600, 20)).toBe('Still going. It’ll be in Library when it’s done.')
  })

  it('checks every 10 s, then every 30 s after 10 minutes', () => {
    expect(liveStatusDelayMs(0)).toBe(10_000)
    expect(liveStatusDelayMs(10 * 60_000)).toBe(30_000)
  })
})
