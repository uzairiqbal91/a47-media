import { describe, it, expect } from 'vitest'
import {
  isContentModality,
  presetSpecNameForMediaModality,
  categoryForModality,
  CONTENT_MODALITIES,
} from '@/lib/content/format-intent'

describe('format-intent (#369)', () => {
  it('recognizes exactly the five modalities', () => {
    expect(CONTENT_MODALITIES).toEqual(['text', 'carousel', 'video', 'audio', 'image'])
    for (const m of CONTENT_MODALITIES) expect(isContentModality(m)).toBe(true)
    expect(isContentModality('infographic')).toBe(false)
    expect(isContentModality('hologram')).toBe(false)
    expect(isContentModality(undefined)).toBe(false)
  })

  it('maps modality to the format_specs category', () => {
    expect(categoryForModality('text')).toBe('text')
    expect(categoryForModality('audio')).toBe('audio')
    expect(categoryForModality('video')).toBe('video')
    expect(categoryForModality('carousel')).toBe('graphic')
    expect(categoryForModality('image')).toBe('graphic')
  })

  it('resolves carousel presets by slide count', () => {
    expect(presetSpecNameForMediaModality('carousel', { slides: 1 })).toBe('Single-page carousel')
    expect(presetSpecNameForMediaModality('carousel', { slides: 5 })).toBe('Carousel 5')
    expect(presetSpecNameForMediaModality('carousel', { slides: 7 })).toBe('Carousel 7')
    expect(presetSpecNameForMediaModality('carousel', { slides: 10 })).toBe('Carousel 10')
    // No hint → sensible default.
    expect(presetSpecNameForMediaModality('carousel', {})).toBe('Carousel 7')
  })

  it('resolves video presets by duration', () => {
    expect(presetSpecNameForMediaModality('video', { seconds: 30 })).toBe('30-second video')
    expect(presetSpecNameForMediaModality('video', { seconds: 45 })).toBe('30-60 second video')
    expect(presetSpecNameForMediaModality('video', { seconds: 200 })).toBe('Long-form video (> 3 min)')
    expect(presetSpecNameForMediaModality('video', {})).toBe('30-60 second video')
  })

  it('resolves audio and image to their presets', () => {
    expect(presetSpecNameForMediaModality('audio', {})).toBe('Audio Short')
    expect(presetSpecNameForMediaModality('image', {})).toBe('Infographic')
  })
})
