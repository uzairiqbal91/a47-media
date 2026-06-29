import { describe, it, expect } from 'vitest'
import { estimateRenderSeconds, formatRenderEta, perShotRenderSeconds } from '@/lib/story-studio/render-eta'

describe('perShotRenderSeconds', () => {
  it('returns per-model speeds for the known StoryRenderModels', () => {
    expect(perShotRenderSeconds('seedance-2-0')).toBe(90)
    expect(perShotRenderSeconds('wan2.7-r2v')).toBe(150)
    expect(perShotRenderSeconds('happyhorse-1.1-r2v')).toBe(180)
    expect(perShotRenderSeconds('happyhorse-1.0-r2v')).toBe(180)
  })
  it('falls back to the blended default when no/unknown model', () => {
    expect(perShotRenderSeconds()).toBe(150)
    expect(perShotRenderSeconds(null)).toBe(150)
  })
})

describe('estimateRenderSeconds', () => {
  it('is 0 when nothing is pending', () => {
    expect(estimateRenderSeconds(0, 0, 90)).toBe(0)
  })
  it('counts an in-flight shot as ~half done and divides by concurrency (2)', () => {
    // (1*0.5 + 0) * 90 / 2 = 22.5 -> ceil 23
    expect(estimateRenderSeconds(0, 1, 90)).toBe(23)
    // (0.5 + 3) * 90 / 2 = 157.5 -> ceil 158
    expect(estimateRenderSeconds(3, 1, 90)).toBe(158)
  })
})

describe('formatRenderEta', () => {
  it('is empty when nothing is pending', () => {
    expect(formatRenderEta(0)).toBe('')
    expect(formatRenderEta(-5)).toBe('')
  })
  it('uses "under a minute" below 60s', () => {
    expect(formatRenderEta(1)).toBe('under a minute')
    expect(formatRenderEta(59)).toBe('under a minute')
  })
  it('rounds to whole minutes at/above 60s', () => {
    expect(formatRenderEta(60)).toBe('~1 min')
    expect(formatRenderEta(90)).toBe('~2 min')
    expect(formatRenderEta(360)).toBe('~6 min')
  })
})
