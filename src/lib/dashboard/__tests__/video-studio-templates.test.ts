import { describe, expect, it } from 'vitest'
import { inspirationCatalog } from '@/lib/dashboard/inspiration-catalog'
import { VIDEO_STUDIO_TEMPLATES } from '@/lib/dashboard/video-studio-templates'
import { productHeroStarterPromptText } from '@/lib/power-studio/templates/product-hero'
import { ugcAdStarterPromptText } from '@/lib/power-studio/templates/ugc-ad'

describe('VIDEO_STUDIO_TEMPLATES (ENG-960)', () => {
  it('locks the six card titles in starter order', () => {
    expect(VIDEO_STUDIO_TEMPLATES.map((item) => item.title)).toEqual([
      'UGC ad',
      'Product hero',
      'Fashion',
      'Food',
      'Lifestyle',
      'Cinematic',
    ])
  })

  it('reuses Power Studio prompts and clips for the first two', () => {
    expect(VIDEO_STUDIO_TEMPLATES[0].prompt).toBe(ugcAdStarterPromptText())
    expect(VIDEO_STUDIO_TEMPLATES[0].previewSrc).toBe('/power-studio/ugc/dry-hair-girl.mp4')
    expect(VIDEO_STUDIO_TEMPLATES[1].prompt).toBe(productHeroStarterPromptText())
    expect(VIDEO_STUDIO_TEMPLATES[1].previewSrc).toBe('/power-studio/showreel/product-hero-tommy.mp4')
  })

  it('does not remove the Home cinematic clips from the inspiration catalog', () => {
    const homeTitles = inspirationCatalog.filter((item) => item.type === 'video').map((item) => item.title)
    expect(homeTitles).toEqual([
      'Electric drift',
      'Scarlet motion',
      'Night circuit',
      'Hover',
      'Solo spotlight',
      'Folded city',
    ])
  })

  it('points Fashion/Food/Lifestyle/Cinematic at public video-studio assets', () => {
    for (const item of VIDEO_STUDIO_TEMPLATES.slice(2)) {
      expect(item.previewSrc).toMatch(/^\/video-studio\/templates\//)
      expect(item.posterSrc).toMatch(/^\/video-studio\/templates\//)
      expect(item.prompt.length).toBeGreaterThan(40)
    }
  })
})
